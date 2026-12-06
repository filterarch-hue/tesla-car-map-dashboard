import type { LatLng } from './maps';

/** Persisted saved places (home/work/…) and the last active destination, so
 *  the app survives a head-unit power blip and can resume navigation. */

const PLACES_KEY = 'carmap.places';
const DEST_KEY = 'carmap.activeDestination';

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
