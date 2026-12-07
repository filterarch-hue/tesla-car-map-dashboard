/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_MAPS_API_KEY: string;
  /** Optional Google Cloud Map ID; enables vector maps (tilt + heading). */
  readonly VITE_GOOGLE_MAPS_MAP_ID?: string;
  /** GitHub "owner/repo" for OTA updates. Blank/absent disables OTA. */
  readonly VITE_OTA_REPO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** App version baked in at build time (from package.json) — see vite.config.ts. */
declare const __APP_VERSION__: string;

interface Window {
  /** Set by the app; called by the Android wrapper on steering-wheel keys. */
  onCarKey?: (action: 'next' | 'prev' | 'playpause' | 'back') => void;

  // --- OTA bridge (Android ⇆ web) ---
  /** Native OTA interface injected by MainActivity (Android only). */
  AndroidOta?: {
    downloadAndInstall: (url: string, filename: string) => void;
  };
  /** Native → web: download progress, 0..100. */
  onOtaProgress?: (pct: number) => void;
  /** Native → web: download finished, launching the system installer. */
  onOtaInstalling?: () => void;
  /** Native → web: "install unknown apps" permission is required. */
  onOtaNeedsPermission?: () => void;
  /** Native → web: a download/install error occurred. */
  onOtaError?: (message: string) => void;

  // --- Log-share bridge (Android ⇆ web) ---
  /** Native log uploader injected by MainActivity (Android only). */
  AndroidLog?: {
    /** Upload text to a public paste (0x0.st, 24 h expiry); replies via callbacks. */
    upload: (text: string, filename: string) => void;
  };
  /** Native → web: upload succeeded, with the short URL. */
  onLogUploaded?: (url: string) => void;
  /** Native → web: upload failed. */
  onLogUploadError?: (message: string) => void;
}
