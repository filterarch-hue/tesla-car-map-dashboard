/**
 * Platform adapter contracts — the seam for porting NaviDash off Android.
 *
 * The React/TS core never touches `window.Android*`, Capacitor, serial, or CAN
 * directly; it goes through these capabilities. To move to a new host (e.g.
 * Linux/Electron on a Raspberry Pi 5), implement the same capabilities for that
 * host and leave the core untouched. See src/platform/README.md and
 * docs/pi5-architecture.md.
 */

export type PlatformId = 'android-capacitor' | 'web' | 'linux-electron';

/** Result of uploading a log blob to share with the assistant. */
export interface UploadResult {
  ok: boolean;
  /** Short paste URL on success. */
  url?: string;
  error?: string;
}

/** Share diagnostic text to a URL the assistant can fetch (no CORS natively). */
export interface LogUploader {
  readonly available: boolean;
  upload(text: string, filename: string): Promise<UploadResult>;
}

/** Download + install an app update (OTA). */
export interface AppInstaller {
  readonly available: boolean;
  install(url: string, filename: string): void;
}

export type CarKeyAction = 'next' | 'prev' | 'playpause' | 'back';

/** Steering-wheel / media hardware keys. */
export interface CarKeyEvents {
  /** Subscribe; returns an unsubscribe function. */
  subscribe(handler: (action: CarKeyAction) => void): () => void;
}

/**
 * Raw OBD/ELM transport (today: BLE via Capacitor; on Pi: serial/BlueZ).
 * Documented here as the seam — the concrete impl currently lives in
 * src/lib/obd.ts and should migrate behind this interface when porting.
 */
export interface ObdTransport {
  isConnected(): boolean;
  /** Send a raw command, return the raw reply text. */
  raw(cmd: string, timeoutMs?: number): Promise<string>;
}

/**
 * FUTURE (Pi 5 + CAN HAT / SocketCAN): raw CAN access for ADAS/opendbc.
 * Not implemented on the Android/ELM327 host.
 */
export interface CanBus {
  readonly available: boolean;
  /** Subscribe to decoded frames {id, data}. Returns an unsubscribe fn. */
  subscribe(handler: (frame: { id: number; data: Uint8Array }) => void): () => void;
}
