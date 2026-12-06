import { Search, Mic } from 'lucide-react';
import type { VehicleStatus } from '../types';

interface RightSidebarProps {
  status: VehicleStatus;
  onOpenSearch: () => void;
}

/**
 * Minimal, map-first top-right cluster (RHD): a slim clock and the search bar.
 * Saved destinations now live inside the search overlay (Google-Maps style).
 */
export default function RightSidebar({ status, onOpenSearch }: RightSidebarProps) {
  return (
    <aside className="pointer-events-auto absolute right-4 top-4 flex w-[320px] flex-col gap-2">
      <span className="self-end rounded-full bg-zinc-900/70 px-3 py-1 text-sm font-semibold tabular-nums text-zinc-100 backdrop-blur-md">
        {status.timeLabel}
      </span>
      <button
        onClick={onOpenSearch}
        className="flex min-h-touch items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 px-4 py-4 text-left shadow-panel backdrop-blur-md transition-colors active:bg-zinc-800"
      >
        <Search className="h-5 w-5 shrink-0 text-zinc-400" />
        <span className="flex-1 truncate text-base text-zinc-400">
          ค้นหาจุดหมาย หรือ 'ร้านกาแฟ'
        </span>
        <Mic className="h-5 w-5 shrink-0 text-accent-soft" />
      </button>
    </aside>
  );
}
