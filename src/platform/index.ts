/**
 * Platform layer entry point. Import platform capabilities from here, not from
 * `window.*` or Capacitor directly, so the core stays host-agnostic.
 *
 * See README.md in this folder and docs/pi5-architecture.md.
 */

export * from './types';
export {
  isNative,
  platformId,
  logUploadAvailable,
  uploadLogNative,
  installerAvailable,
  installUpdateNative,
} from './nativeBridge';
