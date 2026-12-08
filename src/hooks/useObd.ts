import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ObdManager,
  type ObdDevice,
  type ObdReading,
  type ObdStatus,
} from '../lib/obd';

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
}

/** React wrapper around ObdManager. */
export function useObd(): ObdApi {
  const [status, setStatus] = useState<ObdStatus>({ state: 'idle' });
  const [reading, setReading] = useState<ObdReading>(EMPTY);
  const [devices, setDevices] = useState<ObdDevice[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const mgrRef = useRef<ObdManager | null>(null);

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

  const scan = useCallback(() => void mgrRef.current?.scan(), []);
  const connect = useCallback((d: ObdDevice) => void mgrRef.current?.connect(d), []);
  const disconnect = useCallback(() => void mgrRef.current?.disconnect(), []);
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
  };
}
