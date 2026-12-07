import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Terminal, Loader2, Stethoscope, CornerDownLeft, UploadCloud } from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import { parse22, stripElmStatus } from '../lib/mode22';
import { uploadLog } from '../lib/logshare';

interface RawTerminalPanelProps {
  obd: ObdApi;
  onClose: () => void;
}

type Line = { dir: 'tx' | 'rx' | 'info' | 'ok' | 'warn'; text: string };

/** Strip ELM status words + non-hex → uppercase hex for matching. */
function hx(s: string): string {
  return stripElmStatus(s).replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
}
function noData(resp: string): boolean {
  const cleaned = stripElmStatus(resp);
  return (
    !hx(resp) ||
    /NO DATA|ERROR|UNABLE|STOPPED|BUFFER|CAN ERROR|\?/i.test(cleaned)
  );
}

const PRESETS: { label: string; cmd: string }[] = [
  { label: 'ATZ', cmd: 'ATZ' },
  { label: 'ATE0', cmd: 'ATE0' },
  { label: 'ATDP', cmd: 'ATDP' },
  { label: '0100', cmd: '0100' },
  { label: '0902 (VIN มาตรฐาน)', cmd: '0902' },
  { label: 'ATSP6', cmd: 'ATSP6' },
  { label: 'ATSH 7E0', cmd: 'ATSH7E0' },
  { label: 'ATCRA 7E8', cmd: 'ATCRA7E8' },
  { label: '22 F190', cmd: '22F190' },
  { label: '10 03 (session)', cmd: '1003' },
];

/**
 * Raw ELM327 terminal for diagnosing Mode 22. Pauses the Mode 01 poll loop
 * while open so it owns the channel; restores defaults on close. The "วินิจฉัย
 * อัตโนมัติ" button runs a scripted sequence and prints a plain-language verdict.
 */
export default function RawTerminalPanel({ obd, onClose }: RawTerminalPanelProps) {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const connected = obd.isConnected();
  const endRef = useRef<HTMLDivElement | null>(null);

  const add = useCallback((dir: Line['dir'], text: string) => {
    setLines((l) => [...l.slice(-300), { dir, text }]);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  // Own the channel while the terminal is open.
  useEffect(() => {
    obd.pausePolling();
    add('info', 'พักมาตรวัด Mode 01 — พร้อมยิงคำสั่งดิบ');
    return () => {
      void (async () => {
        try {
          if (obd.isConnected()) {
            await obd.restoreDefaults();
            obd.resumePolling();
          }
        } catch {
          /* ignore */
        }
      })();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Send one command, echo tx + rx, and return the raw response. */
  const run = useCallback(
    async (cmd: string, timeout = 4000): Promise<string> => {
      add('tx', '» ' + cmd);
      try {
        const resp = await obd.raw(cmd, timeout);
        add('rx', '« ' + (resp || '(no data / timeout)'));
        return resp;
      } catch (e) {
        add('rx', '« ERR: ' + (e instanceof Error ? e.message : String(e)));
        return '';
      }
    },
    [obd, add]
  );

  const sendInput = useCallback(async () => {
    const c = input.trim();
    if (!c || busy || !connected) return;
    setBusy(true);
    setInput('');
    try {
      await run(c);
    } finally {
      setBusy(false);
    }
  }, [input, busy, connected, run]);

  const sendPreset = useCallback(
    async (cmd: string) => {
      if (busy || !connected) return;
      setBusy(true);
      try {
        await run(cmd);
      } finally {
        setBusy(false);
      }
    },
    [busy, connected, run]
  );

  /** Scripted diagnosis for the engine ECU (7E0). */
  const diagnose = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    try {
      add('info', '── เริ่มวินิจฉัย Mode 22 (7E0) ──');
      await run('ATE0', 2500);
      await run('ATSP0', 2500);

      // 1) Basic comm.
      const r0100 = await run('0100', 4000);
      if (noData(r0100) || !hx(r0100).includes('4100')) {
        add('warn', '✗ ไม่ตอบ 0100 — คุยกับ ECU ไม่ได้เลย (เช็กกุญแจ ON / ดองเกิล / โปรโตคอล)');
        add('info', '── จบ ──');
        return;
      }
      add('ok', '✓ 0100 ตอบ — การสื่อสารพื้นฐานใช้ได้');

      // 2) Standard Mode 09 VIN (no custom header).
      const r0902 = await run('0902', 5000);
      if (hx(r0902).includes('4902')) {
        add('ok', '✓ 0902 ตอบ VIN — เส้นทาง OBD มาตรฐานใช้ได้');
      } else {
        add('warn', '• 0902 ไม่ตอบ VIN (บางรุ่นปิดไว้ ไม่เป็นไร ไปต่อ UDS)');
      }

      // 3) UDS Mode 22 to the engine ECU, no session.
      //    Stay on the auto protocol that 0100/0902 just proved works — forcing
      //    ATSP6 broke the link on this car. Show the real protocol via ATDP.
      const dp = await run('ATDP', 2000);
      const dpTxt = stripElmStatus(dp).trim();
      if (dpTxt) add('info', '→ โปรโตคอลที่ใช้จริง: ' + dpTxt);
      await run('ATCAF1', 2000);

      // Is ATSH honored? The engine supports 0100 — send it through a physical
      // header. A reply proves custom-header routing works, so later silence is
      // the ECU, not the dongle. No reply points at a clone that ignores ATSH.
      await run('ATSH7E0', 2000);
      await run('ATCRA7E8', 2000);
      const rEng = await run('0100', 4000);
      const atshWorks = hx(rEng).includes('4100');
      if (atshWorks) {
        add('ok', '✓ ATSH ใช้ได้ — กล่องเครื่อง 7E0 ตอบ 0100 ผ่าน header ที่ตั้งเอง');
      } else {
        add('warn', '✗ ตั้ง ATSH7E0 แล้ว 0100 ไม่ตอบ — ดองเกิลอาจไม่รองรับการตั้ง header (ATSH)');
      }

      await run('ATST64', 2000); // ~400 ms, generous
      const rA = parse22('F190', await run('22F190', 6000));
      if (rA.kind === 'positive') {
        add('ok', '✓✓ 22 F190 ตอบ VIN! Mode 22 ใช้งานได้ — ปัญหาเดิมน่าจะเป็น timeout/จังหวะ init');
        add('info', '→ ลองเพิ่ม "หน่วง" ในหน้าสแกน หรือใช้ ATST ยาวขึ้น');
        add('info', '── จบ ──');
        return;
      }
      if (rA.kind === 'negative') {
        add('warn', `• 22 F190 ตอบ 7F (NRC ${rA.nrc}) — มีกล่องอยู่ที่ 7E0 แต่ปฏิเสธ`);
      } else if (atshWorks) {
        add('warn', '• 7E0 ตอบ 0100 ได้ แต่ 22F190 เงียบ — กล่องเครื่องน่าจะไม่รองรับ UDS Mode 22');
        add('info', '→ กล่องแบตไฮบริดน่าจะอยู่ address อื่น ดูผลกวาด 0100 ด้านล่าง');
      } else {
        add('warn', '• 22 F190 ไม่ตอบ — ลองเปิด diagnostic session ก่อน');
      }

      // 4) Retry inside an extended diagnostic session.
      const rSess = await run('1003', 4000);
      if (hx(rSess).includes('5003')) {
        add('ok', '✓ เปิด session 03 ได้ (50 03)');
        const rB = parse22('F190', await run('22F190', 6000));
        if (rB.kind === 'positive') {
          add('ok', '✓✓ หลังเปิด session แล้ว 22 F190 ตอบ! → ต้องส่ง 10 03 ก่อนสแกนทุกครั้ง');
          add('info', '→ บอกผมได้ จะเพิ่มออปชัน "เปิด session ก่อนสแกน" ให้');
        } else if (rB.kind === 'negative') {
          add('warn', `• ยังตอบ 7F (NRC ${rB.nrc}) — กล่องนี้อาจไม่รองรับ F190 ลอง DID อื่น`);
        } else {
          add('warn', '• ยังไม่ตอบ — ดองเกิลอาจไม่รองรับการตั้ง header (ATSH/ATCRA) จริง');
        }
      } else {
        add('warn', '• เปิด session ไม่ได้ (ไม่เห็น 50 03)');
      }

      // Map which physical addresses answer 0100 — the reachable ECUs. Only
      // meaningful when ATSH is honored; otherwise every address reads alike.
      if (atshWorks) {
        add('info', '— กวาดหากล่องที่ตอบ 0100 (7E0..7E7) —');
        for (const h of ['7E0', '7E1', '7E2', '7E3', '7E4', '7E5', '7E6', '7E7']) {
          await run('ATSH' + h, 1500);
          await run('ATCRA', 1200);
          const ok = hx(await run('0100', 2500)).includes('4100');
          add(ok ? 'ok' : 'info', ok ? `${h} ✓ ตอบ` : `${h} — เงียบ`);
        }
      } else {
        add('info', '→ ATSH ไม่ทำงาน — ดองเกิลตัวนี้อาจตั้ง header ไม่ได้ (คลอน BLE บางรุ่น)');
      }
      add('info', '── จบ ──');
    } finally {
      setBusy(false);
    }
  }, [busy, connected, run, add]);

  /** Upload the whole terminal log to a paste and print the short URL. */
  const shareLog = useCallback(async () => {
    if (uploading || lines.length === 0) return;
    setUploading(true);
    add('info', '📤 กำลังอัปโหลดล็อก…');
    const text = lines.map((l) => l.text).join('\n');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(text, `navidash-terminal-${stamp}.txt`);
    if (res.ok && res.url) {
      add('ok', '📤 อัปโหลดแล้ว — ส่งลิงก์นี้ให้ Claude: ' + res.url);
    } else {
      add('warn', '✗ อัปโหลดล็อกไม่สำเร็จ: ' + (res.error ?? 'unknown'));
    }
    setUploading(false);
  }, [uploading, lines, add]);

  const toneClass: Record<Line['dir'], string> = {
    tx: 'text-sky-300',
    rx: 'text-zinc-200',
    info: 'text-zinc-500',
    ok: 'text-emerald-400',
    warn: 'text-amber-400',
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex flex-col gap-3 bg-black/95 p-4 backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">OBD Raw Terminal</span>
          {!connected && <span className="text-sm text-amber-400">· ยังไม่เชื่อมต่อ</span>}
        </div>
        <button
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-zinc-800"
          aria-label="ปิด"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => void diagnose()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Stethoscope className="h-4 w-4" />}
          วินิจฉัยอัตโนมัติ (7E0)
        </button>
        <button
          onClick={() => void shareLog()}
          disabled={uploading || lines.length === 0}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 text-sm font-medium text-sky-300 active:bg-sky-500/25 disabled:opacity-40"
          title="อัปโหลดล็อกนี้ แล้วได้ลิงก์สั้นไว้ส่งให้ Claude อ่าน"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
          ส่งล็อกให้ Claude
        </button>
        <button
          onClick={() => setLines([])}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-300 active:bg-zinc-800"
        >
          ล้างจอ
        </button>
      </div>

      {/* Preset commands */}
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            onClick={() => void sendPreset(p.cmd)}
            disabled={!connected || busy}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-200 active:bg-zinc-800 disabled:opacity-40"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Log */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 font-mono text-xs leading-relaxed">
        {lines.length === 0 ? (
          <div className="text-zinc-600">กด "วินิจฉัยอัตโนมัติ" หรือพิมพ์คำสั่งด้านล่าง</div>
        ) : (
          lines.map((l, i) => (
            <div key={i} className={`whitespace-pre-wrap ${toneClass[l.dir]}`}>
              {l.text}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void sendInput();
          }}
          disabled={!connected || busy}
          placeholder="พิมพ์คำสั่ง เช่น 22F190 แล้วกด Enter"
          spellCheck={false}
          autoCapitalize="characters"
          className="min-h-touch flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-3 font-mono text-sm text-zinc-100 outline-none focus:border-accent/60 disabled:opacity-50"
        />
        <button
          onClick={() => void sendInput()}
          disabled={!connected || busy || !input.trim()}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-accent/50 bg-accent/20 px-4 text-sm font-semibold text-accent-soft active:bg-accent/30 disabled:opacity-40"
        >
          <CornerDownLeft className="h-4 w-4" />
          ส่ง
        </button>
      </div>
    </div>
  );
}
