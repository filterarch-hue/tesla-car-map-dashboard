/**
 * In-car watch rules: turn fresh OBD readings into events. Pure logic (no DOM,
 * no network), so warnings work offline. Limits are general guidance, not
 * Honda service-manual figures. Slow trends are the cloud's job.
 */
export type CarSample = { t: number } & Record<string, number>;
export type EventKind = 'coolant' | 'mil' | 'dtc' | 'volt12' | 'cells' | 'trim';
export interface CarEvent {
  id: string;
  kind: EventKind;
  /** bad = full-screen warning, warn = dot on the summary icon. */
  level: 'warn' | 'bad';
  t: number;
  title: string;
  detail: string;
  advice: string;
  codes: string[];
}

interface Rule {
  kind: EventKind;
  level: 'warn' | 'bad';
  /** Value under watch; null = not measured in this reading (state unchanged). */
  value: (s: CarSample) => number | null;
  on: (v: number, s: CarSample) => boolean;
  /** Must hold for this long, over at least `min` readings. */
  holdMs: number;
  min: number;
  off: (v: number) => boolean;
  title: string;
  detail: (v: number) => string;
  advice: string;
}
const num = (k: string) => (s: CarSample) => (typeof s[k] === 'number' ? s[k] : null);
const MIN = 60_000;
const HOT = {
  kind: 'coolant' as const,
  level: 'bad' as const,
  value: num('coolantC'),
  off: (v: number) => v <= 100,
  title: 'เครื่องร้อนเกินไป',
  detail: (v: number) => `น้ำหล่อเย็น ${Math.round(v)}°C`,
  advice: 'จอดในที่ปลอดภัย ปล่อยให้เครื่องเย็น ห้ามเปิดฝาหม้อน้ำ',
};
const RULES: Rule[] = [
  { ...HOT, on: (v) => v > 105, holdMs: 2 * MIN, min: 4 },
  { ...HOT, on: (v) => v >= 112, holdMs: 0, min: 2 },
  {
    kind: 'mil', level: 'bad', value: num('mil'), on: (v) => v === 1, off: (v) => v === 0, holdMs: 0, min: 2,
    title: 'ไฟเครื่องติด', detail: () => 'รถแจ้งว่าพบความผิดปกติ',
    advice: 'ถ้าไฟกะพริบหรือรถสั่น ให้จอดและเรียกช่าง ถ้าวิ่งปกติ ควรเข้าตรวจโดยเร็ว',
  },
  {
    kind: 'volt12', level: 'bad', value: num('ecuV'), on: (v) => v < 11.8, off: (v) => v >= 12.6, holdMs: MIN, min: 3,
    title: 'ไฟ 12 โวลต์ต่ำมาก', detail: (v) => `${v.toFixed(1)} V`,
    advice: 'รถอาจสตาร์ตไม่ติดหลังดับเครื่อง ควรตรวจแบต 12 โวลต์',
  },
  {
    kind: 'volt12', level: 'warn', value: num('ecuV'), on: (v, s) => v < 12.8 && (s.rpm ?? 0) > 500, off: (v) => v >= 13.2,
    holdMs: 3 * MIN, min: 4,
    title: 'ไฟ 12 โวลต์ค่อนข้างต่ำ', detail: (v) => `${v.toFixed(1)} V ขณะเครื่องทำงาน`, advice: 'ควรตรวจแบต 12 โวลต์และระบบชาร์จ',
  },
  {
    kind: 'cells', level: 'warn',
    value: (s) => (typeof s.cellMaxSoc === 'number' && typeof s.cellMinSoc === 'number' ? s.cellMaxSoc - s.cellMinSoc : null),
    on: (v) => v > 10, off: (v) => v < 7, holdMs: 5 * MIN, min: 5,
    title: 'เซลล์แบตไฮบริดต่างกันมาก', detail: (v) => `ประจุต่างกัน ${v.toFixed(1)}%`, advice: 'เฝ้าดูต่อ ถ้ายังต่างกันควรให้ศูนย์ตรวจ',
  },
  {
    kind: 'trim', level: 'warn', value: num('ltftPct'), on: (v) => Math.abs(v) > 15, off: (v) => Math.abs(v) < 10, holdMs: 5 * MIN, min: 5,
    title: 'เครื่องชดเชยน้ำมันมากผิดปกติ', detail: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`, advice: 'ควรให้ช่างตรวจอากาศรั่วและเซ็นเซอร์',
  },
];

/** Survives restarts, so a lamp that stays on is announced once, not at every start. */
export interface WatchState {
  active: Record<string, true>;
  codes: string[];
}
export const emptyWatch = (): WatchState => ({ active: {}, codes: [] });
/** Readings further apart than this do not count as "continuous". */
const GAP_MS = 90_000;

export class CarWatch {
  private since = new Map<number, { t: number; n: number; last: number }>();
  private good = new Map<number, number>();
  state: WatchState;
  constructor(state: WatchState = emptyWatch()) {
    this.state = state;
  }
  /** True while some rule is building up: keep detailed readings. */
  get building(): boolean {
    return this.since.size > 0;
  }
  isActive(kind: EventKind): boolean {
    return RULES.some((r, i) => r.kind === kind && this.state.active[i]);
  }

  feed(s: CarSample, codes?: string[]): CarEvent[] {
    const out: CarEvent[] = [];
    RULES.forEach((r, i) => {
      const v = r.value(s);
      if (v === null) return;
      if (this.state.active[i]) {
        // Two good readings in a row to clear, so one odd value cannot re-arm it.
        const n = r.off(v) ? (this.good.get(i) ?? 0) + 1 : 0;
        this.good.set(i, n);
        if (n >= 2) {
          delete this.state.active[i];
          this.good.delete(i);
        }
        return;
      }
      if (!r.on(v, s)) {
        this.since.delete(i);
        return;
      }
      let h = this.since.get(i);
      if (!h || s.t - h.last > GAP_MS) h = { t: s.t, n: 0, last: s.t };
      h.n++;
      h.last = s.t;
      this.since.set(i, h);
      if (h.n < r.min || s.t - h.t < r.holdMs) return;
      this.since.delete(i);
      // Same subject already announced at this level or worse: stay quiet.
      const already = RULES.some((q, j) => q.kind === r.kind && this.state.active[j] && (q.level === 'bad' || r.level === 'warn'));
      this.state.active[i] = true;
      if (!already) out.push(make(r.kind, r.level, s.t, r.title, r.detail(v), r.advice, codes ?? this.state.codes));
    });
    const lamp = out.find((e) => e.kind === 'mil');
    if (lamp?.codes.length) lamp.detail = 'รหัส ' + lamp.codes.join(', ');
    if (codes) {
      const fresh = codes.filter((c) => !this.state.codes.includes(c));
      this.state.codes = codes;
      if (!lamp && fresh.length) out.push(make('dtc', 'warn', s.t, 'พบรหัสเสียใหม่', fresh.join(', '), 'จดรหัสนี้ให้ช่างดู', fresh));
    }
    return out;
  }
}

function make(kind: EventKind, level: 'warn' | 'bad', t: number, title: string, detail: string, advice: string, codes: string[]): CarEvent {
  return { id: `${kind}-${t}-${Math.random().toString(36).slice(2, 7)}`, kind, level, t, title, detail, advice, codes };
}

/** Mode 03 reply to trouble codes. Handles single lines and ISO-TP blocks (`0:43..`), several ECUs. Null = unreadable. */
export function parseDtcs(resp: string): string[] | null {
  if (!resp || /NO ?DATA|ERROR|UNABLE|STOPPED|\?/i.test(resp)) return null;
  const msgs: string[] = [];
  let multi = '';
  for (const raw of resp.split(/[\r\n]+/)) {
    const line = raw.replace(/[\s>]/g, '').toUpperCase();
    const m = /^([0-9A-F]):([0-9A-F]*)$/.exec(line);
    if (m) {
      if (m[1] === '0' && multi) {
        msgs.push(multi);
        multi = '';
      }
      multi += m[2];
    } else if (/^43[0-9A-F]*$/.test(line)) msgs.push(line);
  }
  if (multi) msgs.push(multi);
  const ok = msgs.filter((x) => x.startsWith('43') && x.length >= 4);
  if (!ok.length) return null;
  const codes = new Set<string>();
  for (const x of ok) {
    const n = parseInt(x.slice(2, 4), 16);
    for (let i = 0; i < n; i++) {
      const c = x.slice(4 + i * 4, 8 + i * 4);
      if (c.length < 4 || c === '0000') continue;
      const a = parseInt(c[0], 16);
      codes.add('PCBU'[a >> 2] + (a & 3) + c.slice(1));
    }
  }
  return [...codes].sort();
}
