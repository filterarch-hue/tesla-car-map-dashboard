import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Delete, History, Loader2, Settings2, X } from 'lucide-react';
import type { CarCloudApi } from '../hooks/useCarCloud';
import type { CloudDashboardDay } from '../lib/carCloud';

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const pad2 = (n: number) => String(n).padStart(2, '0');
const timeOnly = (t: number) => {
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const when = (t: number) => {
  const d = new Date(t);
  const now = new Date();
  const hm = timeOnly(t);
  if (d.toDateString() === now.toDateString()) return `วันนี้ ${hm} น.`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `เมื่อวาน ${hm} น.`;
  return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${hm} น.`;
};
const shortDay = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  if (isoDate === todayIso) return 'วันนี้';
  return `${d} ${TH_MONTHS[m - 1] ?? ''}`;
};

type Level = 'info' | 'warn' | 'bad';
type FilterTab = 'all' | 'alert' | 'daily';

interface FeedItem {
  key: string;
  t: number;
  level: Level;
  kind: 'event' | 'daily';
  kindLabel: string;
  title: string;
  body: string;
  source: string;
  ai: boolean;
}

const DOT: Record<Level, string> = {
  info: 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]',
  warn: 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]',
  bad: 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]',
};
const BAR: Record<Level, string> = {
  info: 'bg-emerald-500',
  warn: 'bg-amber-500',
  bad: 'bg-red-500',
};

/** Full-width glanceable car health dashboard with slide-over history drawer. */
export default function CarReportScreen({ cloud, onClose }: { cloud: CarCloudApi; onClose: () => void }) {
  const { markSeen, unseen, paired, refresh } = cloud;
  useEffect(() => {
    if (unseen) markSeen();
  }, [unseen, markSeen]);
  useEffect(() => {
    if (paired) refresh();
  }, [paired, refresh]);

  const [pairing, setPairing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tab, setTab] = useState<FilterTab>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Merge cloud reports and in-car events (cloud report about an event replaces bare event).
  const items: FeedItem[] = useMemo(() => {
    const covered = new Set(cloud.reports.map((r) => r.eventId).filter(Boolean));
    return [
      ...cloud.reports.map((r) => ({
        key: 'r' + r.id,
        t: r.t,
        level: r.level,
        kind: r.kind,
        kindLabel: r.kind === 'daily' ? 'สรุปรายวัน' : 'แจ้งเตือน',
        title: r.title,
        body: r.body,
        source: r.ai ? 'สรุปวิเคราะห์โดย AI' : 'สรุปจากค่าที่วัดได้',
        ai: r.ai,
      })),
      ...cloud.events
        .filter((e) => !covered.has(e.id))
        .map((e) => ({
          key: e.id,
          t: e.t,
          level: e.level,
          kind: 'event' as const,
          kindLabel: 'แจ้งเตือน',
          title: e.title,
          body: `${e.detail}\n${e.advice}`,
          source: 'ตรวจพบในรถ',
          ai: false,
        })),
    ].sort((a, b) => b.t - a.t);
  }, [cloud.reports, cloud.events]);

  const alertItems = useMemo(() => items.filter((i) => i.kind === 'event' || i.level !== 'info'), [items]);
  const dailyItems = useMemo(() => items.filter((i) => i.kind === 'daily'), [items]);
  const visibleItems = tab === 'alert' ? alertItems : tab === 'daily' ? dailyItems : items;
  const cur = items.find((i) => i.key === picked) ?? items[0] ?? null;

  // Merge live OBD reading (when fresher) with latest cloud snapshot for the 4 KPI cards.
  const kpi = useMemo(() => {
    const dash = cloud.dashboard;
    const lat = dash?.latest;
    const live = cloud.liveSample;
    const useLive = live != null && (lat?.t == null || live.t >= lat.t);
    const pickNum = (k: string, fallback: number | null | undefined) =>
      useLive && typeof live[k] === 'number' ? live[k] : fallback ?? (live && typeof live[k] === 'number' ? live[k] : null);

    const soc = pickNum('soc', lat?.soc);
    const packV = pickNum('packV', lat?.packV);
    const liveSpread =
      live && typeof live.cellMaxSoc === 'number' && typeof live.cellMinSoc === 'number'
        ? +(live.cellMaxSoc - live.cellMinSoc).toFixed(2)
        : null;
    const cellSpread = useLive && liveSpread != null ? liveSpread : lat?.cellSpread ?? liveSpread;
    const ecuV = pickNum('ecuV', lat?.ecuV);
    const ecuVWeekMax = lat?.ecuVWeekMax ?? null;
    const coolantC = pickNum('coolantC', lat?.coolantC);
    const cabinC = pickNum('cabinC', lat?.cabinC);
    const outsideC = pickNum('outsideC', lat?.outsideC);
    const dtcCount = pickNum('dtcCount', lat?.dtcCount);
    const mil = pickNum('mil', lat?.mil);
    const updatedAt = useLive ? live.t : lat?.t ?? dash?.lastUpload ?? cloud.lastOk ?? null;

    return {
      totalDays: dash?.totalDays ?? 0,
      updatedAt,
      soc,
      packV,
      cellSpread,
      ecuV,
      ecuVWeekMax,
      coolantC,
      cabinC,
      outsideC,
      dtcCount,
      mil,
      trend: dash?.trend ?? [],
    };
  }, [cloud.dashboard, cloud.liveSample, cloud.lastOk]);

  const hvStatus: { text: string; tone: 'green' | 'amber' | 'red' | 'slate' } =
    kpi.cellSpread == null
      ? { text: 'รอข้อมูลเซลล์', tone: 'slate' }
      : kpi.cellSpread < 2.0
        ? { text: `ต่างเซลล์ ${kpi.cellSpread.toFixed(2)}% · ดีมาก`, tone: 'green' }
        : kpi.cellSpread < 5.0
          ? { text: `ต่างเซลล์ ${kpi.cellSpread.toFixed(2)}% · เฝ้าระวัง`, tone: 'amber' }
          : { text: `ต่างเซลล์ ${kpi.cellSpread.toFixed(2)}% · ควรตรวจ`, tone: 'red' };

  const v12Status: { text: string; tone: 'green' | 'blue' | 'amber' | 'red' | 'slate' } =
    kpi.ecuV == null
      ? { text: 'รอข้อมูลไฟ 12V', tone: 'slate' }
      : kpi.ecuV < 11.8
        ? { text: 'ไฟต่ำมาก ควรตรวจ', tone: 'red' }
        : kpi.ecuV >= 12.8
          ? { text: 'ระบบชาร์จปกติ', tone: 'green' }
          : kpi.ecuVWeekMax != null && kpi.ecuVWeekMax >= 13.8
            ? { text: 'โหมดชาร์จอัจฉริยะ', tone: 'blue' }
            : { text: 'ไฟค่อนข้างต่ำ', tone: 'amber' };

  const coolStatus: { text: string; tone: 'green' | 'amber' | 'red' | 'slate' } =
    kpi.coolantC == null
      ? { text: 'รอข้อมูลอุณหภูมิ', tone: 'slate' }
      : kpi.coolantC > 105
        ? { text: 'เครื่องร้อนเกินไป', tone: 'red' }
        : kpi.coolantC > 98
          ? { text: 'อุณหภูมิค่อนข้างสูง', tone: 'amber' }
          : { text: 'อุณหภูมิปกติ', tone: 'green' };

  const dtcBad = (kpi.dtcCount != null && kpi.dtcCount > 0) || kpi.mil === 1;
  const dtcStatus: { text: string; tone: 'green' | 'red' | 'slate' } =
    kpi.dtcCount == null && kpi.mil == null
      ? { text: 'รอข้อมูลจากรถ', tone: 'slate' }
      : dtcBad
        ? { text: 'พบความผิดปกติ', tone: 'red' }
        : { text: 'ไม่พบความผิดปกติ', tone: 'green' };

  const pillDot = !cloud.paired ? DOT.warn : cloud.error ? DOT.warn : DOT.info;
  const pillText = !cloud.paired ? 'ยังไม่เชื่อมคลาวด์' : cloud.error ? cloud.error : 'คลาวด์ปกติ';

  return (
    <div
      className="absolute inset-0 z-[55] flex flex-col overflow-hidden text-[#F3F5F8]"
      style={{
        background:
          'radial-gradient(1100px 520px at 20% -10%, rgba(16, 185, 129, 0.08), transparent 60%), radial-gradient(850px 460px at 90% 100%, rgba(56, 189, 248, 0.06), transparent 60%), #090B10',
      }}
    >
      {/* Compact Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#0C0F16]/90 px-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={() => (pairing ? setPairing(false) : onClose())}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3 text-xs font-medium text-zinc-200 active:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{pairing ? 'กลับ' : 'กลับแผนที่'}</span>
          </button>
          <div className="flex min-w-0 items-baseline gap-2">
            <h1 className="truncate text-sm font-semibold tracking-tight text-white">รายงานสุขภาพรถ</h1>
            <span className="truncate text-[11px] text-slate-400">
              {kpi.totalDays > 0 ? `สะสม ${kpi.totalDays} วัน` : 'Honda Accord Hybrid'}
              {kpi.updatedAt ? ` · ${timeOnly(kpi.updatedAt)} น.` : ''}
            </span>
          </div>
        </div>

        {!pairing && (
          <div className="flex shrink-0 items-center gap-2">
            <div
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium ${
                cloud.paired && !cloud.error
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${pillDot}`} />
              <span>{pillText}</span>
            </div>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.08] px-3 text-xs font-medium text-white active:bg-white/15"
            >
              <History className="h-3.5 w-3.5 text-emerald-300" />
              <span>ประวัติ ({items.length})</span>
              {alertItems.length > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  {alertItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPairing(true)}
              aria-label="ตั้งค่าคลาวด์"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 active:bg-white/10"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </header>

      {pairing ? (
        <Pairing cloud={cloud} onDone={() => setPairing(false)} />
      ) : (
        <main className="relative flex min-h-0 flex-1 flex-col gap-2.5 p-3">
          {/* 4 KPI Cards in 1 clean horizontal row */}
          <div className="grid shrink-0 grid-cols-4 gap-2.5">
            <KpiCard
              label="แบตไฮบริด"
              dot={hvStatus.tone === 'red' ? 'bad' : hvStatus.tone === 'amber' ? 'warn' : 'info'}
              value={kpi.soc != null ? `${Math.round(kpi.soc)}` : '—'}
              unit={kpi.soc != null ? '%' : ''}
              sub={kpi.packV != null ? `แรงดัน ${kpi.packV.toFixed(1)} V` : 'รอค่าแรงดัน'}
              badge={hvStatus.text}
              badgeTone={hvStatus.tone}
            />
            <KpiCard
              label="ไฟระบบ 12V"
              dot={v12Status.tone === 'red' ? 'bad' : v12Status.tone === 'amber' ? 'warn' : 'info'}
              value={kpi.ecuV != null ? kpi.ecuV.toFixed(2) : '—'}
              unit={kpi.ecuV != null ? 'V' : ''}
              sub={kpi.ecuVWeekMax != null ? `สูงสุดสัปดาห์ ${kpi.ecuVWeekMax.toFixed(1)} V` : 'รอข้อมูลสัปดาห์'}
              badge={v12Status.text}
              badgeTone={v12Status.tone}
            />
            <KpiCard
              label="น้ำหล่อเย็น"
              dot={coolStatus.tone === 'red' ? 'bad' : coolStatus.tone === 'amber' ? 'warn' : 'info'}
              value={kpi.coolantC != null ? `${Math.round(kpi.coolantC)}` : '—'}
              unit={kpi.coolantC != null ? '°C' : ''}
              sub={
                kpi.cabinC != null || kpi.outsideC != null
                  ? `ในรถ ${kpi.cabinC != null ? Math.round(kpi.cabinC) + '°' : '—'} · นอก ${kpi.outsideC != null ? Math.round(kpi.outsideC) + '°' : '—'}`
                  : 'อุณหภูมิเครื่องยนต์'
              }
              badge={coolStatus.text}
              badgeTone={coolStatus.tone}
            />
            <KpiCard
              label="รหัสเสีย (DTC)"
              dot={dtcBad ? 'bad' : 'info'}
              value={kpi.dtcCount != null ? `${Math.round(kpi.dtcCount)}` : kpi.mil === 0 ? '0' : '—'}
              unit={kpi.dtcCount != null || kpi.mil === 0 ? 'รายการ' : ''}
              sub={
                kpi.mil === 1
                  ? 'ไฟเครื่องยนต์ติดอยู่'
                  : kpi.totalDays > 0
                    ? `ไฟเครื่องดับตลอด ${kpi.totalDays} วัน`
                    : 'ไฟเครื่องดับปกติ'
              }
              badge={dtcStatus.text}
              badgeTone={dtcStatus.tone}
            />
          </div>

          {/* Full-Width 7-Day Trend Chart */}
          <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-white/[0.08] bg-[#121620] px-4 py-2.5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-xs font-semibold text-slate-100">แนวโน้มความสมดุลเซลล์แบตไฮบริด (7 วัน)</span>
                <span className="hidden truncate text-[10px] text-slate-400 sm:inline">ยิ่งต่ำและนิ่ง ยิ่งแข็งแรง · เกณฑ์ 2.0%</span>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-[10px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-[2.5px] w-2.5 rounded bg-emerald-500" /> ต่างเซลล์ (%)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-[2.5px] w-2.5 rounded bg-sky-400" /> แรงดัน (V)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-[2.5px] w-2.5 rounded bg-amber-500/80" /> เกณฑ์ 2.0%
                </span>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <TrendChart trend={kpi.trend} />
            </div>
          </div>

          {/* Full-Width AI Concise Summary Strip */}
          <div
            onClick={() => cur && setExpanded(true)}
            className={`shrink-0 cursor-pointer rounded-xl border px-4 py-2.5 transition active:opacity-90 ${
              cur?.level === 'bad'
                ? 'border-red-500/30 bg-gradient-to-r from-red-500/12 to-[#121620]'
                : cur?.level === 'warn'
                  ? 'border-amber-500/30 bg-gradient-to-r from-amber-500/12 to-[#121620]'
                  : 'border-emerald-500/25 bg-gradient-to-r from-emerald-500/10 to-[#121620]'
            }`}
          >
            {cur ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-0.5 flex items-center gap-2 text-[11px] font-semibold">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[cur.level]}`} />
                    <span className={cur.level === 'bad' ? 'text-red-300' : cur.level === 'warn' ? 'text-amber-300' : 'text-emerald-300'}>
                      {cur.source} · {when(cur.t)}
                    </span>
                  </div>
                  <p className="line-clamp-1 text-xs leading-snug text-slate-200">
                    <strong className="font-semibold text-white">{cur.title}</strong>
                    {' — '}
                    {cur.body.replace(/\s+/g, ' ')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpanded(true);
                    }}
                    className="rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-white active:bg-white/15"
                  >
                    อ่านเต็ม
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDrawerOpen(true);
                    }}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 active:bg-white/10"
                  >
                    เปลี่ยนฉบับ ▸
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400">
                {cloud.paired
                  ? 'ยังไม่มีรายงานสรุปจากคลาวด์ สรุปแรกจะมาหลังจากใช้รถและซิงก์ข้อมูลแล้ว'
                  : 'เชื่อมต่อคลาวด์เพื่อรับรายงานวิเคราะห์ AI และกราฟย้อนหลัง การเตือนในรถทำงานอยู่แล้ว'}
              </div>
            )}
          </div>

          {/* Full Report Modal Overlay */}
          {expanded && cur && (
            <div className="absolute inset-2 z-20 flex flex-col rounded-2xl border border-white/15 bg-[#0E131D]/98 p-5 shadow-2xl backdrop-blur-md">
              <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-2.5">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className={`h-2 w-2 rounded-full ${DOT[cur.level]}`} />
                    <span>
                      {cur.source} · {when(cur.t)}
                    </span>
                  </div>
                  <h2 className="mt-1 text-xl font-semibold text-white">{cur.title}</h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(false);
                      setDrawerOpen(true);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-slate-200 active:bg-white/15"
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>รายการอื่น</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.08] px-3.5 text-xs font-medium text-white active:bg-white/15"
                  >
                    <X className="h-4 w-4" />
                    <span>ปิด</span>
                  </button>
                </div>
              </div>
              <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2">
                <p className="whitespace-pre-line text-base leading-relaxed text-slate-200">{cur.body}</p>
              </div>
            </div>
          )}

          {/* Slide-Over History Drawer */}
          {drawerOpen && (
            <div className="absolute inset-0 z-30 flex justify-end">
              <div className="flex-1 bg-black/55 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} />
              <aside className="flex h-full w-[340px] max-w-[85vw] flex-col gap-2.5 border-l border-white/15 bg-[#0C1018] p-3.5 shadow-2xl">
                <div className="flex shrink-0 items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <History className="h-4 w-4 text-emerald-400" />
                    <span>ประวัติรายงาน ({items.length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] text-white active:bg-white/15"
                    aria-label="ปิดประวัติ"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid shrink-0 grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#121620] p-1">
                  {(
                    [
                      ['all', `ทั้งหมด (${items.length})`],
                      ['alert', `แจ้งเตือน (${alertItems.length})`],
                      ['daily', `รายวัน (${dailyItems.length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTab(id)}
                      className={`h-8 rounded-lg text-[11px] font-medium transition ${
                        tab === id ? 'bg-white/[0.14] font-semibold text-white' : 'text-slate-400 active:bg-white/[0.06]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pr-0.5" aria-label="รายการรายงาน">
                  {visibleItems.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-white/[0.06] bg-[#121620] p-6 text-center text-xs text-slate-400">
                      ไม่มีรายการในหมวดนี้
                    </div>
                  ) : (
                    visibleItems.map((item) => {
                      const active = cur?.key === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setPicked(item.key);
                            setDrawerOpen(false);
                            setExpanded(true);
                          }}
                          aria-current={active}
                          className={`relative w-full shrink-0 overflow-hidden rounded-xl border py-2.5 pl-3.5 pr-3 text-left transition active:bg-white/10 ${
                            active ? 'border-white/25 bg-white/[0.10]' : 'border-white/[0.06] bg-[#121620]'
                          }`}
                        >
                          <span className={`absolute bottom-2 left-0 top-2 w-[3px] rounded-r ${BAR[item.level]}`} />
                          <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                            <span>{when(item.t)}</span>
                            <span>{item.kindLabel}</span>
                          </div>
                          <div className="mb-1 line-clamp-1 text-xs font-semibold text-slate-100">{item.title}</div>
                          <div className="flex flex-wrap gap-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                item.level === 'bad'
                                  ? 'bg-red-500/15 text-red-300'
                                  : item.level === 'warn'
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-white/[0.06] text-slate-300'
                              }`}
                            >
                              {item.ai ? 'AI วิเคราะห์' : item.source}
                            </span>
                            {item.level === 'warn' && (
                              <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">เฝ้าระวัง</span>
                            )}
                            {item.level === 'bad' && (
                              <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] text-red-200">สำคัญ</span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </nav>
              </aside>
            </div>
          )}
        </main>
      )}
    </div>
  );
}

function KpiCard({
  label,
  dot,
  value,
  unit,
  sub,
  badge,
  badgeTone,
}: {
  label: string;
  dot: Level;
  value: string;
  unit: string;
  sub: string;
  badge: string;
  badgeTone: 'green' | 'blue' | 'amber' | 'red' | 'slate';
}) {
  const badgeCls =
    badgeTone === 'green'
      ? 'bg-emerald-500/15 text-emerald-300'
      : badgeTone === 'blue'
        ? 'bg-sky-500/15 text-sky-300'
        : badgeTone === 'amber'
          ? 'bg-amber-500/15 text-amber-300'
          : badgeTone === 'red'
            ? 'bg-red-500/15 text-red-300'
            : 'bg-white/[0.06] text-slate-400';

  return (
    <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#121620] px-3 py-2.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
        <span className="truncate">{label}</span>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[dot]}`} />
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-2xl font-bold leading-none tracking-tight text-white tabular-nums">{value}</span>
        {unit && <span className="text-xs font-medium text-slate-400">{unit}</span>}
      </div>
      <div className="mt-1 truncate text-[10px] text-slate-400">{sub}</div>
      <div className={`mt-1.5 w-fit max-w-full truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badgeCls}`}>{badge}</div>
    </div>
  );
}

function TrendChart({ trend }: { trend: CloudDashboardDay[] }) {
  const pts = trend.filter((d) => d.cellSpread != null || d.packV != null);
  if (pts.length === 0) {
    return <p className="text-xs text-slate-500">กำลังสะสมข้อมูลรายวันจากคลาวด์ กราฟ 7 วันจะแสดงอัตโนมัติหลังซิงก์</p>;
  }

  const W = 820;
  const H = 175;
  const left = 46;
  const right = 770;
  const top = 18;
  const bottom = 148;

  const spreads = pts.map((p) => p.cellSpread).filter((x): x is number => x != null);
  const sMin = spreads.length && Math.min(...spreads) < 0.5 ? 0 : 0.5;
  const sMax = Math.max(2.0, spreads.length ? Math.ceil((Math.max(...spreads) + 0.25) * 2) / 2 : 2.0);
  const ySpread = (v: number) => bottom - ((v - sMin) / Math.max(0.5, sMax - sMin)) * (bottom - top);

  const volts = pts.map((p) => p.packV).filter((x): x is number => x != null);
  const vMin = volts.length ? Math.min(246, Math.floor(Math.min(...volts) - 2)) : 246;
  const vMax = volts.length ? Math.max(260, Math.ceil(Math.max(...volts) + 2)) : 260;
  const yVolt = (v: number) => bottom - ((v - vMin) / Math.max(4, vMax - vMin)) * (bottom - top);

  const xAt = (i: number) =>
    pts.length === 1 ? (left + right) / 2 : left + 28 + (i * (right - left - 56)) / (pts.length - 1);

  const spreadPts = pts
    .map((p, i) => (p.cellSpread != null ? { x: xAt(i), y: ySpread(p.cellSpread), v: p.cellSpread, last: i === pts.length - 1 } : null))
    .filter((p): p is { x: number; y: number; v: number; last: boolean } => p != null);

  const voltPts = pts
    .map((p, i) => (p.packV != null ? { x: xAt(i), y: yVolt(p.packV) } : null))
    .filter((p): p is { x: number; y: number } => p != null);

  const warnY = ySpread(2.0);
  const ticks = [sMin, +(sMin + (sMax - sMin) / 3).toFixed(1), +(sMin + ((sMax - sMin) * 2) / 3).toFixed(1), sMax];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="ndEmeraldFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Horizontal grid */}
      {ticks.map((tk) => {
        const y = ySpread(tk);
        const isWarn = Math.abs(tk - 2.0) < 0.05;
        return (
          <g key={tk}>
            <line
              x1={left}
              y1={y}
              x2={right}
              y2={y}
              stroke={isWarn ? 'rgba(245,158,11,0.45)' : 'rgba(255,255,255,0.07)'}
              strokeWidth={isWarn ? 1.2 : 1}
              strokeDasharray={isWarn ? '5 5' : undefined}
            />
            <text x="6" y={y + 4} fill={isWarn ? '#F59E0B' : '#64748B'} fontSize="11" fontWeight={isWarn ? 600 : 400}>
              {tk.toFixed(1)}%
            </text>
          </g>
        );
      })}

      {/* Explicit 2.0% threshold line if sMax > 2.0 */}
      {sMax > 2.05 && (
        <g>
          <line x1={left} y1={warnY} x2={right} y2={warnY} stroke="rgba(245,158,11,0.5)" strokeWidth="1.2" strokeDasharray="5 5" />
          <text x="6" y={warnY + 4} fill="#F59E0B" fontSize="11" fontWeight="600">
            2.0%
          </text>
        </g>
      )}

      {/* Right axis (Pack V) */}
      <text x={right + 8} y={top + 4} fill="#38BDF8" fontSize="11" opacity="0.85">
        {vMax}V
      </text>
      <text x={right + 8} y={(top + bottom) / 2 + 4} fill="#38BDF8" fontSize="11" opacity="0.85">
        {Math.round((vMin + vMax) / 2)}V
      </text>
      <text x={right + 8} y={bottom + 4} fill="#38BDF8" fontSize="11" opacity="0.85">
        {vMin}V
      </text>

      {/* Pack V line */}
      {voltPts.length >= 2 && (
        <polyline
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2"
          strokeOpacity="0.7"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={voltPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        />
      )}

      {/* Cell spread area + line */}
      {spreadPts.length >= 2 && (
        <>
          <polygon
            fill="url(#ndEmeraldFill)"
            points={`${spreadPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} ${spreadPts[spreadPts.length - 1].x.toFixed(1)},${bottom} ${spreadPts[0].x.toFixed(1)},${bottom}`}
          />
          <polyline
            fill="none"
            stroke="#10B981"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={spreadPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
          />
        </>
      )}

      {/* Cell spread points & labels */}
      {spreadPts.map((p, idx) => (
        <g key={idx}>
          <circle
            cx={p.x}
            cy={p.y}
            r={p.last ? 5.5 : 4.5}
            fill="#10B981"
            stroke={p.last ? '#FFFFFF' : 'none'}
            strokeWidth={p.last ? 2 : 0}
          />
          <text
            x={p.x}
            y={p.last ? p.y - 10 : p.y + 16}
            textAnchor="middle"
            fill={p.last ? '#FFFFFF' : '#A7F3D0'}
            fontSize={p.last ? 12 : 11}
            fontWeight={p.last ? 600 : 400}
          >
            {p.v.toFixed(2)}%
          </text>
        </g>
      ))}

      {/* X axis dates */}
      {pts.map((p, i) => {
        const isLast = i === pts.length - 1;
        return (
          <text
            key={p.d}
            x={xAt(i)}
            y={168}
            textAnchor="middle"
            fill={isLast ? '#FFFFFF' : '#94A3B8'}
            fontSize="12"
            fontWeight={isLast ? 600 : 400}
          >
            {shortDay(p.d)}
          </text>
        );
      })}
    </svg>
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
      <div className="grid grid-cols-3 gap-2.5">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((k, i) =>
          k === '' ? (
            <span key={i} />
          ) : (
            <button
              key={k}
              onClick={() => void press(k)}
              aria-label={k === 'del' ? 'ลบ' : k}
              className="flex h-16 w-20 items-center justify-center rounded-2xl border border-white/15 bg-white/5 text-2xl font-medium active:bg-white/20"
            >
              {k === 'del' ? <Delete className="h-6 w-6" /> : k}
            </button>
          )
        )}
      </div>
    </main>
  );
}
