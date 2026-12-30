import { useCallback, useEffect, useState } from 'react';
import { CarWatch, emptyWatch, type CarEvent, type CarSample, type WatchState } from '../lib/carWatch';
import { CarCloud, load, save, type CloudDashboard, type CloudReport } from '../lib/carCloud';
import type { HealthReading } from './useHealthMonitor';
import type { GeoState } from './useGeolocation';

const WATCH_KEY = 'navidash.watch';
const EVENTS_KEY = 'navidash.events';
const EVENTS_SEEN_KEY = 'navidash.eventsSeen';
const NORMAL_GAP_MS = 60_000;
/** Detailed readings kept before an event and sent after it. */
const AROUND_MS = 10 * 60_000;
const SYNC_MS = 2 * 60_000;

export interface CarCloudApi {
  /** Serious event waiting for the driver's "รับทราบ". */
  alert: CarEvent | null;
  dismissAlert: () => void;
  /** Coolant °C while still too hot after the warning was closed. */
  stillHot: number | null;
  events: CarEvent[];
  reports: CloudReport[];
  dashboard: CloudDashboard | null;
  liveSample: CarSample | null;
  unseen: number;
  markSeen: () => void;
  refresh: () => void;
  paired: boolean;
  waiting: number;
  lastOk: number | null;
  error: string | null;
  pair: (code: string) => Promise<string | null>;
}

/** Checks every fresh reading in the car, queues readings, and syncs when online. */
export function useCarCloud(reading: HealthReading | null, gps: GeoState, simulating: boolean): CarCloudApi {
  const [core] = useState(() => ({
    cloud: new CarCloud(),
    watch: new CarWatch(load<WatchState>(WATCH_KEY, emptyWatch())),
    recent: [] as CarSample[],
    lastQueued: 0,
    lastEvent: 0,
    lastLocation: 0,
  }));
  const [alerts, setAlerts] = useState<CarEvent[]>([]);
  const [events, setEvents] = useState<CarEvent[]>(() => load<CarEvent[]>(EVENTS_KEY, []));
  const [eventsSeen, setEventsSeen] = useState(() => load<number>(EVENTS_SEEN_KEY, 0));
  const [stillHot, setStillHot] = useState<number | null>(null);
  const [, redraw] = useState(0);

  const sync = useCallback(async () => {
    await core.cloud.sync();
    redraw((n) => n + 1);
  }, [core]);

  useEffect(() => {
    const { position, timestamp, accuracy } = gps;
    if (simulating || gps.error || !position || timestamp == null || !core.cloud.paired ||
        !Number.isFinite(timestamp) || Date.now() - timestamp > 30_000 || timestamp > Date.now() ||
        !Number.isFinite(position.lat) || Math.abs(position.lat) > 90 ||
        !Number.isFinite(position.lng) || Math.abs(position.lng) > 180 ||
        (accuracy != null && (!Number.isFinite(accuracy) || accuracy < 0)) ||
        timestamp - core.lastLocation < NORMAL_GAP_MS) return;
    core.lastLocation = timestamp;
    core.cloud.addLocation({ t: Math.round(timestamp), lat: position.lat, lng: position.lng, accuracy });
  }, [gps, simulating, core]);

  useEffect(() => {
    if (!reading) return;
    const { sample, codes } = reading;
    const { cloud, watch } = core;
    core.recent = [...core.recent.filter((s) => s.t > sample.t - AROUND_MS), sample];
    const found = watch.feed(sample, codes);
    save(WATCH_KEY, watch.state);
    if (typeof sample.coolantC === 'number') setStillHot(watch.isActive('coolant') ? sample.coolantC : null);
    if (found.length) {
      core.lastQueued = core.lastEvent = sample.t;
      cloud.add(core.recent, found);
      setEvents((prev) => {
        const next = [...found, ...prev].slice(0, 100);
        save(EVENTS_KEY, next);
        return next;
      });
      const bad = found.filter((e) => e.level === 'bad');
      if (bad.length) setAlerts((prev) => [...prev, ...bad]);
      void sync();
      // The cloud analyses 90 s after the event: give it the readings after it
      // first, then come back for the result.
      setTimeout(() => void sync(), 75_000);
      setTimeout(() => void sync(), 125_000);
    } else if (watch.building || sample.t - core.lastEvent < AROUND_MS || sample.t - core.lastQueued >= NORMAL_GAP_MS) {
      core.lastQueued = sample.t;
      cloud.add([sample]);
    }
  }, [reading, core, sync]);

  useEffect(() => {
    const now = () => void sync();
    const first = setTimeout(now, 8000);
    const id = setInterval(now, SYNC_MS);
    window.addEventListener('online', now);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener('online', now);
    };
  }, [sync]);

  const pair = useCallback(
    async (code: string) => {
      const err = await core.cloud.pair(code);
      if (!err) await sync();
      return err;
    },
    [core, sync]
  );
  const markSeen = useCallback(() => {
    core.cloud.markSeen();
    const t = Date.now();
    save(EVENTS_SEEN_KEY, t);
    setEventsSeen(t);
  }, [core]);
  const dismissAlert = useCallback(() => setAlerts((a) => a.slice(1)), []);
  const refresh = useCallback(() => void sync(), [sync]);

  const c = core.cloud;
  return {
    alert: alerts[0] ?? null,
    dismissAlert,
    stillHot: alerts.length ? null : stillHot,
    events,
    reports: c.reports,
    dashboard: c.dashboard,
    liveSample: reading?.sample ?? null,
    unseen: c.unseen + events.filter((e) => e.t > eventsSeen).length,
    markSeen,
    refresh,
    paired: c.paired,
    waiting: c.waiting,
    lastOk: c.lastOk,
    error: c.error,
    pair,
  };
}