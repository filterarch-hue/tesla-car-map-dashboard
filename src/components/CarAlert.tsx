import { useEffect } from 'react';
import { BatteryWarning, ThermometerSun, TriangleAlert } from 'lucide-react';
import type { CarEvent } from '../lib/carWatch';
import { speak } from '../lib/voice';

/** Full-screen warning for serious events only: one short line, one big button. */
export default function CarAlert({ event, onClose }: { event: CarEvent; onClose: () => void }) {
  useEffect(() => {
    speak(`${event.title} ${event.advice}`);
  }, [event]);
  const Icon = event.kind === 'coolant' ? ThermometerSun : event.kind === 'volt12' ? BatteryWarning : TriangleAlert;
  return (
    <div
      className="absolute inset-0 z-[80] flex items-center justify-center bg-black/75 p-6"
      role="alertdialog"
      aria-modal="true"
      aria-label={event.title}
    >
      <div className="flex max-h-full w-full max-w-[620px] flex-col items-center overflow-y-auto rounded-[28px] border border-red-400/40 bg-[#140f10] px-8 py-7 text-center shadow-panel">
        <Icon className="h-14 w-14 shrink-0 text-red-400" strokeWidth={1.6} />
        <h2 className="mt-3 text-4xl font-semibold leading-tight text-white">{event.title}</h2>
        <p className="mt-1 text-2xl font-medium text-red-300">{event.detail}</p>
        <p className="mt-3 text-balance text-xl leading-snug text-zinc-200">{event.advice}</p>
        <button
          autoFocus
          onClick={onClose}
          className="mt-6 h-16 w-full shrink-0 rounded-2xl bg-white text-2xl font-semibold text-black outline-none active:bg-zinc-300"
        >
          รับทราบ
        </button>
      </div>
    </div>
  );
}
