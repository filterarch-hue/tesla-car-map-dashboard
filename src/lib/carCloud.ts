/**
 * Upload queue + report inbox for the NaviDash cloud. The box gets its own write token by
 * pairing with a one-time code, so no key is built into the (public) APK.
 */
import type { CarEvent, CarSample } from './carWatch';

const BASE = 'https://navidash-cloud.rmuti-arch.workers.dev';
const K = {
  token: 'navidash.cloud.token',
  queue: 'navidash.cloud.queue',
  reports: 'navidash.cloud.reports',
  dashboard: 'navidash.cloud.dashboard',
  seen: 'navidash.cloud.seen',
};
/** About two days of driving at one reading a minute; well inside localStorage. */
const MAX_SAMPLES = 3000;
const MAX_LOCATIONS = 7 * 24 * 60;
const LOCATION_AGE_MS = 7 * 24 * 60 * 60_000;
const BATCH = 500;

export interface CloudLocation {
  t: number;
  lat: number;
  lng: number;
  accuracy: number | null;
}
export interface CloudReport {
  id: number;
  t: number;
  kind: 'event' | 'daily';
  level: 'info' | 'warn' | 'bad';
  title: string;
  body: string;
  ai: boolean;
  eventId: string | null;
}
export interface CloudDashboardDay {
  d: string;
  cellSpread: number | null;
  packV: number | null;
  ecuVMax: number | null;
  socMin: number | null;
  socMax: number | null;
}
export interface CloudDashboard {
  totalDays: number;
  lastUpload: number | null;
  latest: {
    t: number | null;
    soc: number | null;
    packV: number | null;
    cellSpread: number | null;
    ecuV: number | null;
    ecuVWeekMax: number | null;
    coolantC: number | null;
    cabinC: number | null;
    outsideC: number | null;
    dtcCount: number | null;
    mil: number | null;
  };
  trend: CloudDashboardDay[];
}
interface Queue {
  samples: CarSample[];
  events: CarEvent[];
  locations?: CloudLocation[];
}

export function load<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full: the in-memory copy still works */
  }
}

export class CarCloud {
  private q = load<Queue>(K.queue, { samples: [], events: [] });
  private token = load<string | null>(K.token, null);
  private busy = false;
  reports = load<CloudReport[]>(K.reports, []);
  dashboard = load<CloudDashboard | null>(K.dashboard, null);
  private seen = load<number>(K.seen, 0);
  lastOk: number | null = null;
  error: string | null = null;

  get paired(): boolean {
    return !!this.token;
  }
  get waiting(): number {
    return this.q.samples.length + this.q.events.length + (this.q.locations?.length ?? 0);
  }
  get unseen(): number {
    return this.reports.filter((r) => r.id > this.seen).length;
  }
  markSeen(): void {
    this.seen = this.reports.reduce((m, r) => Math.max(m, r.id), this.seen);
    save(K.seen, this.seen);
  }
  add(samples: CarSample[], events: CarEvent[] = []): void {
    const have = new Set(this.q.samples.map((s) => s.t));
    this.q.samples.push(...samples.filter((s) => !have.has(s.t)));
    if (this.q.samples.length > MAX_SAMPLES) this.q.samples.splice(0, this.q.samples.length - MAX_SAMPLES);
    this.q.events = [...this.q.events, ...events].slice(-200);
    save(K.queue, this.q);
  }
  addLocation(location: CloudLocation): void {
    if (!this.token) return;
    const now = Date.now();
    this.q.locations = [...(this.q.locations ?? []).filter((p) => p.t > now - LOCATION_AGE_MS), location].slice(-MAX_LOCATIONS);
    save(K.queue, this.q);
  }

  /** Returns a message for the driver when it failed, null when paired. */
  async pair(code: string): Promise<string | null> {
    try {
      const r = await post('/pair', null, { code });
      if (!r.ok) return r.status === 403 ? 'รหัสไม่ถูกต้องหรือหมดอายุ' : 'เชื่อมต่อไม่สำเร็จ ลองอีกครั้ง';
      const { token } = (await r.json()) as { token: string };
      this.token = token;
      save(K.token, token);
      this.error = null;
      return null;
    } catch {
      return 'ต่อคลาวด์ไม่ได้ ตรวจเน็ตของรถ';
    }
  }

  /** Sends what is queued and fetches new reports. Keeps the queue on any failure. */
  async sync(): Promise<void> {
    if (!this.token || this.busy) return;
    this.busy = true;
    try {
      let more = true;
      while (more) {
        this.q.locations = (this.q.locations ?? []).filter((p) => p.t > Date.now() - LOCATION_AGE_MS);
        save(K.queue, this.q);
        const samples = this.q.samples.slice(0, BATCH);
        const events = this.q.events.slice(0, 50);
        const locations = this.q.locations.slice(0, BATCH);
        const reportsSince = this.reports.reduce((m, r) => Math.max(m, r.id), 0);
        const r = await post('/ingest', this.token, { samples, events, locations, reportsSince });
        if (r.status === 401) {
          this.token = null;
          localStorage.removeItem(K.token);
          this.error = null;
          return;
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const data = (await r.json()) as {
          reports?: CloudReport[];
          locationAcknowledged?: number[];
          dashboard?: CloudDashboard;
        };
        const sentS = new Set(samples.map((s) => s.t));
        const sentE = new Set(events.map((e) => e.id));
        const sentL = new Set(data.locationAcknowledged ?? []);
        this.q.samples = this.q.samples.filter((s) => !sentS.has(s.t));
        this.q.events = this.q.events.filter((e) => !sentE.has(e.id));
        this.q.locations = this.q.locations.filter((p) => !sentL.has(p.t));
        save(K.queue, this.q);
        if (locations.some((p) => !sentL.has(p.t))) throw new Error('location not acknowledged');
        if (data.reports?.length) {
          const ids = new Set(data.reports.map((x) => x.id));
          this.reports = [...data.reports, ...this.reports.filter((x) => !ids.has(x.id))].sort((a, b) => b.id - a.id).slice(0, 60);
          save(K.reports, this.reports);
        }
        if (data.dashboard) {
          this.dashboard = data.dashboard;
          save(K.dashboard, this.dashboard);
        }
        this.lastOk = Date.now();
        this.error = null;
        more = samples.length === BATCH || events.length === 50 || locations.length === BATCH;
      }
    } catch {
      this.error = 'ยังส่งขึ้นคลาวด์ไม่ได้';
    } finally {
      this.busy = false;
    }
  }
}

async function post(path: string, token: string | null, body: unknown): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 25_000);
  try {
    return await fetch(BASE + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: c.signal,
    });
  } finally {
    clearTimeout(t);
  }
}