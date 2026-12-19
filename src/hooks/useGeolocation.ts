import { useEffect, useRef, useState } from 'react';
import { Geolocation } from '@capacitor/geolocation';
import type { LatLng } from '../lib/maps';

export interface GeoState {
  /** True once we've received at least one real fix. */
  available: boolean;
  position: LatLng | null;
  timestamp: number | null;
  accuracy: number | null;
  /** Ground speed in km/h (0 when the device reports null). */
  speedKmh: number;
  /** Heading in degrees (0 = north); null when unknown. */
  heading: number | null;
  error: string | null;
}

/** Below this speed (km/h) GPS heading is noise, so the last good one is kept. */
const MIN_HEADING_KMH = 4;

const INITIAL: GeoState = {
  available: false,
  position: null,
  timestamp: null,
  accuracy: null,
  speedKmh: 0,
  heading: null,
  error: null,
};

/**
 * Subscribes to location via the Capacitor Geolocation plugin, which uses the
 * native LocationManager on the Android head unit and falls back to the browser
 * geolocation on the web. Yields live speed + heading when the device reports
 * them; otherwise `available` stays false and callers fall back to mocks/sim.
 */
export function useGeolocation(enabled = true): GeoState {
  const [state, setState] = useState<GeoState>(INITIAL);
  const watchId = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const start = async () => {
      try {
        await Geolocation.requestPermissions();
      } catch {
        /* web prompts on watch; native may already be granted */
      }
      try {
        const id = await Geolocation.watchPosition(
          {
            enableHighAccuracy: true,
            timeout: 10000,
            // Android: without these the plugin asks for a fix only every
            // `timeout` ms (10 s), which makes the map jump.
            interval: 1000,
            minimumUpdateInterval: 500,
          },
          (pos, err) => {
            if (err || !pos) {
              setState((s) => ({ ...s, error: err?.message ?? 'no fix' }));
              return;
            }
            const { latitude, longitude, speed, heading } = pos.coords;
            const speedKmh = speed != null && speed > 0 ? speed * 3.6 : 0;
            const validHeading = heading != null && !Number.isNaN(heading);
            setState((s) => ({
              available: true,
              position: { lat: latitude, lng: longitude },
              timestamp: pos.timestamp,
              accuracy: pos.coords.accuracy,
              speedKmh,
              heading:
                validHeading && (speedKmh >= MIN_HEADING_KMH || s.heading == null)
                  ? heading
                  : s.heading,
              error: null,
            }));
          }
        );
        if (cancelled) Geolocation.clearWatch({ id });
        else watchId.current = id;
      } catch (e) {
        setState((s) => ({
          ...s,
          error: e instanceof Error ? e.message : 'geolocation unavailable',
        }));
      }
    };

    start();

    return () => {
      cancelled = true;
      if (watchId.current) {
        Geolocation.clearWatch({ id: watchId.current });
        watchId.current = null;
      }
    };
  }, [enabled]);

  return state;
}
