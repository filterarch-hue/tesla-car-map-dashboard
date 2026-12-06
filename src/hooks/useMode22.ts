import { useCallback, useEffect, useRef, useState } from 'react';
import type { ObdApi } from './useObd';
import {
  parse22,
  expandDids,
  rowsToCsv,
  saveCsvFile,
  type CsvRow,
  type DidResult,
} from '../lib/mode22';

/** Scanner configuration (persisted to localStorage). */
export interface Mode22Config {
  /** ATSH request header — the target ECU, e.g. "7E4" (hybrid battery/IPU). */
  header: string;
  /** ATCRA response filter, e.g. "7EC". Empty = accept any responder. */
  respFilter: string;
  /** Inclusive DID sweep range (4-hex-char), e.g. "1000".."10FF". */
  startDid: string;
  endDid: string;
  /** Pause between DIDs (ms) to ease the bus. */
  perDidDelayMs: number;
}

/** A DID that answered, with its latest value and change history. */
export interface LiveEntry {
  did: string;
  data: string;
  prevData: string;
  bytes: number;
  count: number;
  changes: number;
  lastTime: string;
  /** Date.now() of the last value change (used to flash the row). */
  changedAt: number;
}

export type Mode22State = 'idle' | 'configuring' | 'scanning' | 'error';

export interface Mode22Progress {
  pass: number;
  index: number;
  total: number;
  current: string;
}

export interface Mode22Api {
  state: Mode22State;
  error: string | null;
  config: Mode22Config;
  setConfig: (patch: Partial<Mode22Config>) => void;
  live: LiveEntry[];
  rows: CsvRow[];
  progress: Mode22Progress;
  start: () => void;
  stop: () => Promise<void>;
  clear: () => void;
  saveCsv: () => Promise<void>;
  /** Result of the last CSV save (where it landed), or null. */
  lastSave: string | null;
}

const CONFIG_KEY = 'carmap.mode22.config';
const ROWS_KEY = 'carmap.mode22.rows';
const MAX_ROWS = 5000;

const DEFAULT_CONFIG: Mode22Config = {
  // NOTE: 7E4→7EC is a common secondary-ECU pairing on Honda hybrids, but the
  // exact ID varies by model year — confirm/adjust for the Accord Hybrid 2019.
  header: '7E4',
  respFilter: '7EC',
  startDid: '1000',
  endDid: '10FF',
  perDidDelayMs: 25,
};

function loadConfig(): Mode22Config {
  try {
    const v = localStorage.getItem(CONFIG_KEY);
    return v ? { ...DEFAULT_CONFIG, ...JSON.parse(v) } : DEFAULT_CONFIG;
  } catch {
    return DEFAULT_CONFIG;
  }
}

function loadRows(): CsvRow[] {
  try {
    const v = localStorage.getItem(ROWS_KEY);
    return v ? (JSON.parse(v) as CsvRow[]) : [];
  } catch {
    return [];
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Drives a Mode 22 sweep over the shared OBD (ELM327) connection. */
export function useMode22(obd: ObdApi): Mode22Api {
  const [state, setState] = useState<Mode22State>('idle');
  const [error, setError] = useState<string | null>(null);
  const [config, setConfigState] = useState<Mode22Config>(loadConfig);
  const [live, setLive] = useState<LiveEntry[]>([]);
  const [rows, setRows] = useState<CsvRow[]>(loadRows);
  const [progress, setProgress] = useState<Mode22Progress>({
    pass: 0,
    index: 0,
    total: 0,
    current: '',
  });
  const [lastSave, setLastSave] = useState<string | null>(null);

  // Mutable mirrors so the long-running loop reads fresh values.
  const obdRef = useRef(obd);
  obdRef.current = obd;
  const configRef = useRef(config);
  configRef.current = config;
  const stateRef = useRef(state);
  stateRef.current = state;

  const runningRef = useRef(false);
  const scanPromiseRef = useRef<Promise<void> | null>(null);
  const liveRef = useRef<Map<string, LiveEntry>>(new Map());
  const rowsRef = useRef<CsvRow[]>(rows);
  const lastLoggedRef = useRef<Map<string, string>>(new Map());
  const lastProgRef = useRef(0);

  const setConfig = useCallback((patch: Partial<Mode22Config>) => {
    setConfigState((c) => {
      const next = { ...c, ...patch };
      try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const flushLive = useCallback(() => {
    setLive(
      [...liveRef.current.values()].sort((a, b) => a.did.localeCompare(b.did))
    );
  }, []);

  const persistRows = useCallback(() => {
    try {
      localStorage.setItem(ROWS_KEY, JSON.stringify(rowsRef.current));
    } catch {
      /* ignore (quota) */
    }
  }, []);

  const recordPositive = useCallback(
    (r: DidResult) => {
      const now = new Date();
      const time = now.toTimeString().slice(0, 8);
      const prev = liveRef.current.get(r.did);
      const changed = !prev || prev.data !== r.data;
      liveRef.current.set(r.did, {
        did: r.did,
        data: r.data,
        prevData: prev?.data ?? '',
        bytes: r.data.length / 2,
        count: (prev?.count ?? 0) + 1,
        changes: (prev?.changes ?? 0) + (changed && prev ? 1 : 0),
        lastTime: time,
        changedAt: changed ? now.getTime() : prev?.changedAt ?? 0,
      });

      // CSV: log first sighting and every subsequent value change (non-7F only).
      if (lastLoggedRef.current.get(r.did) !== r.data) {
        lastLoggedRef.current.set(r.did, r.data);
        const row: CsvRow = {
          iso: now.toISOString(),
          time,
          did: r.did,
          dataHex: r.data,
          bytes: r.data.length / 2,
          raw: r.raw,
        };
        rowsRef.current = [...rowsRef.current, row].slice(-MAX_ROWS);
        persistRows();
        setRows(rowsRef.current);
      }
      flushLive();
    },
    [flushLive, persistRows]
  );

  const flushProgress = useCallback(
    (pass: number, index: number, total: number, current: string) => {
      const t = Date.now();
      if (t - lastProgRef.current > 120 || index === total) {
        lastProgRef.current = t;
        setProgress({ pass, index, total, current });
      }
    },
    []
  );

  const runScan = useCallback(async () => {
    const o = obdRef.current;
    const cfg = configRef.current;
    const dids = expandDids(cfg.startDid, cfg.endDid);
    if (dids.length === 0) {
      setError('ช่วง DID ไม่ถูกต้อง (ใช้เลขฐานสิบหก เช่น 1000–10FF)');
      setState('error');
      runningRef.current = false;
      return;
    }
    try {
      setState('configuring');
      o.pausePolling();
      await delay(150);
      // ISO 15765-4 CAN 11-bit / 500 kbps — standard for Honda.
      await o.raw('ATSP6', 3000);
      await o.raw('ATCAF1', 2000); // auto ISO-TP reassembly of multi-frame data
      await o.raw('ATSH' + cfg.header, 2000);
      await o.raw(cfg.respFilter ? 'ATCRA' + cfg.respFilter : 'ATCRA', 2000);
      await o.raw('ATST32', 2000); // ~200 ms per-request timeout
      setState('scanning');

      let pass = 0;
      while (runningRef.current) {
        pass += 1;
        for (let i = 0; i < dids.length && runningRef.current; i++) {
          const did = dids[i];
          flushProgress(pass, i + 1, dids.length, did);
          let resp = '';
          try {
            resp = await o.raw('22' + did, 2500);
          } catch {
            resp = '';
          }
          const r = parse22(did, resp);
          if (r.kind === 'positive') recordPositive(r);
          if (cfg.perDidDelayMs > 0) await delay(cfg.perDidDelayMs);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    } finally {
      runningRef.current = false;
      try {
        if (obdRef.current.isConnected()) {
          await obdRef.current.restoreDefaults();
          obdRef.current.resumePolling();
        }
      } catch {
        /* ignore */
      }
      if (stateRef.current !== 'error') setState('idle');
    }
  }, [flushProgress, recordPositive]);

  const start = useCallback(() => {
    if (runningRef.current) return;
    if (!obdRef.current.isConnected()) {
      setError('ยังไม่ได้เชื่อมต่อ OBD — เชื่อมต่อในหน้า OBD ก่อน');
      setState('error');
      return;
    }
    setError(null);
    runningRef.current = true;
    scanPromiseRef.current = runScan();
  }, [runScan]);

  const stop = useCallback(async () => {
    runningRef.current = false;
    try {
      await scanPromiseRef.current;
    } catch {
      /* ignore */
    }
    scanPromiseRef.current = null;
  }, []);

  const clear = useCallback(() => {
    liveRef.current.clear();
    lastLoggedRef.current.clear();
    rowsRef.current = [];
    persistRows();
    setLive([]);
    setRows([]);
    setProgress({ pass: 0, index: 0, total: 0, current: '' });
  }, [persistRows]);

  const saveCsv = useCallback(async () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await saveCsvFile(`mode22-${stamp}.csv`, rowsToCsv(rowsRef.current));
    if (res.ok) {
      setLastSave(
        res.method === 'native'
          ? `บันทึกไฟล์แล้ว: ${res.uri}`
          : `ดาวน์โหลดไฟล์แล้ว: ${res.uri}`
      );
    } else {
      setLastSave(`บันทึกไม่สำเร็จ: ${res.error}`);
    }
  }, []);

  // Stop the loop if the component using the hook unmounts.
  useEffect(() => {
    return () => {
      runningRef.current = false;
    };
  }, []);

  return {
    state,
    error,
    config,
    setConfig,
    live,
    rows,
    progress,
    start,
    stop,
    clear,
    saveCsv,
    lastSave,
  };
}
