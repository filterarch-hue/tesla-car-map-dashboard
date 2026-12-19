import { useEffect, useRef, useState } from 'react';
import type { ObdApi } from './useObd';
import { ACCORD_HYBRID_COMMANDS, ahInit, ahRead } from '../lib/accordHybrid';
import { STD_PIDS, readMonitorStatus, readStdBytes, scanSupported, stdInit } from '../lib/stdPids';
import { parseDtcs, type CarSample } from '../lib/carWatch';

/** The 202A command carries SOC, pack V, current, cell SOC + temps in one read. */
const BATTERY_CMD = ACCORD_HYBRID_COMMANDS.find((c) => c.pid === '202A')!;
/** Assumed new-pack rating (1.3 kWh / ~259 V). Own estimate, not a Honda spec. */
export const RATED_CAP_AH = 5.0;
const CAP_HISTORY_KEY = 'navidash.capHistory';

export interface CapDay {
  d: string;
  cap: number | null;
  ratio: number | null;
  soc: number | null;
  dcdcC?: number | null;
}

/** One entry per day (last read of the day wins), newest last, max 400 days. */
export function loadCapHistory(): CapDay[] {
  try {
    const v = JSON.parse(localStorage.getItem(CAP_HISTORY_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function saveCapDay(e: CapDay) {
  try {
    const h = loadCapHistory().filter((x) => x.d !== e.d);
    h.push(e);
    localStorage.setItem(CAP_HISTORY_KEY, JSON.stringify(h.slice(-400)));
  } catch {
    /* storage full or unavailable */
  }
}
function today(): string {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}

/** 0 and all-ones replies are "not ready" sentinels (seen with the engine off). */
function capOrNull(v: number | null, max: number): number | null {
  if (v === null || !Number.isFinite(v) || v <= 0 || v >= max) return null;
  return v;
}

/** Standard Mode 01 PIDs that feed the health screen. */
const HEALTH_PIDS = ['01', '05', '5C', '06', '07', '2F', '5E', '42', '5B', '0C'] as const;

/** One full health cycle every ~10 s. Each cycle briefly pauses the Mode 01
 *  gauge poll (one shared ELM327 request slot), so keep it relaxed. */
const INTERVAL_MS = 10000;
/** While navigating only the safety values are read, on the gauge link as it is
 *  (no ELM327 re-init), so the speedometer pauses well under a second. */
const NAV_PIDS = [['01', ''], ['05', 'coolantC'], ['42', 'ecuV'], ['0C', 'rpm']] as const;
const NAV_INTERVAL_MS = 15000;
/** Slow-changing extras for the cloud trend, about once a minute. */
const EXTRA_PIDS = [['3C', 'catC'], ['2D', 'egrErrPct'], ['15', 'rearO2V'], ['04', 'loadPct']] as const;
/** Paired sensors: bit flags, then sensor 1 and 2 (°C + 40). Sensor 1 coolant is already PID 05. */
const PAIR_PIDS = [['67', null, 'coolant2C'], ['68', 'intakeC', 'intake2C']] as const;
const EXTRA_MS = 60000;
/** Re-read the stored codes this often while the car reports any. */
const DTC_MS = 10 * 60000;
/** Let the ELM327 handshake settle before the first read. */
const FIRST_DELAY_MS = 1500;

export interface HealthSnapshot {
  // --- engine / standard OBD ---
  /** Check-engine lamp on (PID 01 bit 7). */
  mil: boolean | null;
  /** Stored DTC count (PID 01 low 7 bits). */
  dtcCount: number | null;
  coolantC: number | null;
  oilC: number | null;
  stftPct: number | null;
  ltftPct: number | null;
  fuelPct: number | null;
  fuelRateLh: number | null;
  /** Control-module voltage (PID 42) ≈ 12 V system. */
  ecuV: number | null;
  /** Hybrid battery remaining life (PID 5B). */
  hvLifePct: number | null;
  /** Engine rpm at the last read (not carried over — it changes quickly). */
  rpm: number | null;
  // --- Accord Hybrid 29-bit block 202A ---
  soc: number | null;
  packV: number | null;
  currentA: number | null;
  cellMaxSoc: number | null;
  cellMinSoc: number | null;
  cabinC: number | null;
  outsideC: number | null;
  /** Candidate capacity word from 202A (Ah). UNCONFIRMED (may be a temperature). */
  hvCapAh: number | null;
  /** Constant 0x2710 word from 202A as %. Meaning unknown. */
  capRatioPct: number | null;
  /** First day in the capacity history, to show drift. */
  capFirstDay: string | null;
  capFirstAh: number | null;
  capDays: number;
  /** epoch ms of the last read that returned anything */
  at: number;
  /** epoch ms of the last good standard-PID read / 202A read */
  stdAt: number | null;
  hvAt: number | null;
  /** epoch ms of the last good capacity value (HVB_CAP or USABLE_CAP) */
  capAt: number | null;
}

/** Only what was really read in one cycle (no carried-over values). */
export interface HealthReading {
  sample: CarSample;
  /** Trouble codes, when they were read in this cycle. */
  codes?: string[];
}

export interface HealthMonitor {
  reading: HealthReading | null;
  snapshot: HealthSnapshot | null;
  busy: boolean;
  error: string | null;
}

type Partial0 = Partial<Omit<HealthSnapshot, 'at' | 'stdAt' | 'hvAt' | 'capAt' | 'capFirstDay' | 'capFirstAh' | 'capDays'>>;

function decodeStd(pid: string, resp: string): number | null {
  const def = STD_PIDS.find((p) => p.pid === pid);
  const b = readStdBytes(pid, resp);
  if (!def || !b) return null;
  return def.decode(b);
}

/**
 * Background reader for the car-health screen (and the battery card). Every
 * cycle it pauses the gauge poll, reads the health PIDs on the 29-bit link,
 * then the hybrid battery block, then hands the channel back. Values that
 * fail to read keep their last good value, so a single dropped reply never
 * blanks the screen.
 *
 * Pass `enabled=false` (a manual OBD panel open) to stop and leave the request
 * channel free. With `nav` only the safety values are read.
 */
export function useHealthMonitor(obd: ObdApi, enabled: boolean, nav = false): HealthMonitor {
  const navRef = useRef(nav);
  navRef.current = nav;
  const extraAtRef = useRef(0);
  const dtcRef = useRef({ at: 0, count: -1 });
  const [reading, setReading] = useState<HealthReading | null>(null);
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const obdRef = useRef(obd);
  obdRef.current = obd;
  const runningRef = useRef(false);
  /** PIDs the car reports as supported (null = not scanned yet / scan failed). */
  const supportedRef = useRef<Set<string> | null>(null);

  // A different dongle (or car) may support a different PID set.
  const deviceId = obd.status.deviceId;
  useEffect(() => {
    supportedRef.current = null;
  }, [deviceId]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    /** Publish this cycle's own values for the watch rules and the cloud. */
    const publish = (values: Record<string, number | boolean | null | undefined>, codes?: string[]) => {
      const sample: CarSample = { t: Date.now() };
      for (const [k, x] of Object.entries(values)) {
        if (typeof x === 'boolean') sample[k] = x ? 1 : 0;
        else if (typeof x === 'number' && Number.isFinite(x)) sample[k] = x;
      }
      if (Object.keys(sample).length > 1) setReading({ sample, codes });
    };
    /** Stored codes (Mode 03), only when the count changed or the list is old. */
    const readCodes = async (count: number): Promise<string[] | undefined> => {
      const d = dtcRef.current;
      if (count === d.count && (count === 0 || Date.now() - d.at < DTC_MS)) return undefined;
      dtcRef.current = { at: Date.now(), count };
      return count === 0 ? [] : parseDtcs(await obdRef.current.raw('03', 4000)) ?? undefined;
    };

    const readNav = async () => {
      const o = obdRef.current;
      if (runningRef.current || cancelled || !o.isConnected()) return;
      runningRef.current = true;
      try {
        o.pausePolling();
        const got: Record<string, number | boolean> = {};
        let codes: string[] | undefined;
        for (const [pid, key] of NAV_PIDS) {
          if (cancelled || !o.isConnected()) break;
          const resp = await o.raw('01' + pid, 1500);
          if (!key) {
            const m = readMonitorStatus(resp);
            if (!m) continue;
            Object.assign(got, m);
            codes = await readCodes(m.dtcCount);
          } else {
            const v = decodeStd(pid, resp);
            if (v !== null) got[key] = v;
          }
        }
        if (!cancelled && Object.keys(got).length) {
          const now = Date.now();
          setSnapshot((prev) => (prev ? { ...prev, ...got, at: now, stdAt: now } : prev));
          publish({ ...got, speedKmh: o.reading.speedKmh }, codes);
        }
      } catch {
        /* next cycle tries again */
      } finally {
        if (obdRef.current.isConnected()) obdRef.current.resumePolling();
        runningRef.current = false;
      }
    };

    const readOnce = async () => {
      const o = obdRef.current;
      if (runningRef.current || cancelled || !o.isConnected()) return;
      runningRef.current = true;
      setBusy(true);
      const fresh: Partial0 = {};
      let gotStd = false;
      let gotHv = false;
      let gotCap = false;
      const extra: Record<string, number | null> = {};
      let codes: string[] | undefined;
      try {
        o.pausePolling();

        // --- standard Mode 01 health PIDs ---
        await stdInit(o);
        if (!supportedRef.current) {
          const scan = await scanSupported(o);
          if (scan.supported.length) supportedRef.current = new Set(scan.supported);
        }
        const sup = supportedRef.current;
        for (const pid of HEALTH_PIDS) {
          if (cancelled || !o.isConnected()) break;
          if (sup && !sup.has(pid)) continue;
          const resp = await o.raw('01' + pid, 2500);
          if (pid === '01') {
            const m = readMonitorStatus(resp);
            if (m) {
              fresh.mil = m.mil;
              fresh.dtcCount = m.dtcCount;
              gotStd = true;
              codes = await readCodes(m.dtcCount);
            }
            continue;
          }
          const v = decodeStd(pid, resp);
          if (v === null) continue;
          gotStd = true;
          switch (pid) {
            case '05': fresh.coolantC = v; break;
            case '5C': fresh.oilC = v; break;
            case '06': fresh.stftPct = v; break;
            case '07': fresh.ltftPct = v; break;
            case '2F': fresh.fuelPct = v; break;
            case '5E': fresh.fuelRateLh = v; break;
            case '42': fresh.ecuV = v; break;
            case '5B': fresh.hvLifePct = v; break;
            case '0C': fresh.rpm = v; break;
          }
        }

        if (sup && Date.now() - extraAtRef.current > EXTRA_MS) {
          extraAtRef.current = Date.now();
          for (const [pid, key] of EXTRA_PIDS) {
            if (cancelled || !o.isConnected()) break;
            if (sup.has(pid)) extra[key] = decodeStd(pid, await o.raw('01' + pid, 2000));
          }
          for (const [pid, first, second] of PAIR_PIDS) {
            if (cancelled || !o.isConnected()) break;
            const b = sup.has(pid) ? readStdBytes(pid, await o.raw('01' + pid, 2000)) : null;
            if (b && first && b[0] & 1 && b.length > 1) extra[first] = b[1] - 40;
            if (b && b[0] & 2 && b.length > 2) extra[second] = b[2] - 40;
          }
        }

        // --- Accord Hybrid HV battery block ---
        if (!cancelled && o.isConnected()) {
          await ahInit(o);
          const { decoded } = await ahRead(o, BATTERY_CMD);
          const get = (id: string) => decoded.find((d) => d.id === id)?.value ?? null;
          const hv = {
            soc: get('SOC'),
            packV: get('HVB_V'),
            currentA: get('HVB_I'),
            cellMaxSoc: get('CELL_MAX_SOC'),
            cellMinSoc: get('CELL_MIN_SOC'),
            cabinC: get('AAT_CAB'),
            outsideC: get('AAT_OUT'),
          };
          for (const [k, v] of Object.entries(hv)) {
            if (v !== null) {
              (fresh as unknown as Record<string, number>)[k] = v;
              gotHv = true;
            }
          }
          const cap = capOrNull(get('CAP_CAND'), 20);
          const ratio = capOrNull(get('RATIO_CAND'), 655);
          if (cap !== null) {
            fresh.hvCapAh = cap;
            gotCap = true;
          }
          if (ratio !== null) fresh.capRatioPct = ratio;
          if (cap !== null || ratio !== null) {
            saveCapDay({ d: today(), cap, ratio, soc: hv.soc });
          }
        }

        if (!cancelled && (gotStd || gotHv || gotCap)) {
          const now = Date.now();
          // The cloud keeps only the fields it knows, so unconfirmed ones are dropped there.
          publish({ ...fresh, ...extra, speedKmh: o.reading.speedKmh }, codes);
          setSnapshot((prev) => {
            const pick = <K extends keyof Partial0>(k: K) =>
              (fresh[k] ?? prev?.[k] ?? null) as HealthSnapshot[K];
            return {
              mil: pick('mil'),
              dtcCount: pick('dtcCount'),
              coolantC: pick('coolantC'),
              oilC: pick('oilC'),
              stftPct: pick('stftPct'),
              ltftPct: pick('ltftPct'),
              fuelPct: pick('fuelPct'),
              fuelRateLh: pick('fuelRateLh'),
              ecuV: pick('ecuV'),
              hvLifePct: pick('hvLifePct'),
              rpm: gotStd ? fresh.rpm ?? null : prev?.rpm ?? null,
              soc: pick('soc'),
              packV: pick('packV'),
              currentA: pick('currentA'),
              cellMaxSoc: pick('cellMaxSoc'),
              cellMinSoc: pick('cellMinSoc'),
              cabinC: pick('cabinC'),
              outsideC: pick('outsideC'),
              hvCapAh: pick('hvCapAh'),
              capRatioPct: pick('capRatioPct'),
              ...(() => {
                const h = loadCapHistory().filter((x) => x.cap !== null);
                return {
                  capFirstDay: h[0]?.d ?? null,
                  capFirstAh: h[0]?.cap ?? null,
                  capDays: h.length,
                };
              })(),
              at: now,
              stdAt: gotStd ? now : prev?.stdAt ?? null,
              hvAt: gotHv ? now : prev?.hvAt ?? null,
              capAt: gotCap ? now : prev?.capAt ?? null,
            };
          });
          setError(null);
        } else if (!cancelled) {
          setError('no-data');
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        // Always hand the channel back to the Mode 01 gauges.
        try {
          const o2 = obdRef.current;
          if (o2.isConnected()) {
            await o2.restoreDefaults();
            o2.resumePolling();
          }
        } catch {
          /* ignore */
        }
        runningRef.current = false;
        if (!cancelled) setBusy(false);
      }
    };

    const loop = async () => {
      await (navRef.current ? readNav() : readOnce());
      if (!cancelled) timer = setTimeout(loop, navRef.current ? NAV_INTERVAL_MS : INTERVAL_MS);
    };
    timer = setTimeout(loop, FIRST_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled]);

  return { snapshot, busy, error, reading };
}
