/**
 * Share a diagnostic log with the assistant without photos.
 *
 * Thin wrapper over the platform layer — the actual upload runs in native code
 * (to avoid WebView CORS) and is implemented in `src/platform/nativeBridge.ts`.
 * Keeping this module lets callers import a stable `uploadLog` while the host
 * details live behind the platform seam (see src/platform/README.md).
 *
 * NOTE: the paste is public (anyone with the URL can read it) and OBD logs can
 * contain the VIN. The native uploader sets a short auto-expiry.
 */

import { uploadLogNative } from '../platform';
import type { UploadResult } from '../platform';

export type { UploadResult };

/** Upload `text` and resolve with a short URL (native host only). */
export function uploadLog(text: string, filename: string): Promise<UploadResult> {
  return uploadLogNative(text, filename);
}
