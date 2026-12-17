package com.filterarch.carmap;

import android.app.AlarmManager;
import android.app.DownloadManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Wraps the web app. Two native bridges into the page:
 *  - steering-wheel / media keys  → window.onCarKey('<action>')
 *  - OTA download + install        → window.AndroidOta.downloadAndInstall(url, name)
 *                                    with window.onOtaProgress/Installing/Error callbacks
 */
public class MainActivity extends BridgeActivity {

  private long otaDownloadId = -1;
  private String otaFilename;
  private BroadcastReceiver otaReceiver;

  /**
   * Our own APK path + versionCode, captured ONCE when this process started.
   * Static so they survive Activity re-creation but reset on a fresh process.
   * If either changes later, an OTA install replaced us while this old process
   * kept running — the cue to restart into a fresh process.
   */
  private static String sApkPath;
  private static long sProcessVersionCode = -1;
  private final Handler updateWatcher = new Handler(Looper.getMainLooper());
  private boolean restarting = false;

  /** Poll for an OTA replacement even if onResume never fires on this box. */
  private final Runnable updateWatch = new Runnable() {
    @Override
    public void run() {
      if (updatedOnDisk()) {
        relaunchFresh();
        return;
      }
      updateWatcher.postDelayed(this, 2500);
    }
  };

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    if (sApkPath == null) {
      sApkPath = getApplicationInfo().sourceDir;
      sProcessVersionCode = installedVersionCode();
    }
    updateWatcher.postDelayed(updateWatch, 2500);

    // Expose the OTA installer + log uploader to the page.
    if (getBridge() != null && getBridge().getWebView() != null) {
      getBridge().getWebView().addJavascriptInterface(new OtaBridge(), "AndroidOta");
      getBridge().getWebView().addJavascriptInterface(new LogBridge(), "AndroidLog");
    }

    // Auto-start on boot needs "display over other apps": Android 10+ blocks a
    // background app from opening its screen unless that permission is on.
    // Ask once, a few seconds after the first launch.
    new Handler(Looper.getMainLooper()).postDelayed(this::maybeAskOverlayPermission, 4000);
  }

  private void maybeAskOverlayPermission() {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
      if (Settings.canDrawOverlays(this)) return;
      SharedPreferences prefs = getSharedPreferences("navidash", MODE_PRIVATE);
      if (prefs.getBoolean("overlayAsked", false)) return;
      prefs.edit().putBoolean("overlayAsked", true).apply();
      Intent i = new Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:" + getPackageName()));
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(i);
    } catch (Exception ignored) {
    }
  }

  /**
   * Open NaviDash automatically when the head unit boots (ignition on). Head
   * units vary in which boot broadcast they send, so several are listed in the
   * manifest. Starting an activity from the background works on Android 10+
   * only when "display over other apps" is granted; otherwise fall back to the
   * AlarmManager relaunch used by OTA.
   */
  public static class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
      try {
        Intent launch =
            ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) return;
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        ctx.startActivity(launch);
      } catch (Exception e) {
        scheduleRestart(ctx);
      }
    }
  }

  @Override
  public void onResume() {
    super.onResume();
    if (updatedOnDisk()) relaunchFresh();
  }

  /**
   * True once an OTA install has replaced this running app. Two independent
   * signals, because some boxes keep the old process alive AND its
   * PackageManager caches the old versionCode:
   *  - our own APK file on disk is gone (Android deletes the old base.apk when
   *    it installs the replacement) — a filesystem fact, never cached; or
   *  - the installed versionCode is now higher than the one we started with.
   */
  private boolean updatedOnDisk() {
    try {
      if (sApkPath != null && !new File(sApkPath).exists()) return true;
    } catch (Exception ignored) {
    }
    long installed = installedVersionCode();
    return installed > 0 && sProcessVersionCode > 0 && installed > sProcessVersionCode;
  }

  /**
   * Relaunch into a FRESH process so the new code actually runs.
   *
   * The previous version did `startActivity(); Runtime.exit(0)` — but the start
   * is an async IPC to system_server, and killing the process immediately raced
   * it, so on this box the relaunch was dropped and the old (foreground) process
   * lingered → the user had to force-stop. Now we hand the relaunch to
   * AlarmManager, which fires it AFTER we're dead, guaranteeing a cold start.
   * Even if the alarm is ever blocked, the process still exits, so a plain
   * reopen from the icon loads the new code — no force-stop either way.
   */
  private void relaunchFresh() {
    if (restarting) return;
    restarting = true;
    updateWatcher.removeCallbacksAndMessages(null);
    scheduleRestart(this);
    // Give the alarm a beat to register with system_server, then die.
    new Handler(Looper.getMainLooper()).postDelayed(
        () -> Runtime.getRuntime().exit(0), 300);
  }

  /**
   * Schedule a cold relaunch of the launcher activity ~600 ms out via
   * AlarmManager, so it survives this process being killed. Uses an inexact
   * alarm (no SCHEDULE_EXACT_ALARM permission needed). Safe to call from a
   * BroadcastReceiver too (MY_PACKAGE_REPLACED).
   */
  static void scheduleRestart(Context ctx) {
    try {
      Intent launch =
          ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
      if (launch == null) return;
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
      int flags = PendingIntent.FLAG_CANCEL_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getActivity(ctx, 0x51A, launch, flags);
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am != null) {
        am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 600, pi);
      }
    } catch (Exception ignored) {
    }
  }

  /**
   * Fired by the system after our package is updated (manifest-registered). On
   * boxes where onResume / the file-watcher can't detect the swap (same APK
   * path, cached versionCode), this is the reliable signal — schedule a cold
   * relaunch into the new code.
   */
  public static class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
      scheduleRestart(ctx);
    }
  }

  /** Installed versionCode from the package manager, or -1 if unavailable. */
  private long installedVersionCode() {
    try {
      PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
      return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
          ? pi.getLongVersionCode()
          : pi.versionCode;
    } catch (Exception e) {
      return -1;
    }
  }

  @Override
  public void onDestroy() {
    updateWatcher.removeCallbacksAndMessages(null);
    if (otaReceiver != null) {
      try {
        unregisterReceiver(otaReceiver);
      } catch (Exception ignored) {
      }
      otaReceiver = null;
    }
    super.onDestroy();
  }

  // --- OTA -----------------------------------------------------------------

  /** JS-visible bridge; methods run on a binder thread, so hop to the UI. */
  public class OtaBridge {
    @JavascriptInterface
    public void downloadAndInstall(final String url, final String filename) {
      runOnUiThread(() -> startOtaDownload(url, filename));
    }

    /** Guaranteed fallback: user taps "restart" after installing (foreground,
     *  so the relaunch is never blocked). Turns a force-stop into one tap. */
    @JavascriptInterface
    public void restartApp() {
      runOnUiThread(() -> relaunchFresh());
    }
  }

  private void startOtaDownload(String url, String filename) {
    // Android O+ requires explicit "install unknown apps" consent.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
        && !getPackageManager().canRequestPackageInstalls()) {
      evalJs("window.onOtaNeedsPermission && window.onOtaNeedsPermission()");
      try {
        Intent i = new Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
      } catch (Exception ignored) {
      }
      return;
    }

    try {
      final String name = (filename == null || filename.isEmpty()) ? "update.apk" : filename;
      File dest = new File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), name);
      if (dest.exists()) dest.delete();

      DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
      DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
      req.setTitle("NaviDash update");
      req.setDescription(name);
      req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
      req.setDestinationInExternalFilesDir(this, android.os.Environment.DIRECTORY_DOWNLOADS, name);
      req.setAllowedOverMetered(true);
      req.setAllowedOverRoaming(true);

      otaFilename = name;
      registerOtaReceiver();
      otaDownloadId = dm.enqueue(req);
      pollProgress(dm);
    } catch (Exception e) {
      postError(e.getMessage());
    }
  }

  private void registerOtaReceiver() {
    if (otaReceiver != null) return;
    otaReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context ctx, Intent intent) {
        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
        if (id == otaDownloadId) {
          installDownloadedApk(otaFilename);
        }
      }
    };
    IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      registerReceiver(otaReceiver, filter, Context.RECEIVER_EXPORTED);
    } else {
      registerReceiver(otaReceiver, filter);
    }
  }

  private void pollProgress(final DownloadManager dm) {
    final Handler h = new Handler(Looper.getMainLooper());
    final Runnable r = new Runnable() {
      @Override
      public void run() {
        DownloadManager.Query q = new DownloadManager.Query().setFilterById(otaDownloadId);
        Cursor c = dm.query(q);
        if (c != null && c.moveToFirst()) {
          int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
          long so = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
          long tot = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
          c.close();
          if (status == DownloadManager.STATUS_SUCCESSFUL) {
            evalJs("window.onOtaProgress && window.onOtaProgress(100)");
            return; // the receiver fires the install intent
          } else if (status == DownloadManager.STATUS_FAILED) {
            postError("ดาวน์โหลดล้มเหลว");
            return;
          } else {
            int pct = tot > 0 ? (int) (so * 100 / tot) : 0;
            evalJs("window.onOtaProgress && window.onOtaProgress(" + pct + ")");
            h.postDelayed(this, 500);
          }
        } else {
          if (c != null) c.close();
          h.postDelayed(this, 500);
        }
      }
    };
    h.postDelayed(r, 400);
  }

  private void installDownloadedApk(String filename) {
    File file = new File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), filename);
    if (!file.exists()) {
      postError("ไม่พบไฟล์ APK ที่ดาวน์โหลด");
      return;
    }
    try {
      Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
      Intent intent = new Intent(Intent.ACTION_VIEW);
      intent.setDataAndType(uri, "application/vnd.android.package-archive");
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
      evalJs("window.onOtaInstalling && window.onOtaInstalling()");
      startActivity(intent);
      // Do NOT kill our process here — the system installer is still waiting for
      // the user to tap "Install". When they return to the app after installing,
      // onResume() -> maybeRestartForUpdate() detects the new version and does a
      // clean restart, so no force-stop is needed.
    } catch (Exception e) {
      postError(e.getMessage());
    }
  }

  private void evalJs(final String js) {
    runOnUiThread(() -> {
      if (getBridge() != null && getBridge().getWebView() != null) {
        getBridge().getWebView().evaluateJavascript(js, null);
      }
    });
  }

  private void postError(String msg) {
    String safe = (msg == null ? "unknown" : msg).replace("\\", "").replace("'", "");
    evalJs("window.onOtaError && window.onOtaError('" + safe + "')");
  }

  // --- Log sharing ---------------------------------------------------------

  /**
   * Uploads a log/text blob to 0x0.st (public paste, 24 h expiry) and hands the
   * short URL back to the page. Runs natively to sidestep WebView CORS, same as
   * the OTA download. The page relays the short URL so logs reach the assistant
   * without photos.
   */
  public class LogBridge {
    @JavascriptInterface
    public void upload(final String text, final String filename) {
      new Thread(() -> doUpload(text, filename)).start();
    }
  }

  private void doUpload(String text, String filename) {
    // termbin first: plain TCP (port 9999), NO TLS, so it dodges the box's
    // missing-CA trust errors entirely. Fall back to paste.rs, then dpaste.
    StringBuilder err = new StringBuilder();
    String url = tryTermbin(text, err);
    if (url == null) url = tryPasteRs(text, err);
    if (url == null) url = tryDpaste(text, err);
    if (url != null) {
      postLogResult(url);
    } else {
      postLogError(err.length() > 0 ? err.toString() : "อัปโหลดไม่สำเร็จ");
    }
  }

  /**
   * termbin.com — a classic netcat pastebin over PLAIN TCP (port 9999). No TLS,
   * so it sidesteps the box's "Trust anchor not found" cert failures. Write the
   * text, half-close, and read back the short URL (nul-terminated).
   */
  private String tryTermbin(String text, StringBuilder err) {
    java.net.Socket sock = null;
    try {
      sock = new java.net.Socket();
      sock.connect(new java.net.InetSocketAddress("termbin.com", 9999), 15000);
      sock.setSoTimeout(20000);
      OutputStream os = sock.getOutputStream();
      os.write((text == null ? "" : text).getBytes("UTF-8"));
      os.flush();
      sock.shutdownOutput();
      String resp = readAll(sock.getInputStream()).replace("\u0000", "").trim();
      if (resp.startsWith("http")) return resp;
      err.append("termbin: ").append(resp.isEmpty() ? "empty reply" : resp);
    } catch (Exception e) {
      err.append("termbin: ").append(e.getMessage());
    } finally {
      if (sock != null) try { sock.close(); } catch (Exception ignore) {}
    }
    return null;
  }

  /** dpaste.com API v2 — expires in 1 day. Returns the paste URL or null. */
  private String tryDpaste(String text, StringBuilder err) {
    HttpURLConnection conn = null;
    try {
      String body = "syntax=text&expiry_days=1&title=navidash&content="
          + java.net.URLEncoder.encode(text == null ? "" : text, "UTF-8");
      byte[] out = body.getBytes("UTF-8");
      URL u = new URL("https://dpaste.com/api/v2/");
      conn = (HttpURLConnection) u.openConnection();
      conn.setDoOutput(true);
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(15000);
      conn.setReadTimeout(20000);
      conn.setRequestProperty("User-Agent", "NaviDash-OBD/1.0");
      conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
      conn.setFixedLengthStreamingMode(out.length);
      OutputStream os = conn.getOutputStream();
      os.write(out);
      os.flush();
      os.close();
      int code = conn.getResponseCode();
      String resp = readAll(code < 400 ? conn.getInputStream() : conn.getErrorStream()).trim();
      if (code >= 200 && code < 300) {
        String link = resp.replace("\"", "").trim();
        if (link.startsWith("http")) return link;
      }
      err.append("dpaste HTTP ").append(code);
    } catch (Exception e) {
      err.append("dpaste: ").append(e.getMessage());
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  /** paste.rs — raw text POST; the body is the paste URL. Returns it or null. */
  private String tryPasteRs(String text, StringBuilder err) {
    HttpURLConnection conn = null;
    try {
      byte[] out = (text == null ? "" : text).getBytes("UTF-8");
      URL u = new URL("https://paste.rs");
      conn = (HttpURLConnection) u.openConnection();
      conn.setDoOutput(true);
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(15000);
      conn.setReadTimeout(20000);
      conn.setRequestProperty("User-Agent", "NaviDash-OBD/1.0");
      conn.setRequestProperty("Content-Type", "text/plain; charset=utf-8");
      conn.setFixedLengthStreamingMode(out.length);
      OutputStream os = conn.getOutputStream();
      os.write(out);
      os.flush();
      os.close();
      int code = conn.getResponseCode();
      String resp = readAll(code < 400 ? conn.getInputStream() : conn.getErrorStream()).trim();
      if (code >= 200 && code < 300 && resp.startsWith("http")) return resp;
      if (err.length() > 0) err.append(" | ");
      err.append("paste.rs HTTP ").append(code);
    } catch (Exception e) {
      if (err.length() > 0) err.append(" | ");
      err.append("paste.rs: ").append(e.getMessage());
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private String readAll(InputStream is) throws Exception {
    if (is == null) return "";
    ByteArrayOutputStream bo = new ByteArrayOutputStream();
    byte[] buf = new byte[4096];
    int n;
    while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
    is.close();
    return bo.toString("UTF-8");
  }

  private void postLogResult(String url) {
    String safe = url.replace("\\", "").replace("'", "");
    evalJs("window.onLogUploaded && window.onLogUploaded('" + safe + "')");
  }

  private void postLogError(String msg) {
    String safe = (msg == null ? "unknown" : msg).replace("\\", "").replace("'", "");
    evalJs("window.onLogUploadError && window.onLogUploadError('" + safe + "')");
  }

  // --- Steering-wheel / hardware keys --------------------------------------

  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    if (event.getAction() == KeyEvent.ACTION_DOWN) {
      String action = mapKey(event.getKeyCode());
      if (action != null) {
        final String js = "window.onCarKey && window.onCarKey('" + action + "')";
        runOnUiThread(() -> {
          if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript(js, null);
          }
        });
        if (!action.equals("back")) return true;
      }
    }
    return super.dispatchKeyEvent(event);
  }

  private String mapKey(int keyCode) {
    switch (keyCode) {
      case KeyEvent.KEYCODE_MEDIA_NEXT:
      case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
        return "next";
      case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
      case KeyEvent.KEYCODE_MEDIA_REWIND:
        return "prev";
      case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
      case KeyEvent.KEYCODE_MEDIA_PLAY:
      case KeyEvent.KEYCODE_MEDIA_PAUSE:
        return "playpause";
      case KeyEvent.KEYCODE_BACK:
        return "back";
      default:
        return null;
    }
  }
}
