import { useEffect, useRef, useState } from 'react';
import type { ObdApi } from './useObd';
import { ACCORD_HYBRID_COMMANDS, ahInit, ahRead } from '../lib/accordHybrid';
import { STD_PIDS, readStdBytes, scanSupported, stdInit } from '../lib/stdPids';

/** The 202A command carries SOC, pack V, current, cell SOC + temps in one read. */
const BATTERY_CMD = ACCORD_HYBRID_COMMANDS.find((c) => c.pid === '202A')!;
/** DID 2012 (ECU 18DBEFF1) carries USABLE_CAP; capacity drifts slowly, so read it rarely. */
const CAPACITY_CMD = ACCORD_HYBRID_COMMANDS.find((c) => c.pid === '2012')!;
const CAPACITY_EVERY_MS = 60000;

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
  /** HVB_CAP from 202A (Ah). Not yet calibrated against a known pack rating. */
  hvCapAh: number | null;
  /** USABLE_CAP from 2012 (%). Meaning not yet confirmed on this car. */
  usableCapPct: number | null;
  /** epoch ms of the last read that returned anything */
  at: number;
  /** epoch ms of the last good standard-PID read / 202A read */
  stdAt: number | null;
  hvAt: number | null;
  /** epoch ms of the last good capacity value (HVB_CAP or USABLE_CAP) */
  capAt: number | null;
}

export interface HealthMonitor {
  snapshot: HealthSnapshot | null;
  busy: boolean;
  error: string | null;
}

type Partial0 = Partial<Omit<HealthSnapshot, 'at' | 'stdAt' | 'hvAt' | 'capAt'>>;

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
 * Pass `enabled=false` (navigation, or a manual OBD panel open) to stop and
 * leave the request channel free.
 */
export function useHealthMonitor(obd: ObdApi, enabled: boolean): HealthMonitor {
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const obdRef = useRef(obd);
  obdRef.current = obd;
  const runningRef = useRef(false);
  /** PIDs the car reports as supported (null = not scanned yet / scan failed). */
  const supportedRef = useRef<Set<string> | null>(null);
  /** epoch ms of the last 2012 capacity read attempt. */
  const lastCapReadRef = useRef(0);

  // A different dongle (or car) may support a different PID set.
  const deviceId = obd.status.deviceId;
  useEffect(() => {
    supportedRef.current = null;
  }, [deviceId]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const readOnce = async () => {
      const o = obdRef.current;
      if (runningRef.current || cancelled || !o.isConnected()) return;
      runningRef.current = true;
      setBusy(true);
      const fresh: Partial0 = {};
      let gotStd = false;
      let gotHv = false;
      let gotCap = false;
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
            const b = readStdBytes('01', resp);
            if (b && b.length) {
              fresh.mil = (b[0] & 0x80) !== 0;
              fresh.dtcCount = b[0] & 0x7f;
              gotStd = true;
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
          const cap = capOrNull(get('HVB_CAP'), 655);
          if (cap !== null) {
            fresh.hvCapAh = cap;
            gotCap = true;
          }
        }

        // --- usable capacity (DID 2012), about once a minute ---
        if (!cancelled && o.isConnected() && Date.now() - lastCapReadRef.current >= CAPACITY_EVERY_MS) {
          lastCapReadRef.current = Date.now();
          const { decoded } = await ahRead(o, CAPACITY_CMD);
          const u = capOrNull(decoded.find((d) => d.id === 'USABLE_CAP')?.value ?? null, 255);
          if (u !== null) {
            fresh.usableCapPct = u;
            gotCap = true;
          }
        }

        if (!cancelled && (gotStd || gotHv || gotCap)) {
          const now = Date.now();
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
              usableCapPct: pick('usableCapPct'),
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
      await readOnce();
      if (!cancelled) timer = setTimeout(loop, INTERVAL_MS);
    };
    timer = setTimeout(loop, FIRST_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled]);

  return { snapshot, busy, error };
}
