import { useState } from 'react';
import { Settings, Bluetooth, Box, Square, RefreshCw, Map, MapPinned, HeartPulse, House, ClipboardList } from 'lucide-react';
import type { MapDimension } from '../types';
import type { HomeScreen } from '../lib/storage';

interface SettingsMenuProps {
  dimension: MapDimension;
  mapOn: boolean;
  obdReady: boolean;
  home: HomeScreen;
  onToggleHome: () => void;
  onToggleMap: () => void;
  onToggleDimension: () => void;
  onOpenObd: () => void;
  onOpenHealth: () => void;
  onOpenReport: () => void;
  reportUnseen: boolean;
  onCheckUpdate: () => void;
  updateAvailable: boolean;
  appVersion: string;
}

/** Gear button (top-left) that reveals rarely-used controls (OBD, 2D/3D) so
 *  they don't clutter the map. */
export default function SettingsMenu({
  dimension,
  mapOn,
  obdReady,
  home,
  onToggleHome,
  onToggleMap,
  onToggleDimension,
  onOpenObd,
  onOpenHealth,
  onOpenReport,
  reportUnseen,
  onCheckUpdate,
  updateAvailable,
  appVersion,
}: SettingsMenuProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="pointer-events-auto absolute left-4 top-4 z-30 flex max-h-[calc(100%-2rem)] flex-col items-start gap-2">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex h-12 w-12 items-center justify-center rounded-2xl border shadow-panel backdrop-blur-md active:bg-zinc-800 ${
          open
            ? 'border-accent/50 bg-accent/15 text-accent-soft'
            : 'border-zinc-800 bg-zinc-900/80 text-zinc-200'
        }`}
        aria-label="เมนู"
      >
        <Settings className="h-5 w-5" />
      </button>

      {open && (
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain rounded-2xl border border-zinc-800 bg-zinc-900/95 p-2 shadow-panel backdrop-blur-md">
          <button
            onClick={() => {
              setOpen(false);
              onOpenHealth();
            }}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 active:bg-zinc-800"
          >
            <HeartPulse className="h-5 w-5 text-emerald-400" />
            <span className="text-sm font-medium text-zinc-100">สุขภาพรถ</span>
          </button>

          <button
            onClick={() => {
              setOpen(false);
              onOpenReport();
            }}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 active:bg-zinc-800"
          >
            <ClipboardList className={`h-5 w-5 ${reportUnseen ? 'text-amber-400' : 'text-zinc-300'}`} />
            <span className="text-sm font-medium text-zinc-100">สรุปสุขภาพรถ</span>
          </button>

          <button
            onClick={onToggleHome}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 text-zinc-100 active:bg-zinc-800"
          >
            <House className="h-5 w-5 text-zinc-300" />
            <span className="text-sm font-medium">
              หน้าแรก: {home === 'health' ? 'สุขภาพรถ' : 'แผนที่'}
            </span>
          </button>

          <button
            onClick={onToggleMap}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 text-zinc-100 active:bg-zinc-800"
          >
            {mapOn ? (
              <MapPinned className="h-5 w-5 text-accent-soft" />
            ) : (
              <Map className="h-5 w-5 text-zinc-400" />
            )}
            <span className="text-sm font-medium">แผนที่ {mapOn ? 'เปิด' : 'ปิด'}</span>
          </button>

          {mapOn && (
            <button
              onClick={() => {
                onToggleDimension();
              }}
              className="flex min-h-touch items-center gap-3 rounded-xl px-3 text-zinc-100 active:bg-zinc-800"
            >
              {dimension === '3D' ? (
                <Box className="h-5 w-5 text-accent-soft" />
              ) : (
                <Square className="h-5 w-5" />
              )}
              <span className="text-sm font-medium">มุมมอง {dimension}</span>
            </button>
          )}
          <button
            onClick={() => {
              setOpen(false);
              onOpenObd();
            }}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 active:bg-zinc-800"
          >
            <Bluetooth
              className={`h-5 w-5 ${obdReady ? 'text-emerald-400' : 'text-zinc-300'}`}
            />
            <span className="text-sm font-medium text-zinc-100">
              OBD {obdReady ? '(เชื่อมต่อ)' : ''}
            </span>
          </button>
          <button
            onClick={() => {
              setOpen(false);
              onCheckUpdate();
            }}
            className="flex min-h-touch items-center gap-3 rounded-xl px-3 active:bg-zinc-800"
          >
            <span className="relative">
              <RefreshCw
                className={`h-5 w-5 ${updateAvailable ? 'text-accent-soft' : 'text-zinc-300'}`}
              />
              {updateAvailable && (
                <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-zinc-900 bg-accent-soft" />
              )}
            </span>
            <span className="text-sm font-medium text-zinc-100">
              {updateAvailable ? 'มีอัปเดตใหม่' : 'ตรวจอัปเดต'}
            </span>
          </button>

          {/* Version marker */}
          <div className="px-3 pt-1 text-[11px] text-zinc-500">v{appVersion}</div>
        </div>
      )}
    </div>
  );
}
