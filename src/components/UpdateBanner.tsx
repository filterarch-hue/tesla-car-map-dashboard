import { useEffect } from 'react';
import {
  X,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  RotateCw,
} from 'lucide-react';
import type { OtaApi } from '../hooks/useOta';
import { formatBytes } from '../lib/ota';

interface UpdateBannerProps {
  ota: OtaApi;
}

/**
 * Top-center update banner. Shows automatically when a newer GitHub release is
 * found, and — when the user taps "ตรวจอัปเดต" — also surfaces the checking /
 * up-to-date result so the manual check has visible feedback.
 */
export default function UpdateBanner({ ota }: UpdateBannerProps) {
  const { phase, current, update, progress, error, announce, install, dismiss, recheck, restart } =
    ota;

  // Auto-hide the "up to date" confirmation after a few seconds.
  useEffect(() => {
    if (announce && phase === 'uptodate') {
      const id = setTimeout(() => dismiss(), 3000);
      return () => clearTimeout(id);
    }
  }, [announce, phase, dismiss]);

  const show =
    phase === 'available' ||
    phase === 'downloading' ||
    phase === 'installing' ||
    phase === 'needsPermission' ||
    phase === 'error' ||
    (announce && (phase === 'checking' || phase === 'uptodate'));
  if (!show) return null;

  const busy = phase === 'downloading' || phase === 'installing' || phase === 'checking';

  const icon =
    phase === 'error' ? (
      <ShieldAlert className="h-5 w-5" />
    ) : phase === 'uptodate' ? (
      <CheckCircle2 className="h-5 w-5" />
    ) : busy ? (
      <Loader2 className="h-5 w-5 animate-spin" />
    ) : (
      <Download className="h-5 w-5" />
    );

  return (
    <div className="pointer-events-auto absolute left-1/2 top-4 z-[60] w-[min(92vw,480px)] -translate-x-1/2 rounded-2xl border border-accent/40 bg-zinc-900/95 p-3 shadow-panel backdrop-blur-md">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-soft">
          {icon}
        </div>

        <div className="min-w-0 flex-1">
          {phase === 'checking' ? (
            <div className="text-sm font-semibold text-zinc-100">กำลังตรวจสอบอัปเดต…</div>
          ) : phase === 'uptodate' ? (
            <>
              <div className="text-sm font-semibold text-zinc-100">
                เป็นเวอร์ชันล่าสุดแล้ว
              </div>
              <div className="text-xs text-zinc-400">v{current}</div>
            </>
          ) : phase === 'error' ? (
            <>
              <div className="text-sm font-semibold text-zinc-100">
                ตรวจ/ติดตั้งอัปเดตไม่สำเร็จ
              </div>
              <div className="truncate text-xs text-zinc-400">{error}</div>
            </>
          ) : phase === 'needsPermission' ? (
            <>
              <div className="text-sm font-semibold text-zinc-100">
                ต้องอนุญาต "ติดตั้งแอปที่ไม่รู้จัก"
              </div>
              <div className="text-xs text-zinc-400">
                เปิดสิทธิ์ให้ NaviDash ในหน้าตั้งค่าที่เด้งขึ้น แล้วกดติดตั้งอีกครั้ง
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-zinc-100">
                มีอัปเดตใหม่ · {update?.name}
              </div>
              <div className="truncate text-xs text-zinc-400">
                v{current} → v{update?.version}
                {update?.size ? ` · ${formatBytes(update.size)}` : ''}
              </div>
            </>
          )}

          {(phase === 'downloading' || phase === 'installing') && (
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-accent-soft transition-[width] duration-200"
                  style={{ width: `${phase === 'installing' ? 100 : progress}%` }}
                />
              </div>
              <span className="w-24 text-right text-[11px] tabular-nums text-zinc-400">
                {phase === 'installing' ? 'กำลังติดตั้ง…' : `${progress}%`}
              </span>
            </div>
          )}

          {phase === 'installing' && (
            <>
              <div className="mt-1.5 text-xs text-zinc-400">
                กดติดตั้งในหน้าที่เด้งขึ้น · แอปจะเปิดใหม่เองเมื่อติดตั้งเสร็จ
              </div>
              <div className="mt-2 flex flex-col gap-1">
                <button
                  onClick={restart}
                  className="flex min-h-touch items-center justify-center gap-2 rounded-xl border border-accent/50 bg-accent/20 px-3 text-sm font-semibold text-accent-soft active:bg-accent/30"
                >
                  <RotateCw className="h-4 w-4" />
                  ติดตั้งเสร็จแล้ว — แตะรีสตาร์ท
                </button>
                <div className="text-center text-[11px] text-zinc-500">
                  ถ้าแอปไม่เปิดใหม่เอง กดปุ่มนี้ (ไม่ต้อง force-stop)
                </div>
              </div>
            </>
          )}

          {(phase === 'available' || phase === 'needsPermission' || phase === 'error') && (
            <div className="mt-2 flex gap-2">
              {phase === 'error' ? (
                <button
                  onClick={recheck}
                  className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-sm font-medium text-zinc-100 active:bg-zinc-800"
                >
                  <RefreshCw className="h-4 w-4" />
                  ลองใหม่
                </button>
              ) : (
                <button
                  onClick={install}
                  className="flex min-h-touch items-center gap-2 rounded-xl border border-accent/50 bg-accent/20 px-3 text-sm font-semibold text-accent-soft active:bg-accent/30"
                >
                  <Download className="h-4 w-4" />
                  {phase === 'needsPermission' ? 'ติดตั้งอีกครั้ง' : 'ดาวน์โหลด & ติดตั้ง'}
                </button>
              )}
            </div>
          )}
        </div>

        {!busy && (
          <button
            onClick={dismiss}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-400 active:bg-zinc-800"
            aria-label="ปิด"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
}
