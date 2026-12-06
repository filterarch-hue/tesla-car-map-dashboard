import { X, Download, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import type { OtaApi } from '../hooks/useOta';
import { formatBytes } from '../lib/ota';

interface UpdateBannerProps {
  ota: OtaApi;
}

/**
 * Top-center update banner. Appears when a newer GitHub release is found and
 * offers an in-app "download & install" button with native progress.
 */
export default function UpdateBanner({ ota }: UpdateBannerProps) {
  const { phase, update, progress, error, install, dismiss, recheck } = ota;

  const show =
    phase === 'available' ||
    phase === 'downloading' ||
    phase === 'installing' ||
    phase === 'needsPermission' ||
    phase === 'error';
  if (!show || (!update && phase !== 'error')) return null;

  const busy = phase === 'downloading' || phase === 'installing';

  return (
    <div className="pointer-events-auto absolute left-1/2 top-4 z-40 w-[min(92vw,480px)] -translate-x-1/2 rounded-2xl border border-accent/40 bg-zinc-900/95 p-3 shadow-panel backdrop-blur-md">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-soft">
          {phase === 'error' ? (
            <ShieldAlert className="h-5 w-5" />
          ) : busy ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <Download className="h-5 w-5" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          {phase === 'error' ? (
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
                เวอร์ชัน {update?.version}
                {update?.size ? ` · ${formatBytes(update.size)}` : ''}
              </div>
            </>
          )}

          {busy && (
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

          {!busy && (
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
