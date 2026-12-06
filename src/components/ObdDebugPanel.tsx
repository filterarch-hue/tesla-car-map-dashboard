import { useEffect, useRef } from 'react';
import {
  X,
  Bluetooth,
  Search,
  Plug,
  Unplug,
  Trash2,
  Loader2,
  ScanLine,
} from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import type { ObdState } from '../lib/obd';

interface ObdDebugPanelProps {
  obd: ObdApi;
  onClose: () => void;
  onOpenMode22: () => void;
}

const STATE_LABEL: Record<ObdState, string> = {
  idle: 'พร้อม',
  scanning: 'กำลังสแกน…',
  connecting: 'กำลังเชื่อมต่อ…',
  init: 'ตั้งค่า ELM327…',
  ready: 'เชื่อมต่อแล้ว',
  error: 'ผิดพลาด',
};

const STATE_COLOR: Record<ObdState, string> = {
  idle: 'text-zinc-300',
  scanning: 'text-accent-soft',
  connecting: 'text-accent-soft',
  init: 'text-accent-soft',
  ready: 'text-emerald-400',
  error: 'text-red-400',
};

function Stat({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="text-xl font-bold tabular-nums text-zinc-100">
        {value ?? '—'}
        <span className="ml-1 text-xs font-normal text-zinc-500">{unit}</span>
      </div>
    </div>
  );
}

/** Full-screen OBD diagnostics: scan, connect, live readings and raw log —
 *  designed to debug the dongle on the head-unit screen without a laptop. */
export default function ObdDebugPanel({ obd, onClose, onOpenMode22 }: ObdDebugPanelProps) {
  const { status, reading, devices, log, scan, connect, disconnect, clearLog } = obd;
  const busy = status.state === 'scanning' || status.state === 'connecting';
  const connected = status.state === 'ready' || status.state === 'init';
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [log]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex flex-col gap-3 bg-black/95 p-4 backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bluetooth className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">OBD-II Debug</span>
          <span className={`text-sm ${STATE_COLOR[status.state]}`}>
            · {STATE_LABEL[status.state]}
            {status.error ? `: ${status.error}` : ''}
          </span>
        </div>
        <button
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-zinc-800"
          aria-label="ปิด"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={scan}
          disabled={busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-100 active:bg-zinc-800 disabled:opacity-50"
        >
          {status.state === 'scanning' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
          สแกน
        </button>
        {connected ? (
          <button
            onClick={disconnect}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-4 text-sm font-medium text-red-300 active:bg-red-500/25"
          >
            <Unplug className="h-4 w-4" />
            ตัดการเชื่อมต่อ
          </button>
        ) : null}
        <button
          onClick={clearLog}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-300 active:bg-zinc-800"
        >
          <Trash2 className="h-4 w-4" />
          ล้าง log
        </button>
        <button
          onClick={onOpenMode22}
          disabled={!connected}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-accent/40 bg-accent/15 px-4 text-sm font-medium text-accent-soft active:bg-accent/25 disabled:opacity-40"
          title={connected ? '' : 'เชื่อมต่อ OBD ก่อน'}
        >
          <ScanLine className="h-4 w-4" />
          Mode 22
        </button>
      </div>

      {/* Live readings */}
      <div className="grid grid-cols-4 gap-2">
        <Stat label="ความเร็ว" value={reading.speedKmh} unit="km/h" />
        <Stat label="รอบเครื่อง" value={reading.rpm} unit="rpm" />
        <Stat label="น้ำหล่อเย็น" value={reading.coolantC} unit="°C" />
        <Stat label="แบต" value={reading.voltage} unit="V" />
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
        {/* Device list */}
        <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
          <div className="border-b border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-400">
            อุปกรณ์ที่พบ ({devices.length})
          </div>
          <div className="no-scrollbar flex-1 overflow-y-auto">
            {devices.length === 0 && (
              <div className="px-3 py-4 text-center text-sm text-zinc-600">
                กด "สแกน" (เสียบ dongle + บิดกุญแจ ON)
              </div>
            )}
            {devices.map((d) => (
              <button
                key={d.deviceId}
                onClick={() => connect(d)}
                disabled={busy || connected}
                className="flex w-full items-center gap-2 border-b border-zinc-800/60 px-3 py-2.5 text-left active:bg-zinc-800 disabled:opacity-50"
              >
                <Plug className="h-4 w-4 shrink-0 text-accent-soft" />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-zinc-100">{d.name}</span>
                  <span className="block truncate text-[10px] text-zinc-600">
                    {d.deviceId}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Raw log */}
        <div className="flex min-h-0 flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
          <div className="border-b border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-400">
            Log
          </div>
          <div className="no-scrollbar flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-400">
            {log.map((line, i) => (
              <div key={i} className="whitespace-pre-wrap">
                {line}
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>
      </div>

      {/* Discovered characteristics */}
      {status.serviceUuid && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 font-mono text-[11px] text-zinc-500">
          svc {status.serviceUuid} · write {status.writeUuid} · notify{' '}
          {status.notifyUuid}
        </div>
      )}
    </div>
  );
}
