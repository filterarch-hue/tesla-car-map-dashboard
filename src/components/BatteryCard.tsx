import { useEffect, useState } from 'react';
import { BatteryCharging, Loader2, Zap } from 'lucide-react';
import type { HealthMonitor } from '../hooks/useHealthMonitor';

interface BatteryCardProps {
  /** Shared background reader (see useHealthMonitor) — the card no longer
   *  polls on its own, so it never competes with the health screen. */
  monitor: HealthMonitor;
  /** Show only while true (connected, normal mode, no panel open). */
  enabled: boolean;
}

function socColor(soc: number | null): string {
  if (soc === null) return 'bg-zinc-600';
  if (soc >= 50) return 'bg-emerald-500';
  if (soc >= 20) return 'bg-amber-500';
  return 'bg-red-500';
}

function fmt(v: number | null, d = 0): string {
  return v === null ? '—' : v.toFixed(d);
}

/**
 * Compact, always-on HV-battery card for the main dashboard. Shows the Accord
 * Hybrid 202A block read in the background (see useHealthMonitor) and shows SOC,
 * pack voltage, and charge/discharge current without opening the Mode 22 panel.
 */
export default function BatteryCard({ monitor, enabled }: BatteryCardProps) {
  const { snapshot, busy, error } = monitor;
  const [, tick] = useState(0);

  // Re-render once a second so the "updated Ns ago" label stays current.
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  if (!enabled) return null;

  const soc = snapshot?.soc ?? null;
  const cur = snapshot?.currentA ?? null;
  const charging = cur !== null && cur > 0.5;
  const ageSec = snapshot?.hvAt ? Math.max(0, Math.round((Date.now() - snapshot.hvAt) / 1000)) : snapshot ? Math.max(0, Math.round((Date.now() - snapshot.at) / 1000)) : null;

  return (
    <div className="pointer-events-auto absolute bottom-4 left-4 z-20 w-60 rounded-2xl border border-zinc-800 bg-zinc-900/85 p-3 shadow-panel backdrop-blur-md">
      <div className="mb-2 flex items-center gap-2">
        <BatteryCharging className="h-4 w-4 text-accent-soft" />
        <span className="text-sm font-semibold text-zinc-100">แบตไฮบริด</span>
        <div className="ml-auto flex items-center gap-1 text-[10px] text-zinc-500">
          {busy && <Loader2 className="h-3 w-3 animate-spin text-accent-soft" />}
          {ageSec !== null && !busy && <span>{ageSec}s</span>}
        </div>
      </div>

      {!snapshot ? (
        <div className="flex items-center gap-2 py-3 text-xs text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" /> กำลังอ่านค่าแบต…
        </div>
      ) : (
        <>
          {/* SOC + bar */}
          <div className="mb-1 flex items-baseline gap-1">
            <span className="font-mono text-3xl font-bold tabular-nums text-zinc-100">
              {fmt(soc, 0)}
            </span>
            <span className="text-sm text-zinc-500">% SOC</span>
          </div>
          <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full rounded-full transition-all ${socColor(soc)}`}
              style={{ width: `${Math.min(100, Math.max(0, soc ?? 0))}%` }}
            />
          </div>

          {/* Pack voltage + current */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
              <div className="text-[10px] text-zinc-500">แรงดันแพ็ก</div>
              <div className="font-mono text-base font-semibold tabular-nums text-zinc-100">
                {fmt(snapshot.packV, 1)}
                <span className="ml-0.5 text-[10px] font-normal text-zinc-500">V</span>
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Zap className="h-2.5 w-2.5" />
                {charging ? 'กำลังชาร์จ' : 'กำลังจ่าย'}
              </div>
              <div
                className={`font-mono text-base font-semibold tabular-nums ${
                  cur === null ? 'text-zinc-400' : charging ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {cur === null ? '—' : `${cur > 0 ? '+' : ''}${cur.toFixed(1)}`}
                <span className="ml-0.5 text-[10px] font-normal text-zinc-500">A</span>
              </div>
            </div>
          </div>

          {error && (
            <div className="mt-2 truncate text-[10px] text-amber-500/80" title={error}>
              อ่านล่าสุดไม่สำเร็จ · กำลังลองใหม่
            </div>
          )}
        </>
      )}
    </div>
  );
}
