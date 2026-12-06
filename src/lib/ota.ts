import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

/**
 * Over-the-air update checker for sideloaded builds, backed by GitHub Releases.
 *
 * On launch the app asks the GitHub API for the latest release of
 * `VITE_OTA_REPO` ("owner/repo"), compares its tag against the installed
 * version, and — if newer — offers an in-app "download & install" button.
 *
 * The actual APK download + install is done natively (Android DownloadManager
 * + a FileProvider install intent; see `MainActivity.java`) because a WebView
 * fetch would hit CORS on the release-asset redirect and buffer the whole APK
 * in JS memory. On the web/PWA we just open the asset URL in a new tab.
 */

export interface UpdateInfo {
  /** Release tag with any leading "v" stripped, e.g. "1.1.0". */
  version: string;
  tag: string;
  name: string;
  notes: string;
  /** Direct (unauthenticated on public repos) APK download URL. */
  apkUrl: string;
  apkName: string;
  size: number;
}

/** The configured "owner/repo", or "" when OTA is disabled. */
export const OTA_REPO: string = (import.meta.env.VITE_OTA_REPO ?? '').trim();

/** Split a version string into numeric parts, ignoring a leading "v". */
function parts(v: string): number[] {
  const nums = v
    .replace(/^[^\d]*/, '')
    .split(/[.\-+_]/)
    .map((n) => parseInt(n, 10))
    .filter((n) => !Number.isNaN(n));
  return nums.length ? nums : [0];
}

/** True when `latest` is a strictly higher version than `current`. */
export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest);
  const b = parts(current);
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** The installed app version: native versionName, or the web build constant. */
export async function getCurrentVersion(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const info = await App.getInfo();
      if (info?.version) return info.version;
    } catch {
      /* fall through */
    }
  }
  return __APP_VERSION__;
}

/** Fetch the latest release and its APK asset, or null if none/undecidable. */
export async function fetchLatestRelease(repo: string): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    assets?: { name: string; browser_download_url: string; size?: number }[];
  };
  const asset = (data.assets ?? []).find((a) => /\.apk$/i.test(a.name));
  if (!asset) return null;
  const tag = String(data.tag_name ?? '');
  return {
    version: tag.replace(/^v/i, ''),
    tag,
    name: data.name || tag,
    notes: data.body || '',
    apkUrl: asset.browser_download_url,
    apkName: asset.name,
    size: asset.size ?? 0,
  };
}

/**
 * Kick off the download + install. Returns which path was taken so the caller
 * can decide whether to track native progress callbacks.
 */
export function startInstall(info: UpdateInfo): 'native' | 'web' {
  if (window.AndroidOta?.downloadAndInstall) {
    window.AndroidOta.downloadAndInstall(info.apkUrl, info.apkName);
    return 'native';
  }
  window.open(info.apkUrl, '_blank');
  return 'web';
}

/** Human-readable size, e.g. "7.1 MB". */
export function formatBytes(n: number): string {
  if (!n) return '';
  const mb = n / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
