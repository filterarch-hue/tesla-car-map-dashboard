# Tesla-Inspired Car Map Dashboard

High-contrast, minimalist car-map dashboard for an 8" 16:9 in-car touchscreen
(Right-Hand Drive). React 18 + TypeScript + Tailwind + Google Maps
(`@react-google-maps/api`). Runs as a PWA or inside an Android 13 WebView
(CarlinKit CarPlay AI Box).

## Android head unit (Capacitor)

The web app is wrapped with Capacitor to run as a native APK on the CarlinKit
Android 13 box, unlocking real GPS (LocationManager), keep-screen-on, landscape
lock, and steering-wheel keys.

```bash
npm run build          # build the web app into dist/
npx cap sync android   # copy dist/ + plugins into the android/ project
npx cap open android   # open in Android Studio to build/run the APK
```

Sideload the APK via a TF card, or over Wireless ADB:

```bash
adb connect <box-ip>:5555
adb install app-debug.apk
```

Native pieces (in `android/`): landscape + `keepScreenOn` + location/BLE
permissions in `AndroidManifest.xml`; `MainActivity.java` forwards steering-wheel
media/back keys into the page as `window.onCarKey('next'|'prev'|'playpause'|'back')`.
Plugins: `@capacitor/geolocation`, `@capacitor-community/keep-awake`, `@capacitor/app`.

App behaviours: long-press a **home/work** tile to save the current spot; an
interrupted route auto-resumes after a restart (persisted to `localStorage`).

## Cloud location history

When the car is paired, fresh GPS fixes are queued about once per minute and
uploaded with the health data. Simulated positions are not uploaded. The cloud
keeps location points separately from health readings and schedules their
deletion after seven days; `car_locations` is available only through the
authenticated owner MCP interface. Old offline points are discarded rather
than uploaded after seven days. The cloud does not include these points in its
health analysis or LINE alerts.

## Setup

```bash
npm install
cp .env.example .env.local   # then paste your Google Maps API key
npm run dev
```

Open the dev server on the head unit over your LAN (Vite prints the Network URL;
`server.host` is already enabled).

### From scratch (how this was scaffolded)

```bash
npm create vite@latest . -- --template react-ts
npm install lucide-react @react-google-maps/api
npm install -D tailwindcss postcss autoprefixer
npx tailwindcss init -p
```

## Architecture

| File | Role |
| --- | --- |
| `src/App.tsx` | State hub: switches between `normal` and `navigation` modes, holds mock vehicle/media/route data. |
| `src/components/MapContainer.tsx` | Google Maps init (`useJsApiLoader`), 45° tilt, 2D/3D + North/Heading camera handling, dark style (raster fallback) or vector Map ID. |
| `src/components/RightSidebar.tsx` | RHD driver column: status bar, gear/temp/lock, search, quick tiles, cancel-route. |
| `src/components/NavigationCard.tsx` | Top-left turn-by-turn card with maneuver arrow + ETA. |
| `src/components/SpeedometerOverlay.tsx` | Floating digital speed card with accent ring + speed-limit badge. |
| `src/components/MediaWidget.tsx` | Compact now-playing player. |
| `src/components/MapViewControls.tsx` | Bottom-left 2D/3D and North-up/Heading-up toggles. |
| `src/types.ts` | Shared TypeScript models. |

## Design notes

- **RHD ergonomics:** primary controls anchored right; turn guidance top-left.
- **Aesthetic:** `bg-black` base, translucent `bg-zinc-900/80 backdrop-blur-md`
  floating panels, `border-zinc-800`.
- **Touch:** all interactive targets ≥ 48px; primary tiles ≥ 64–72px.
- **Typography:** Inter (EN) + Noto Sans Thai (TH), loaded in `index.html`.

The top-center "โหมด" pill is a dev-only toggle to preview both views without a
live route — remove it for production.

## Wiring real data

Replace the mock constants in `App.tsx` with live sources:
geolocation (`navigator.geolocation.watchPosition`) → `speed`/`heading`;
Google Maps Directions API (`google.maps.DirectionsService`) → `NavigationStep` /
`RouteSummary`;
your media/vehicle bridge → `MediaTrack` / `VehicleStatus`.

### 3D tilt / heading + dark theme

Tilt and heading only render on Google's **vector** maps. Set up a Map ID and
point `VITE_GOOGLE_MAPS_MAP_ID` at it:

1. Cloud console → **Map Management** → create a Map ID with **Vector** +
   **Tilt** + **Rotation** enabled (type can't be changed later — pick Vector).
2. Give it a **Dark** map style (Map Styles / the map's Dark mode slot).
3. `MapContainer` passes `colorScheme: DARK` so the vector map actually renders
   in dark — a Map ID with a dark style still renders **light** without it.

Without a Map ID the app falls back to a raster map with the inline dark style
(`DARK_STYLE`): the 2D/3D and North/Heading toggles still fire, but the camera
stays flat and north-up.
