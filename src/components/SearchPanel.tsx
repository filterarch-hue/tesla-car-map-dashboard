import { useEffect, useRef, useState } from 'react';
import { Search, Mic, X, MapPin, Loader2 } from 'lucide-react';
import { searchSuggestions } from '../lib/maps';
import type { LatLng, Suggestion } from '../lib/maps';
import type { Place, QuickAction } from '../types';

interface SearchPanelProps {
  onClose: () => void;
  onSelect: (place: Place) => void;
  /** Current vehicle location, used to bias/prioritise nearby results. */
  bias?: LatLng | null;
  /** Saved-place shortcuts shown before the user types (like Google Maps). */
  quickActions: QuickAction[];
  onQuickAction: (id: string) => void;
  onSavePlace: (id: string) => void;
}

/** Saved-place shortcut with long-press to save the current spot. */
function Shortcut({
  action,
  onTap,
  onLongPress,
}: {
  action: QuickAction;
  onTap: () => void;
  onLongPress: () => void;
}) {
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);
  const Icon = action.icon;
  return (
    <button
      onPointerDown={() => {
        longFired.current = false;
        timer.current = window.setTimeout(() => {
          longFired.current = true;
          onLongPress();
        }, 600);
      }}
      onPointerUp={() => timer.current && window.clearTimeout(timer.current)}
      onPointerLeave={() => timer.current && window.clearTimeout(timer.current)}
      onClick={() => !longFired.current && onTap()}
      onContextMenu={(e) => e.preventDefault()}
      className="flex min-h-touch w-full items-center gap-3 border-b border-zinc-800/60 px-4 py-3 text-left last:border-0 active:bg-zinc-800"
    >
      <Icon className="h-5 w-5 shrink-0 text-accent-soft" />
      <span className="truncate text-base text-zinc-100">{action.label}</span>
    </button>
  );
}

/**
 * Right-anchored search overlay (RHD). Uses Places Autocomplete for rich POI
 * search biased to the current location, falling back to the Geocoder when the
 * Places API isn't enabled.
 */
export default function SearchPanel({
  onClose,
  onSelect,
  bias,
  quickActions,
  onQuickAction,
  onSavePlace,
}: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      const list = await searchSuggestions(q, bias ?? undefined);
      setResults(list);
      setLoading(false);
    }, 300);
    return () => clearTimeout(t);
  }, [query, bias]);

  const pick = async (r: Suggestion) => {
    const place = await r.resolve();
    if (place) onSelect(place);
  };

  return (
    <aside className="pointer-events-auto absolute right-4 top-4 bottom-4 flex w-[380px] flex-col gap-3">
      <div className="flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/90 px-4 py-3 shadow-panel backdrop-blur-md">
        <Search className="h-5 w-5 shrink-0 text-zinc-400" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ค้นหาจุดหมาย หรือ 'ร้านกาแฟ'"
          className="min-w-0 flex-1 bg-transparent text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
        />
        {loading ? (
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-accent-soft" />
        ) : (
          <Mic className="h-5 w-5 shrink-0 text-accent-soft" />
        )}
        <button
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 active:bg-zinc-800"
          aria-label="ปิดการค้นหา"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="no-scrollbar flex-1 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900/90 shadow-panel backdrop-blur-md">
        {/* Saved-place shortcuts before typing (Google-Maps style). */}
        {query.trim().length < 2 && (
          <>
            <div className="px-4 pt-3 text-xs font-semibold text-zinc-500">
              จุดหมายที่บันทึก
            </div>
            {quickActions.map((a) => (
              <Shortcut
                key={a.id}
                action={a}
                onTap={() => onQuickAction(a.id)}
                onLongPress={() => onSavePlace(a.id)}
              />
            ))}
            <div className="px-4 pb-3 pt-2 text-center text-[11px] text-zinc-600">
              กดค้างที่จุดหมายเพื่อบันทึกตำแหน่งปัจจุบัน
            </div>
          </>
        )}
        {results.length === 0 && query.trim().length >= 2 && !loading && (
          <div className="px-4 py-6 text-center text-sm text-zinc-500">
            ไม่พบผลลัพธ์
          </div>
        )}
        {results.map((r) => (
          <button
            key={r.id}
            onClick={() => pick(r)}
            className="flex min-h-touch w-full items-center gap-3 border-b border-zinc-800/60 px-4 py-3 text-left last:border-0 active:bg-zinc-800"
          >
            <MapPin className="h-5 w-5 shrink-0 text-accent-soft" />
            <span className="min-w-0">
              <span className="block truncate text-base text-zinc-100">
                {r.title}
              </span>
              {r.subtitle && (
                <span className="block truncate text-xs text-zinc-500">
                  {r.subtitle}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
