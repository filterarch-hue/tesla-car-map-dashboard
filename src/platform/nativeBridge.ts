/**
 * The ONE module that touches the Android native bridges (`window.AndroidOta`,
 * `window.AndroidLog`, Capacitor). Everything platform-specific funnels through
 * here so a future host (Pi 5 / Electron) only has to replace this file.
 *
 * See src/platform/README.md.
 */

import { Capacitor } from '@capacitor/core';
import type { PlatformId, UploadResult } from './types';

const LOG_UPLOAD_TIMEOUT_MS = 30000;

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export function platformId(): PlatformId {
  // Only Android is shipped today; 'linux-electron' is reserved for the Pi port.
  return isNative() ? 'android-capacitor' : 'web';
}

// --- Log upload (runs in native code to avoid WebView CORS) -----------------

export function logUploadAvailable(): boolean {
  return isNative() && typeof window.AndroidLog?.upload === 'function';
}

export function uploadLogNative(text: string, filename: string): Promise<UploadResult> {
  if (!logUploadAvailable()) {
    return Promise.resolve({ ok: false, error: 'อัปโหลดได้เฉพาะบนกล่องรถ (แอป Android)' });
  }
  return new Promise<UploadResult>((resolve) => {
    let settled = false;
    const finish = (r: UploadResult) => {
      if (settled) return;
      settled = true;
      window.onLogUploaded = undefined;
      window.onLogUploadError = undefined;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: 'หมดเวลา — เช็กเน็ตของกล่องรถ' }),
      LOG_UPLOAD_TIMEOUT_MS
    );
    window.onLogUploaded = (url: string) => finish({ ok: true, url });
    window.onLogUploadError = (error: string) => finish({ ok: false, error });
    try {
      window.AndroidLog!.upload(text, filename);
    } catch (e) {
      finish({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

// --- App install / OTA ------------------------------------------------------

export function installerAvailable(): boolean {
  return isNative() && typeof window.AndroidOta?.downloadAndInstall === 'function';
}

export function installUpdateNative(url: string, filename: string): void {
  window.AndroidOta?.downloadAndInstall(url, filename);
}
