import { useEffect, useState } from 'react';
import { ArrowLeft, Cloud, CloudOff, Delete, Loader2 } from 'lucide-react';
import type { CarCloudApi } from '../hooks/useCarCloud';

const when = (t: number) => {
  const d = new Date(t);
  const hm = d.toTimeString().slice(0, 5);
  return d.toDateString() === new Date().toDateString() ? `วันนี้ ${hm}` : `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
};
const DOT = { info: 'bg-emerald-400', warn: 'bg-amber-400', bad: 'bg-red-400' };
interface Item {
  key: string;
  t: number;
  level: keyof typeof DOT;
  title: string;
  body: string;
  source: string;
}

/** Reads what the car noticed and what the cloud concluded. */
export default function CarReportScreen({ cloud, onClose }: { cloud: CarCloudApi; onClose: () => void }) {
  const { markSeen, unseen } = cloud;
  useEffect(() => {
    if (unseen) markSeen();
  }, [unseen, markSeen]);
  const [pairing, setPairing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  // A cloud report about an event replaces the bare event in the list.
  const covered = new Set(cloud.reports.map((r) => r.eventId).filter(Boolean));
  const items: Item[] = [
    ...cloud.reports.map((r) => ({
      key: 'r' + r.id,
      t: r.t,
      level: r.level,
      title: r.title,
      body: r.body,
      source: r.ai ? 'วิเคราะห์โดย AI' : 'สรุปจากค่าที่วัดได้',
    })),
    ...cloud.events
      .filter((e) => !covered.has(e.id))
      .map((e) => ({ key: e.id, t: e.t, level: e.level, title: e.title, body: `${e.detail}\n${e.advice}`, source: 'ตรวจพบในรถ' })),
  ].sort((a, b) => b.t - a.t);
  const cur = items.find((i) => i.key === picked) ?? items[0];
  const status = cloud.error ?? (cloud.lastOk ? `ส่งล่าสุด ${when(cloud.lastOk)}` : 'เชื่อมต่อแล้ว');

  return (
    <div className="absolute inset-0 z-[55] flex flex-col bg-[#0b0c0e] text-white">
      <header className="flex items-center gap-4 px-4 pt-4">
        <button
          onClick={() => (pairing ? setPairing(false) : onClose())}
          aria-label="กลับ"
          className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/20 active:bg-white/10"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-xl font-semibold">สรุปสุขภาพรถ</h1>
        {!pairing && (
          <button
            onClick={() => setPairing(true)}
            className="ml-auto flex h-12 items-center gap-2 rounded-2xl px-3 text-base text-zinc-300 active:bg-white/10"
          >
            {cloud.paired ? (
              <Cloud className={`h-5 w-5 ${cloud.error ? 'text-amber-400' : 'text-emerald-400'}`} />
            ) : (
              <CloudOff className="h-5 w-5 text-amber-400" />
            )}
            {cloud.paired ? status : 'เชื่อมต่อคลาวด์'}
          </button>
        )}
      </header>

      {pairing ? (
        <Pairing cloud={cloud} onDone={() => setPairing(false)} />
      ) : !cur ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p className="text-2xl font-medium">ยังไม่มีสรุป</p>
          <p className="mt-2 text-lg text-zinc-400">
            {cloud.paired ? 'สรุปแรกจะมาหลังจากใช้รถ' : 'เชื่อมต่อคลาวด์เพื่อรับสรุป การเตือนในรถทำงานอยู่แล้ว'}
          </p>
        </div>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(220px,34%)] gap-6 p-6">
          <article key={cur.key} className="min-h-0 overflow-y-auto overscroll-contain pr-2">
            <p className="flex items-center gap-2 text-base text-zinc-400">
              <span className={`h-2.5 w-2.5 rounded-full ${DOT[cur.level]}`} />
              {when(cur.t)} · {cur.source}
            </p>
            <h2 className="mt-2 text-3xl font-semibold leading-tight">{cur.title}</h2>
            <p className="mt-4 max-w-[52ch] whitespace-pre-line text-xl leading-relaxed text-zinc-200">{cur.body}</p>
          </article>
          <nav className="min-h-0 overflow-y-auto overscroll-contain border-l border-white/10 pl-4" aria-label="รายการทั้งหมด">
            {items.map((i) => (
              <button
                key={i.key}
                onClick={() => setPicked(i.key)}
                aria-current={i.key === cur.key}
                className={`flex min-h-[64px] w-full items-center gap-3 rounded-xl px-3 text-left active:bg-white/10 ${
                  i.key === cur.key ? 'bg-white/10' : ''
                }`}
              >
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[i.level]}`} />
                <span className="min-w-0">
                  <span className="block truncate text-base">{i.title}</span>
                  <span className="text-sm text-zinc-400">{when(i.t)}</span>
                </span>
              </button>
            ))}
          </nav>
        </main>
      )}
    </div>
  );
}

function Pairing({ cloud, onDone }: { cloud: CarCloudApi; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const press = async (d: string) => {
    if (busy) return;
    setErr(null);
    if (d === 'del') return setCode((c) => c.slice(0, -1));
    const next = code + d;
    setCode(next);
    if (next.length < 6) return;
    setBusy(true);
    const e = await cloud.pair(next);
    if (!e) return onDone();
    setBusy(false);
    setCode('');
    setErr(e);
  };
  return (
    <main className="flex min-h-0 flex-1 items-center justify-center gap-12 px-6 py-3">
      <div className="max-w-[320px]">
        <h2 className="text-2xl font-semibold">{cloud.paired ? 'จับคู่ใหม่' : 'ใส่รหัส 6 หลัก'}</h2>
        <p className="mt-2 text-lg text-zinc-300">ขอรหัสจาก AI ที่เชื่อมกับข้อมูลรถ รหัสใช้ได้ 15 นาที</p>
        <div className="mt-4 flex h-14 items-center gap-2 text-4xl font-semibold tabular-nums">
          {busy ? (
            <Loader2 className="h-8 w-8 animate-spin" />
          ) : (
            Array.from({ length: 6 }, (_, i) => (
              <span key={i} className={`w-9 border-b-2 pb-1 text-center ${code[i] ? 'border-white' : 'border-white/25 text-transparent'}`}>
                {code[i] ?? '0'}
              </span>
            ))
          )}
        </div>
        <p className="mt-3 min-h-7 text-lg text-amber-300" role="status">
          {err}
        </p>
        <p className="text-sm text-zinc-400">
          ส่งค่าสุขภาพและตำแหน่งรถ ประวัติตำแหน่งบนคลาวด์เก็บ 7 วัน{cloud.waiting ? ` · รอส่ง ${cloud.waiting} รายการ` : ''}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((d, i) =>
          d ? (
            <button
              key={i}
              onClick={() => void press(d)}
              aria-label={d === 'del' ? 'ลบ' : d}
              className="flex h-16 w-20 items-center justify-center rounded-2xl bg-white/10 text-2xl font-medium active:bg-white/25"
            >
              {d === 'del' ? <Delete className="h-6 w-6" /> : d}
            </button>
          ) : (
            <span key={i} />
          )
        )}
      </div>
    </main>
  );
}
