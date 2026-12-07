/**
 * Share a diagnostic log with the assistant without photos.
 *
 * The head unit has internet (it does OTA), so the app uploads the log text to
 * a public paste (0x0.st, 24 h auto-expiry) via the native bridge — this avoids
 * WebView CORS, the same reason OTA downloads go through native. The returned
 * short URL is shown on screen; the user reads the short code back and the
 * assistant fetches it.
 *
 * NOTE: the paste is public (anyone with the URL can read it) and OBD logs can
 * contain the VIN. It auto-deletes after 24 hours.
 */

import { Capacitor } from '@capacitor/core';

export interface UploadResult {
  ok: boolean;
  /** The short paste URL on success. */
  url?: string;
  error?: string;
}

const UPLOAD_TIMEOUT_MS = 30000;

/** Upload `text` and resolve with the short URL (native Android only). */
export function uploadLog(text: string, filename: string): Promise<UploadResult> {
  const w = window;
  if (!Capacitor.isNativePlatform() || !w.AndroidLog?.upload) {
    return Promise.resolve({
      ok: false,
      error: 'อัปโหลดได้เฉพาะบนกล่องรถ (แอป Android)',
    });
  }

  return new Promise<UploadResult>((resolve) => {
    let settled = false;
    const finish = (r: UploadResult) => {
      if (settled) return;
      settled = true;
      w.onLogUploaded = undefined;
      w.onLogUploadError = undefined;
      clearTimeout(timer);
      resolve(r);
    };

    const timer = setTimeout(
      () => finish({ ok: false, error: 'หมดเวลา — เช็กเน็ตของกล่องรถ' }),
      UPLOAD_TIMEOUT_MS
    );

    w.onLogUploaded = (url: string) => finish({ ok: true, url });
    w.onLogUploadError = (error: string) => finish({ ok: false, error });

    try {
      w.AndroidLog!.upload(text, filename);
    } catch (e) {
      finish({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}
