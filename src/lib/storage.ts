import type { LatLng } from './maps';

/** Persisted saved places (home/work/…) and the last active destination, so
 *  the app survives a head-unit power blip and can resume navigation. */

const PLACES_KEY = 'carmap.places';
const DEST_KEY = 'carmap.activeDestination';
const SHOWMAP_KEY = 'carmap.showMap';

/** Whether the Google map view is shown. Defaults to false (hidden) — the map
 *  isn't reliable on the head unit yet, so the dashboard runs map-free until the
 *  user turns it back on from the gear menu. */
export function loadShowMap(): boolean {
  return localStorage.getItem(SHOWMAP_KEY) === '1';
}

export function saveShowMap(on: boolean): void {
  localStorage.setItem(SHOWMAP_KEY, on ? '1' : '0');
}

const OBD_DEVICE_KEY = 'carmap.obdDevice';
const HOME_KEY = 'carmap.home';

export interface SavedObdDevice {
  deviceId: string;
  name: string;
}

/** The OBD dongle that last connected successfully, so later launches can
 *  reconnect straight away without a BLE scan. */
export function loadObdDevice(): SavedObdDevice | null {
  try {
    const v = localStorage.getItem(OBD_DEVICE_KEY);
    const d = v ? (JSON.parse(v) as SavedObdDevice) : null;
    return d && d.deviceId ? d : null;
  } catch {
    return null;
  }
}

export function saveObdDevice(d: SavedObdDevice | null): void {
  if (d) localStorage.setItem(OBD_DEVICE_KEY, JSON.stringify(d));
  else localStorage.removeItem(OBD_DEVICE_KEY);
}

export type HomeScreen = 'health' | 'map';

/** Which screen the app opens on. Defaults to the car-health screen. */
export function loadHome(): HomeScreen {
  return localStorage.getItem(HOME_KEY) === 'map' ? 'map' : 'health';
}

export function saveHome(h: HomeScreen): void {
  localStorage.setItem(HOME_KEY, h);
}

export function loadPlaces(): Record<string, LatLng> {
  try {
    return JSON.parse(localStorage.getItem(PLACES_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function savePlace(id: string, loc: LatLng): void {
  const places = loadPlaces();
  places[id] = loc;
  localStorage.setItem(PLACES_KEY, JSON.stringify(places));
}

export function loadActiveDestination(): LatLng | null {
  try {
    const v = localStorage.getItem(DEST_KEY);
    return v ? (JSON.parse(v) as LatLng) : null;
  } catch {
    return null;
  }
}

export function saveActiveDestination(loc: LatLng | null): void {
  if (loc) localStorage.setItem(DEST_KEY, JSON.stringify(loc));
  else localStorage.removeItem(DEST_KEY);
}
