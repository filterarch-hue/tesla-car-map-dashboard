import { Search, Mic, XCircle } from 'lucide-react';
import { maneuverIcon } from '../lib/maneuverIcons';
import type { NavigationStep } from '../types';

interface NavSidebarProps {
  /** Upcoming steps (current first), already sliced by the caller. */
  steps: NavigationStep[];
  onOpenSearch: () => void;
  onCancelRoute: () => void;
}

/**
 * Navigation-mode right column (sits left of the vehicle rail):
 * search bar, list of upcoming maneuvers, and a cancel-route button.
 */
export default function NavSidebar({
  steps,
  onOpenSearch,
  onCancelRoute,
}: NavSidebarProps) {
  return (
    <aside className="pointer-events-auto absolute right-4 top-14 bottom-3 flex w-[300px] flex-col gap-3">
      {/* Search */}
      <button
        onClick={onOpenSearch}
        className="flex min-h-touch items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/85 px-4 py-3 text-left shadow-panel backdrop-blur-md active:bg-zinc-800"
      >
        <Search className="h-5 w-5 shrink-0 text-zinc-400" />
        <span className="flex-1 truncate text-sm leading-tight text-zinc-400">
          ค้นหาจุดหมาย หรือ ค้นหา 'ร้านกาแฟ'
        </span>
        <Mic className="h-5 w-5 shrink-0 text-accent-soft" />
      </button>

      {/* Upcoming maneuvers */}
      <div className="no-scrollbar flex-1 space-y-3 overflow-y-auto">
        {steps.map((step, i) => {
          const Icon = maneuverIcon(step.maneuver);
          return (
            <div
              key={i}
              className={`flex items-center gap-3 rounded-2xl border px-4 py-3 shadow-panel backdrop-blur-md ${
                i === 0
                  ? 'border-accent/40 bg-zinc-900/90'
                  : 'border-zinc-800 bg-zinc-900/70'
              }`}
            >
              <Icon
                className={`h-8 w-8 shrink-0 ${
                  i === 0 ? 'text-accent-soft' : 'text-zinc-300'
                }`}
                strokeWidth={2.5}
              />
              <div className="min-w-0">
                <div className="truncate text-base font-semibold leading-tight text-zinc-100">
                  {step.instruction}
                </div>
                <div className="text-sm text-zinc-400">
                  อีก {step.distanceLabel}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Cancel route (light button, red text — matches the reference) */}
      <button
        onClick={onCancelRoute}
        className="flex min-h-touch items-center justify-center gap-2 rounded-2xl bg-white py-4 text-lg font-semibold text-red-600 shadow-panel active:bg-zinc-100"
      >
        <XCircle className="h-6 w-6" />
        ยกเลิกเส้นทาง
      </button>
    </aside>
  );
}
