import { Layers, Navigation2, LocateFixed, Car } from 'lucide-react';
import type { MapDimension, MapOrientation } from '../types';

interface NavMapControlsProps {
  dimension: MapDimension;
  orientation: MapOrientation;
  trafficOn: boolean;
  car3d: boolean;
  following: boolean;
  onToggleDimension: () => void;
  onToggleOrientation: () => void;
  onToggleTraffic: () => void;
  onToggleCar3d: () => void;
  onRecenter: () => void;
}

/** Bottom map controls for navigation mode, laid out like the reference. */
export default function NavMapControls({
  dimension,
  orientation,
  trafficOn,
  car3d,
  following,
  onToggleDimension,
  onToggleOrientation,
  onToggleTraffic,
  onToggleCar3d,
  onRecenter,
}: NavMapControlsProps) {
  return (
    <>
      {/* Recenter appears only after the user pans away (pinch to zoom). */}
      {!following && (
        <button
          onClick={onRecenter}
          className="pointer-events-auto absolute right-[332px] top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-xl border border-accent/50 bg-accent/20 text-accent-soft shadow-panel backdrop-blur-md active:bg-accent/30"
          aria-label="กลับมาที่รถ"
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      )}

      {/* Bottom-left: 2D/3D + layers (offset right to clear the speedometer) */}
      <div className="pointer-events-auto absolute bottom-3 left-44 flex items-center gap-2">
        <button
          onClick={onToggleDimension}
          className="flex h-12 min-w-[64px] items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900/85 px-3 text-sm font-semibold text-zinc-100 shadow-panel backdrop-blur-md active:bg-zinc-800"
        >
          {dimension === '3D' ? '2D/3D' : '2D/3D'}
        </button>
        <button
          onClick={onToggleTraffic}
          className={`flex h-12 w-12 items-center justify-center rounded-xl border shadow-panel backdrop-blur-md active:bg-zinc-800 ${
            trafficOn
              ? 'border-accent/50 bg-accent/15 text-accent-soft'
              : 'border-zinc-700 bg-zinc-900/85 text-zinc-200'
          }`}
          aria-label="สลับชั้นการจราจร"
        >
          <Layers className="h-5 w-5" />
        </button>
        <button
          onClick={onToggleCar3d}
          className={`flex h-12 w-12 items-center justify-center rounded-xl border shadow-panel backdrop-blur-md active:bg-zinc-800 ${
            car3d
              ? 'border-accent/50 bg-accent/15 text-accent-soft'
              : 'border-zinc-700 bg-zinc-900/85 text-zinc-200'
          }`}
          aria-label="สลับรถ 3 มิติ"
        >
          <Car className="h-5 w-5" />
        </button>
      </div>

      {/* Bottom, left of the sidebar column: North Up / Heading Up */}
      <button
        onClick={onToggleOrientation}
        className="pointer-events-auto absolute bottom-3 right-[332px] flex h-14 w-16 flex-col items-center justify-center gap-0.5 rounded-xl border border-zinc-700 bg-zinc-900/85 text-zinc-100 shadow-panel backdrop-blur-md active:bg-zinc-800"
      >
        <Navigation2
          className={`h-5 w-5 ${
            orientation === 'heading' ? 'text-accent-soft' : 'text-zinc-200'
          }`}
          fill="currentColor"
        />
        <span className="text-[10px] font-medium leading-none">
          {orientation === 'heading' ? 'Heading Up' : 'North Up'}
        </span>
      </button>
    </>
  );
}
