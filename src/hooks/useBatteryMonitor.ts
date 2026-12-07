import { useEffect, useRef, useState } from 'react';
import type { ObdApi } from './useObd';
import { ACCORD_HYBRID_COMMANDS, ahInit, ahRead } from '../lib/accordHybrid';

/** The 202A command carries SOC, pack V, current, cell SOC + temps in one read. */
const BATTERY_CMD = ACCORD_HYBRID_COMMANDS.find((c) => c.pid === '202A')!;

/** How often to grab a fresh battery snapshot (ms). Each read briefly pauses
 *  the Mode 01 gauge poll and re-negotiates 29-bit, so keep it relaxed. */
const INTERVAL_MS = 8000;
/** Let the ELM327 handshake settle before the first 29-bit read. */
const FIRST_DELAY_MS = 1500;

export interface BatterySnapshot {
  soc: number | null;
  packV: number | null;
  currentA: number | null;
  cellMaxSoc: number | null;
  cellMinSoc: number | null;
  cabinC: number | null;
  outsideC: number | null;
  /** epoch ms when this snapshot was read */
  at: number;
}

export interface BatteryMonitor {
  snapshot: BatterySnapshot | null;
  busy: boolean;
  error: string | null;
}

/**
 * Periodically reads the Accord Hybrid HV-battery block (29-bit, DID 202A) in
 * the background so a dashboard card can show live SOC/voltage without the user
 * opening the Mode 22 panel. Each cycle pauses the gauge poll, switches to
 * 29-bit, reads once, then restores Mode 01 defaults and resumes the gauges —
 * the same handshake the manual reader uses, just on a timer.
 *
 * Pass `enabled=false` (e.g. during navigation or while a manual OBD panel is
 * open) to stop polling and leave the single request channel free.
 */
export function useBatteryMonitor(obd: ObdApi, enabled: boolean): BatteryMonitor {
  const [snapshot, setSnapshot] = useState<BatterySnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // obd is a fresh object literal each render; keep a ref so the effect below
  // can depend only on `enabled` and not restart every render.
  const obdRef = useRef(obd);
  obdRef.current = obd;
  const runningRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const readOnce = async () => {
      const o = obdRef.current;
      if (runningRef.current || cancelled || !o.isConnected()) return;
      runningRef.current = true;
      setBusy(true);
      try {
        o.pausePolling();
        await ahInit(o);
        const { decoded } = await ahRead(o, BATTERY_CMD);
        const get = (id: string) => decoded.find((d) => d.id === id)?.value ?? null;
        const fresh = {
          soc: get('SOC'),
          packV: get('HVB_V'),
          currentA: get('HVB_I'),
          cellMaxSoc: get('CELL_MAX_SOC'),
          cellMinSoc: get('CELL_MIN_SOC'),
          cabinC: get('AAT_CAB'),
          outsideC: get('AAT_OUT'),
        };
        // A timed-out / crossed read comes back all-null. Don't blank the card:
        // keep the last good values and merge in whatever this read did return.
        const gotSomething = Object.values(fresh).some((v) => v !== null);
        if (!cancelled && gotSomething) {
          setSnapshot((prev) => ({
            soc: fresh.soc ?? prev?.soc ?? null,
            packV: fresh.packV ?? prev?.packV ?? null,
            currentA: fresh.currentA ?? prev?.currentA ?? null,
            cellMaxSoc: fresh.cellMaxSoc ?? prev?.cellMaxSoc ?? null,
            cellMinSoc: fresh.cellMinSoc ?? prev?.cellMinSoc ?? null,
            cabinC: fresh.cabinC ?? prev?.cabinC ?? null,
            outsideC: fresh.outsideC ?? prev?.outsideC ?? null,
            at: Date.now(),
          }));
          setError(null);
        } else if (!cancelled) {
          setError('no-data');
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        // Always hand the channel back to the Mode 01 gauges.
        try {
          const o = obdRef.current;
          if (o.isConnected()) {
            await o.restoreDefaults();
            o.resumePolling();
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
