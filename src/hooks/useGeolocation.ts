import { useEffect, useRef, useState } from 'react';
import { Geolocation } from '@capacitor/geolocation';
import type { LatLng } from '../lib/maps';

export interface GeoState {
  /** True once we've received at least one real fix. */
  available: boolean;
  position: LatLng | null;
  /** Ground speed in km/h (0 when the device reports null). */
  speedKmh: number;
  /** Heading in degrees (0 = north); null when unknown. */
  heading: number | null;
  error: string | null;
}

const INITIAL: GeoState = {
  available: false,
  position: null,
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
          { enableHighAccuracy: true, timeout: 10000 },
          (pos, err) => {
            if (err || !pos) {
              setState((s) => ({ ...s, error: err?.message ?? 'no fix' }));
              return;
            }
            const { latitude, longitude, speed, heading } = pos.coords;
            setState({
              available: true,
              position: { lat: latitude, lng: longitude },
              speedKmh: speed != null && speed > 0 ? speed * 3.6 : 0,
              heading:
                heading != null && !Number.isNaN(heading) ? heading : null,
              error: null,
            });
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
