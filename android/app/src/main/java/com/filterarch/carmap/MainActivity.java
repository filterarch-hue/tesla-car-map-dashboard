package com.filterarch.carmap;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeActivity;

import java.io.File;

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

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

    // Expose the OTA installer to the page.
    if (getBridge() != null && getBridge().getWebView() != null) {
      getBridge().getWebView().addJavascriptInterface(new OtaBridge(), "AndroidOta");
    }
  }

  @Override
  public void onDestroy() {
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
      // The system installer is now in front. Tear down our old process so that
      // when the user reopens after installing, Android starts a FRESH process
      // with the new assets. Otherwise the stale WebView lingers and the user
      // has to force-stop the app before the update shows.
      new Handler(Looper.getMainLooper()).postDelayed(() -> {
        try {
          finishAndRemoveTask();
        } catch (Exception ignored) {
        }
        System.exit(0);
      }, 1500);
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
