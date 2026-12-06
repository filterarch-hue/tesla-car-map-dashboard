import { maneuverIcon } from '../lib/maneuverIcons';
import type { NavigationStep, RouteSummary } from '../types';

interface NavigationCardProps {
  step: NavigationStep;
  route: RouteSummary;
}

/**
 * Light "Google-style" turn card (top-left): white panel, big black maneuver
 * arrow, road name, distance-to-turn and arrival time.
 */
export default function NavigationCard({ step, route }: NavigationCardProps) {
  const Icon = maneuverIcon(step.maneuver);

  return (
    <div className="pointer-events-auto absolute left-4 top-16 w-[380px] max-w-[42vw]">
      <div className="overflow-hidden rounded-2xl bg-white text-zinc-900 shadow-panel">
        {/* Primary maneuver */}
        <div className="flex items-center gap-4 px-5 py-4">
          <Icon className="h-14 w-14 shrink-0 text-zinc-900" strokeWidth={2.75} />
          <div className="min-w-0 text-2xl font-bold leading-tight">
            {step.instruction}
          </div>
        </div>

        {/* Distance + ETA */}
        <div className="flex items-center justify-between border-t border-zinc-200 px-5 py-3 text-lg">
          <span className="font-semibold text-zinc-800">
            อีก {step.distanceLabel}
          </span>
          <span className="text-zinc-500">ถึงเวลา: {route.etaLabel}</span>
        </div>
      </div>
    </div>
  );
}
