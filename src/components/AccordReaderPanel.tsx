import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, Play, UploadCloud, BatteryCharging, Grid3x3 } from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import {
  ACCORD_HYBRID_COMMANDS,
  ACCORD_CELLS_COMMAND,
  ahInit,
  ahRead,
  unitLabel,
  type Decoded,
} from '../lib/accordHybrid';
import { uploadLog } from '../lib/logshare';
import { loadCapHistory } from '../hooks/useHealthMonitor';

interface AccordReaderPanelProps {
  obd: ObdApi;
  onClose: () => void;
}

interface Row extends Decoded {
  group: string;
}

/** Format a decoded value for display. */
function fmt(v: number | null): string {
  if (v === null) return '—';
  const a = Math.abs(v);
  const d = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toFixed(d);
}

/**
 * Reads named Honda Accord Hybrid values via 29-bit UDS (18DA01F1 / 18DBEFF1),
 * using the OBDb-derived PID map. Pauses the Mode 01 poll while open. Raw
 * responses are kept so the whole read can be shared to Claude for verifying.
 */
export default function AccordReaderPanel({ obd, onClose }: AccordReaderPanelProps) {
  const [rows, setRows] = useState<Row[]>([]);
  const [cells, setCells] = useState<Decoded[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [uploading, setUploading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [rawLines, setRawLines] = useState<string[]>([]);
  const connected = obd.isConnected();
  const rawRef = useRef<string[]>([]);

  useEffect(() => {
    obd.pausePolling();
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

  const readMain = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    setShareMsg(null);
    rawRef.current = [];
    setRawLines([]);
    setRows([]);
    try {
      setStatus('ตั้งค่าโหมด 29-bit…');
      await ahInit(obd);
      const out: Row[] = [];
      for (const cmd of ACCORD_HYBRID_COMMANDS) {
        setStatus(`อ่าน ${cmd.group} · 22${cmd.pid}…`);
        const { raw, decoded } = await ahRead(obd, cmd);
        rawRef.current.push(`[${cmd.group}] ${cmd.reqHeader} 22${cmd.pid}\n  raw: ${raw || '(no data)'}`);
        for (const d of decoded) out.push({ ...d, group: cmd.group });
        setRows([...out]);
        setRawLines([...rawRef.current]);
      }
      const any = out.some((r) => r.value !== null);
      setStatus(
        any
          ? 'อ่านสำเร็จ ✓'
          : 'ไม่มีข้อมูลตอบกลับ — ดองเกิลอาจตั้ง header 29-bit ไม่ได้ (กด "ส่งล็อกให้ Claude")'
      );
    } catch (e) {
      setStatus('ผิดพลาด: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [busy, connected, obd]);

  const readCells = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    setShareMsg(null);
    try {
      setStatus('ตั้งค่าโหมด 29-bit…');
      await ahInit(obd);
      setStatus('อ่านแรงดันเซลล์ 72 ค่า…');
      const { raw, decoded } = await ahRead(obd, ACCORD_CELLS_COMMAND);
      rawRef.current.push(`[เซลล์ 72] ${ACCORD_CELLS_COMMAND.reqHeader} 22${ACCORD_CELLS_COMMAND.pid}\n  raw: ${raw || '(no data)'}`);
      setRawLines([...rawRef.current]);
      setCells(decoded);
      const vals = decoded.map((d) => d.value).filter((v): v is number => v !== null);
      setStatus(
        vals.length
          ? (() => {
              const lo = Math.min(...vals), hi = Math.max(...vals), d = hi - lo;
              // Rough pack-health hint from the cell spread (community rule of thumb:
              // under 20 mV healthy, over 100 mV a weak module). Not a measured SOH.
              const hint = d < 20 ? 'สมดุลดีมาก' : d < 50 ? 'ปกติ' : d < 100 ? 'เริ่มไม่สมดุล' : 'มีเซลล์อ่อน ควรตรวจ';
              return `เซลล์ที่อ่านได้ ${vals.length}/72 · min ${lo.toFixed(0)} / max ${hi.toFixed(0)} mV · ต่างกัน ${d.toFixed(0)} mV (${hint}, ประเมินคร่าวๆ)`;
            })()
          : 'ไม่มีข้อมูลเซลล์'
      );
    } catch (e) {
      setStatus('ผิดพลาด: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [busy, connected, obd]);

  const share = useCallback(async () => {
    if (uploading) return;
    setUploading(true);
    setShareMsg('กำลังอัปโหลด…');
    const text =
      '=== NaviDash Accord Hybrid read (29-bit) ===\n' +
      `time: ${new Date().toISOString()}\napp: v${__APP_VERSION__}\n\n` +
      'DECODED:\n' +
      rows.map((r) => `  [${r.group}] ${r.name}: ${fmt(r.value)} ${unitLabel(r.unit)}`).join('\n') +
      (cells.length
        ? '\n  cells: ' + cells.map((c) => (c.value === null ? '-' : c.value.toFixed(0))).join(',')
        : '') +
      '\n\nCAP HISTORY (date cap Ah / ratio / soc):\n' +
      (loadCapHistory()
        .slice(-60)
        .map((e) => `  ${e.d} ${e.cap ?? '-'} / ${e.ratio ?? '-'} / ${e.soc ?? '-'}`)
        .join('\n') || '  (none)') +
      '\n\nRAW:\n' +
      rawRef.current.join('\n');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(text, `navidash-accord-${stamp}.txt`);
    setShareMsg(
      res.ok && res.url
        ? `📤 ส่งลิงก์นี้ให้ Claude: ${res.url}`
        : `✗ อัปโหลดไม่สำเร็จ: ${res.error ?? 'unknown'}`
    );
    setUploading(false);
  }, [uploading, rows, cells]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex flex-col gap-3 overflow-y-auto bg-black/95 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BatteryCharging className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">อ่านค่า Accord Hybrid</span>
          <span className="text-xs text-zinc-500">· 29-bit (18DA01F1)</span>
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

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => void readMain()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          อ่านค่าหลัก
        </button>
        <button
          onClick={() => void readCells()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-accent/40 bg-accent/15 px-4 text-sm font-medium text-accent-soft active:bg-accent/25 disabled:opacity-40"
        >
          <Grid3x3 className="h-4 w-4" />
          อ่านเซลล์ 72
        </button>
        <button
          onClick={() => void share()}
          disabled={uploading || (rows.length === 0 && cells.length === 0)}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 text-sm font-medium text-sky-300 active:bg-sky-500/25 disabled:opacity-40"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
          ส่งล็อกให้ Claude
        </button>
      </div>

      {status && <div className="text-xs text-zinc-400">{status}</div>}
      {shareMsg && (
        <div className="break-all rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 font-mono text-[11px] text-sky-200">
          {shareMsg}
        </div>
      )}

      {/* Named values */}
      {rows.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {rows.map((r) => (
            <div
              key={r.group + r.id}
              className={`rounded-xl border px-3 py-2 ${
                r.value === null
                  ? 'border-zinc-800 bg-zinc-900/60'
                  : 'border-zinc-700 bg-zinc-900'
              }`}
            >
              <div className="truncate text-[11px] text-zinc-500">{r.name}</div>
              <div
                className={`font-mono text-lg font-bold tabular-nums ${
                  r.value === null ? 'text-zinc-600' : 'text-zinc-100'
                }`}
              >
                {fmt(r.value)}
                <span className="ml-1 text-xs font-normal text-zinc-500">{unitLabel(r.unit)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 72 cell voltages */}
      {cells.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 text-xs font-semibold text-zinc-400">แรงดันเซลล์ 72 ค่า (mV)</div>
          <div className="grid grid-cols-4 gap-1 sm:grid-cols-6">
            {cells.map((c, i) => (
              <div key={c.id} className="rounded border border-zinc-800 px-1.5 py-1 text-center">
                <div className="text-[9px] text-zinc-600">A{i + 1}</div>
                <div className="font-mono text-xs tabular-nums text-zinc-200">
                  {c.value === null ? '—' : c.value.toFixed(0)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Raw hex — always visible so it can be photographed if upload fails */}
      {rawLines.length > 0 && (
        <details className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3" open>
          <summary className="cursor-pointer text-xs font-semibold text-zinc-400">
            RAW hex (ถ้าอัปโหลดไม่ได้ ถ่ายรูปตรงนี้ให้ Claude)
          </summary>
          <pre className="mt-2 max-h-56 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-snug text-zinc-300">
            {rawLines.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
