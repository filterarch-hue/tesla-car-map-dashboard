interface SpeedometerOverlayProps {
  speed: number; // km/h
  limit?: number; // optional posted speed limit
  /** Max speed used to scale the accent ring. */
  maxSpeed?: number;
}

export default function SpeedometerOverlay({
  speed,
  limit,
  maxSpeed = 180,
}: SpeedometerOverlayProps) {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.min(speed / maxSpeed, 1);
  const dashOffset = circumference * (1 - pct);
  const overLimit = limit != null && speed > limit;

  return (
    <div className="pointer-events-auto absolute bottom-4 left-4">
      <div className="relative flex h-36 w-36 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900/80 shadow-panel backdrop-blur-md">
        {/* Accent progress ring */}
        <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 128 128">
          <circle
            cx="64"
            cy="64"
            r={radius}
            fill="none"
            stroke="rgb(39 39 42)"
            strokeWidth="6"
          />
          <circle
            cx="64"
            cy="64"
            r={radius}
            fill="none"
            stroke={overLimit ? '#f87171' : '#60a5fa'}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>

        <div className="flex flex-col items-center">
          <span
            className={`text-5xl font-bold tabular-nums leading-none ${
              overLimit ? 'text-red-400' : 'text-zinc-50'
            }`}
          >
            {Math.round(speed)}
          </span>
          <span className="mt-1 text-xs font-medium uppercase tracking-wider text-zinc-400">
            km/h
          </span>
        </div>

        {/* Posted speed limit badge */}
        {limit != null && (
          <div className="absolute -right-2 -top-2 flex h-11 w-11 items-center justify-center rounded-full border-[3px] border-red-500 bg-white text-sm font-bold tabular-nums text-black">
            {limit}
          </div>
        )}
      </div>
    </div>
  );
}
