import { Box, Square, Navigation, Compass } from 'lucide-react';
import type { MapDimension, MapOrientation } from '../types';

interface MapViewControlsProps {
  dimension: MapDimension;
  orientation: MapOrientation;
  onToggleDimension: () => void;
  onToggleOrientation: () => void;
  /** Nudged right when the speedometer occupies the bottom-left corner. */
  offsetForSpeedometer?: boolean;
}

export default function MapViewControls({
  dimension,
  orientation,
  onToggleDimension,
  onToggleOrientation,
  offsetForSpeedometer = false,
}: MapViewControlsProps) {
  return (
    <div
      className={`pointer-events-auto absolute bottom-4 flex gap-2 ${
        offsetForSpeedometer ? 'left-44' : 'left-4'
      }`}
    >
      <button
        onClick={onToggleDimension}
        className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl border border-zinc-800 bg-zinc-900/80 text-zinc-200 shadow-panel backdrop-blur-md transition-colors active:bg-zinc-800"
        aria-label="สลับมุมมอง 2 มิติ / 3 มิติ"
      >
        {dimension === '3D' ? (
          <Box className="h-5 w-5 text-accent-soft" />
        ) : (
          <Square className="h-5 w-5" />
        )}
        <span className="text-[10px] font-semibold">{dimension}</span>
      </button>

      <button
        onClick={onToggleOrientation}
        className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl border border-zinc-800 bg-zinc-900/80 text-zinc-200 shadow-panel backdrop-blur-md transition-colors active:bg-zinc-800"
        aria-label="สลับหันทิศเหนือ / หันตามทิศทาง"
      >
        {orientation === 'heading' ? (
          <Navigation className="h-5 w-5 text-accent-soft" />
        ) : (
          <Compass className="h-5 w-5" />
        )}
        <span className="text-[10px] font-semibold">
          {orientation === 'heading' ? 'HEAD' : 'N'}
        </span>
      </button>
    </div>
  );
}
