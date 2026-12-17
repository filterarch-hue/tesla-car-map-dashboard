import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ObdManager,
  type ObdDevice,
  type ObdReading,
  type ObdStatus,
} from '../lib/obd';
import { loadObdDevice, saveObdDevice } from '../lib/storage';

/** Wait before the first auto-connect, then between retries (ms). */
const AUTO_FIRST_MS = 800;
const AUTO_RETRY_MS = 10000;

const EMPTY: ObdReading = {
  speedKmh: null,
  rpm: null,
  coolantC: null,
  voltage: null,
};

function stamp() {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export interface ObdApi {
  status: ObdStatus;
  reading: ObdReading;
  devices: ObdDevice[];
  log: string[];
  scan: () => void;
  connect: (d: ObdDevice) => void;
  disconnect: () => void;
  clearLog: () => void;
  /** True once the ELM327 handshake has completed (ready for raw commands). */
  isConnected: () => boolean;
  /** Pause the Mode 01 gauge poll so a routine can own the channel. */
  pausePolling: () => void;
  /** Resume the Mode 01 gauge poll. */
  resumePolling: () => void;
  /** Send one raw ELM327 command (pause polling first). */
  raw: (cmd: string, timeout?: number) => Promise<string>;
  /** Passively sniff the CAN bus (ATMA) for `durationMs` on the given protocol
   *  ('6' = 11-bit 500k, '7' = 29-bit 500k); returns raw text. */
  monitor: (durationMs?: number, protocol?: '6' | '7') => Promise<string>;
  /** Reset ELM327 back to Mode 01 defaults. */
  restoreDefaults: () => Promise<void>;
  /** The remembered dongle that auto-connect targets (null = never paired). */
  savedDevice: ObdDevice | null;
  /** Forget the remembered dongle (stops auto-connect until the next manual connect). */
  forgetDevice: () => void;
}

/**
 * React wrapper around ObdManager.
 *
 * Auto-connect: once a dongle has connected successfully it is remembered, and
 * every later launch reconnects to it directly (no scan). While `autoConnect`
 * is true and the link is idle/errored, it retries every 10 s, which also
 * covers the dongle dropping out mid-drive. A manual disconnect pauses this
 * until the user connects again.
 */
export function useObd(autoConnect = true): ObdApi {
  const [status, setStatus] = useState<ObdStatus>({ state: 'idle' });
  const [reading, setReading] = useState<ObdReading>(EMPTY);
  const [devices, setDevices] = useState<ObdDevice[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const mgrRef = useRef<ObdManager | null>(null);
  const [savedDevice, setSavedDevice] = useState<ObdDevice | null>(() => loadObdDevice());
  /** False after a manual disconnect, true again after a manual connect. */
  const autoAllowedRef = useRef(true);
  const firstTryRef = useRef(true);

  useEffect(() => {
    const mgr = new ObdManager({
      onStatus: setStatus,
      onReading: setReading,
      onDevices: setDevices,
      onLog: (line) => setLog((l) => [...l.slice(-250), `${stamp()}  ${line}`]),
    });
    mgrRef.current = mgr;
    return () => {
      mgr.disconnect();
    };
  }, []);

  // Remember the dongle once the handshake completes.
  useEffect(() => {
    if (status.state !== 'ready' || !status.deviceId) return;
    const d = { deviceId: status.deviceId, name: status.deviceName || 'OBD' };
    setSavedDevice((prev) => {
      if (prev && prev.deviceId === d.deviceId && prev.name === d.name) return prev;
      saveObdDevice(d);
      return d;
    });
  }, [status.state, status.deviceId, status.deviceName]);

  // Auto-connect / reconnect to the remembered dongle.
  useEffect(() => {
    if (!autoConnect || !savedDevice || !autoAllowedRef.current) return;
    if (status.state !== 'idle' && status.state !== 'error') return;
    const wait = firstTryRef.current ? AUTO_FIRST_MS : AUTO_RETRY_MS;
    const t = setTimeout(() => {
      firstTryRef.current = false;
      const mgr = mgrRef.current;
      if (!mgr || mgr.isConnected() || !autoAllowedRef.current) return;
      setLog((l) => [...l.slice(-250), `${stamp()}  เชื่อมต่ออัตโนมัติ → ${savedDevice.name}`]);
      void mgr.connect(savedDevice);
    }, wait);
    return () => clearTimeout(t);
    // status object identity changes on every transition, so a failed attempt
    // (connecting -> error) re-arms the timer.
  }, [autoConnect, savedDevice, status]);

  const scan = useCallback(() => void mgrRef.current?.scan(), []);
  const connect = useCallback((d: ObdDevice) => {
    autoAllowedRef.current = true;
    void mgrRef.current?.connect(d);
  }, []);
  const disconnect = useCallback(() => {
    autoAllowedRef.current = false;
    void mgrRef.current?.disconnect();
  }, []);
  const forgetDevice = useCallback(() => {
    saveObdDevice(null);
    setSavedDevice(null);
  }, []);
  const clearLog = useCallback(() => setLog([]), []);
  const isConnected = useCallback(() => mgrRef.current?.isConnected() ?? false, []);
  const pausePolling = useCallback(() => mgrRef.current?.pausePolling(), []);
  const resumePolling = useCallback(() => mgrRef.current?.resumePolling(), []);
  const raw = useCallback(
    (cmd: string, timeout?: number) =>
      mgrRef.current?.raw(cmd, timeout) ?? Promise.resolve(''),
    []
  );
  const monitor = useCallback(
    (durationMs?: number, protocol?: '6' | '7') =>
      mgrRef.current?.monitorAll(durationMs, protocol) ?? Promise.resolve(''),
    []
  );
  const restoreDefaults = useCallback(
    () => mgrRef.current?.restoreDefaults() ?? Promise.resolve(),
    []
  );

  return {
    status,
    reading,
    devices,
    log,
    scan,
    connect,
    disconnect,
    clearLog,
    isConnected,
    pausePolling,
    resumePolling,
    raw,
    monitor,
    restoreDefaults,
    savedDevice,
    forgetDevice,
  };
}
