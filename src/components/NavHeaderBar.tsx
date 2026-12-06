import {
  ChevronLeft,
  Bluetooth,
  Signal,
  Wifi,
  BatteryMedium,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VehicleStatus } from '../types';

interface NavHeaderBarProps {
  status: VehicleStatus;
  onBack: () => void;
  /** Route completion 0..1 for the progress bar. */
  progress: number;
  voiceOn: boolean;
  onToggleVoice: () => void;
  /** Drive-simulator toggle (dev tool for testing without real GPS). */
  simulating: boolean;
  onToggleSimulate: () => void;
}

/** Slim top app-bar shown in navigation mode: back + title + status cluster. */
export default function NavHeaderBar({
  status,
  onBack,
  progress,
  voiceOn,
  onToggleVoice,
  simulating,
  onToggleSimulate,
}: NavHeaderBarProps) {
  return (
    <header className="pointer-events-auto absolute inset-x-0 top-0 z-10 flex h-12 items-center justify-between bg-zinc-950/85 px-4 backdrop-blur-md">
      {/* Route progress bar along the bottom edge of the header */}
      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-zinc-800">
        <div
          className="h-full bg-accent transition-[width] duration-700"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </div>

      <button
        onClick={onBack}
        className="flex items-center gap-2 text-zinc-100 active:opacity-70"
      >
        <ChevronLeft className="h-6 w-6" />
        <span className="text-base font-medium">Navigation View</span>
      </button>

      <div className="flex items-center gap-3 text-zinc-200">
        <button
          onClick={onToggleVoice}
          className={`flex h-8 w-8 items-center justify-center rounded-full active:opacity-70 ${
            voiceOn ? 'text-accent-soft' : 'text-zinc-500'
          }`}
          aria-label={voiceOn ? 'ปิดเสียงนำทาง' : 'เปิดเสียงนำทาง'}
        >
          {voiceOn ? (
            <Volume2 className="h-5 w-5" />
          ) : (
            <VolumeX className="h-5 w-5" />
          )}
        </button>
        {import.meta.env.DEV && (
          <button
            onClick={onToggleSimulate}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium active:opacity-70 ${
              simulating
                ? 'border-red-500/50 bg-red-500/15 text-red-300'
                : 'border-accent/50 bg-accent/15 text-accent-soft'
            }`}
          >
            {simulating ? (
              <Square className="h-3.5 w-3.5" fill="currentColor" />
            ) : (
              <Play className="h-3.5 w-3.5" fill="currentColor" />
            )}
            {simulating ? 'หยุดจำลอง' : 'จำลองการขับ'}
          </button>
        )}
        <span className="text-base font-semibold tabular-nums">
          {status.timeLabel}
        </span>
        <Bluetooth className="h-4 w-4" />
        <Signal className="h-4 w-4" />
        <Wifi className="h-4 w-4" />
        <span className="flex items-center gap-1">
          <BatteryMedium className="h-5 w-5" />
          <span className="text-xs tabular-nums">{status.batteryPct}%</span>
        </span>
      </div>
    </header>
  );
}
