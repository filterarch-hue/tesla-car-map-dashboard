import { Play, Pause, SkipBack, SkipForward, Music2 } from 'lucide-react';
import type { MediaTrack } from '../types';

interface MediaWidgetProps {
  track: MediaTrack;
  onPlayPause: () => void;
  onNext: () => void;
  onPrev: () => void;
}

export default function MediaWidget({
  track,
  onPlayPause,
  onNext,
  onPrev,
}: MediaWidgetProps) {
  return (
    <div className="pointer-events-auto absolute bottom-4 left-1/2 w-[380px] max-w-[42vw] -translate-x-1/2">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3 shadow-panel backdrop-blur-md">
        <div className="flex items-center gap-3">
          {/* Album art placeholder */}
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent/30 to-zinc-800">
            <Music2 className="h-6 w-6 text-accent-soft" />
          </div>

          {/* Title + artist */}
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-semibold text-zinc-50">
              {track.title}
            </div>
            <div className="truncate text-sm text-zinc-400">{track.artist}</div>
          </div>

          {/* Controls */}
          <div className="flex items-center gap-1">
            <button
              onClick={onPrev}
              className="flex h-12 w-12 items-center justify-center rounded-full text-zinc-300 transition-colors active:bg-zinc-800"
              aria-label="เพลงก่อนหน้า"
            >
              <SkipBack className="h-6 w-6" fill="currentColor" />
            </button>
            <button
              onClick={onPlayPause}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-accent text-white transition-colors active:bg-accent-soft"
              aria-label={track.isPlaying ? 'หยุดชั่วคราว' : 'เล่น'}
            >
              {track.isPlaying ? (
                <Pause className="h-7 w-7" fill="currentColor" />
              ) : (
                <Play className="ml-0.5 h-7 w-7" fill="currentColor" />
              )}
            </button>
            <button
              onClick={onNext}
              className="flex h-12 w-12 items-center justify-center rounded-full text-zinc-300 transition-colors active:bg-zinc-800"
              aria-label="เพลงถัดไป"
            >
              <SkipForward className="h-6 w-6" fill="currentColor" />
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-500"
            style={{ width: `${Math.round(track.progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
