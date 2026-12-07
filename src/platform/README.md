# src/platform — host adapter layer

This folder is the **seam** between NaviDash's portable core (React/TS UI +
logic) and whatever host it runs on. The core imports capabilities from
`src/platform` and never touches `window.Android*`, Capacitor, serial, or CAN
directly. Porting to a new host = reimplementing this layer, not rewriting the app.

See `docs/pi5-architecture.md` for the full migration plan.

## Files
- **`types.ts`** — capability contracts: `LogUploader`, `AppInstaller`,
  `CarKeyEvents`, `ObdTransport`, and (future) `CanBus`.
- **`nativeBridge.ts`** — the single module that touches the Android native
  bridges (`window.AndroidOta`, `window.AndroidLog`) + Capacitor. **To port to
  Pi 5 / Electron, replace this file.**
- **`index.ts`** — public entry point; import from `../platform`.

## Current wiring (Android / CarlinKit)
| Capability | Where it's implemented today | Status |
|---|---|---|
| LogUploader | `nativeBridge.uploadLogNative` → `window.AndroidLog` (0x0.st/dpaste native POST) | ✅ via this layer (`src/lib/logshare.ts` delegates here) |
| AppInstaller | `nativeBridge.installUpdateNative` → `window.AndroidOta` | ✅ available here; `src/lib/ota.ts` still calls `window.AndroidOta` directly — migrate to `installUpdateNative` next |
| ObdTransport | `src/lib/obd.ts` (Capacitor BLE) | ⏳ documented seam; migrate behind `ObdTransport` when porting |
| CarKeyEvents | `window.onCarKey` (set in app) + `MainActivity.dispatchKeyEvent` | ⏳ documented seam |
| CanBus | — | 🔮 future (Pi 5 + CAN HAT / SocketCAN) |

## Porting checklist (→ Pi 5 / Linux)
1. Swap the host shell: Capacitor-Android → Electron (Node access) or Chromium kiosk.
2. Reimplement `nativeBridge.ts` for Linux (log upload via plain `fetch`; OTA via git/image).
3. Provide `ObdTransport` over serial/BlueZ.
4. Add a `CanBus` impl over SocketCAN (`can0`) and feed the opendbc parser (pure TS, lives in core).
5. Handle display (HDMI), power (ACC-sensed), and autostart at the OS level.
