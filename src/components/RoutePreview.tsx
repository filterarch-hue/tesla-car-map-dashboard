import { Navigation, X, Clock, Route as RouteIcon } from 'lucide-react';
import type { RouteOption } from '../lib/maps';

interface RoutePreviewProps {
  options: RouteOption[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onStart: () => void;
  onCancel: () => void;
}

/**
 * Bottom sheet that previews the route(s) before navigating (Google-Maps
 * style): pick which alternative, then start.
 */
export default function RoutePreview({
  options,
  selectedIndex,
  onSelect,
  onStart,
  onCancel,
}: RoutePreviewProps) {
  return (
    <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 rounded-t-3xl border-t border-zinc-800 bg-zinc-950/90 p-4 pb-5 shadow-panel backdrop-blur-md">
      <div className="flex items-center justify-between">
        <span className="text-lg font-semibold text-zinc-100">เลือกเส้นทาง</span>
        <button
          onClick={onCancel}
          className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-zinc-800"
          aria-label="ยกเลิก"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {options.map((o) => {
          const active = o.index === selectedIndex;
          return (
            <button
              key={o.index}
              onClick={() => onSelect(o.index)}
              className={`flex min-h-touch items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${
                active
                  ? 'border-accent/50 bg-accent/15'
                  : 'border-zinc-800 bg-zinc-900/70 active:bg-zinc-800'
              }`}
            >
              <RouteIcon
                className={`h-5 w-5 shrink-0 ${
                  active ? 'text-accent-soft' : 'text-zinc-400'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold text-zinc-100">
                    {o.durationText}
                  </span>
                  <span className="text-sm text-zinc-400">{o.distanceText}</span>
                </div>
                {o.summary && (
                  <div className="truncate text-xs text-zinc-500">
                    ผ่าน {o.summary}
                  </div>
                )}
              </div>
              {active && (
                <Clock className="h-4 w-4 shrink-0 text-accent-soft" />
              )}
            </button>
          );
        })}
      </div>

      <button
        onClick={onStart}
        className="flex min-h-touch items-center justify-center gap-2 rounded-2xl bg-accent py-4 text-lg font-semibold text-white active:bg-accent-soft"
      >
        <Navigation className="h-6 w-6" fill="currentColor" />
        เริ่มนำทาง
      </button>
    </div>
  );
}
