import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, Play, UploadCloud, Gauge } from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import {
  STD_PIDS,
  unknownPid,
  stdInit,
  scanSupported,
  readStdBytes,
  type StdPid,
} from '../lib/stdPids';
import { uploadLog } from '../lib/logshare';

interface StdPidPanelProps {
  obd: ObdApi;
  onClose: () => void;
}

interface Row {
  pid: StdPid;
  value: number | null;
  /** Text display for status/enum PIDs (overrides the numeric value). */
  text: string | null;
  raw: string;
}

function fmt(v: number | null): string {
  if (v === null) return '—';
  const a = Math.abs(v);
  const d = Number.isInteger(v) ? 0 : a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toFixed(d);
}

/**
 * Reads standard OBD-II Mode 01 PIDs over the car's 29-bit link. First scans the
 * supported-PID bitmasks (0100/0120/0140), then reads every known PID the car
 * reports as supported. This is the request/response path that works here (the
 * free-running CAN broadcast is gateway-blocked from the OBD port).
 */
export default function StdPidPanel({ obd, onClose }: StdPidPanelProps) {
  const [rows, setRows] = useState<Row[]>([]);
  const [supported, setSupported] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [uploading, setUploading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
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

  const read = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    setShareMsg(null);
    setRows([]);
    setSupported([]);
    rawRef.current = [];
    try {
      setStatus('ตั้งค่าโหมด 29-bit…');
      await stdInit(obd);

      setStatus('สแกน PID ที่รองรับ (0100/0120/0140)…');
      const scan = await scanSupported(obd);
      setSupported(scan.supported);
      rawRef.current.push('SUPPORTED:\n  ' + scan.raw.join('\n  '));

      // Read every known PID the car reports as supported.
      // Unknown ones are read too and shown as raw bytes (range bitmaps 20/40/60/80 skipped).
      const known = new Set(STD_PIDS.map((p) => p.pid.toUpperCase()));
      const toRead = [
        ...STD_PIDS.filter((p) => scan.supported.includes(p.pid.toUpperCase())),
        ...scan.supported
          .filter((p) => !known.has(p) && !['20', '40', '60', '80'].includes(p))
          .map(unknownPid),
      ];
      const out: Row[] = [];
      for (const p of toRead) {
        setStatus(`อ่าน 01${p.pid} · ${p.name}…`);
        const resp = await obd.raw('01' + p.pid, 2500);
        const bytes = readStdBytes(p.pid, resp);
        out.push({
          pid: p,
          value: bytes ? p.decode(bytes) : null,
          text: bytes && p.text ? p.text(bytes) : null,
          raw: resp,
        });
        rawRef.current.push(`01${p.pid} (${p.name}) -> ${resp || '(no data)'}`);
        setRows([...out]);
      }
      const got = out.filter((r) => r.value !== null || r.text !== null).length;
      setStatus(
        toRead.length === 0
          ? 'สแกนเสร็จ แต่ไม่พบ PID มาตรฐานที่เรารู้จัก — กด "ส่งล็อกให้ Claude"'
          : `อ่านได้ ${got}/${toRead.length} ค่า ✓ (รองรับทั้งหมด ${scan.supported.length} PID)`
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
      '=== NaviDash standard PID read (29-bit) ===\n' +
      `time: ${new Date().toISOString()}\napp: v${__APP_VERSION__}\n\n` +
      `SUPPORTED PIDs (${supported.length}): ${supported.join(' ')}\n\n` +
      'DECODED:\n' +
      rows
        .map((r) => `  01${r.pid.pid} ${r.pid.name}: ${r.text ?? `${fmt(r.value)} ${r.pid.unit}`}`)
        .join('\n') +
      '\n\nRAW:\n' +
      rawRef.current.join('\n');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(text, `navidash-stdpid-${stamp}.txt`);
    setShareMsg(
      res.ok && res.url
        ? `📤 ส่งลิงก์นี้ให้ Claude: ${res.url}`
        : `✗ อัปโหลดไม่สำเร็จ: ${res.error ?? 'unknown'}`
    );
    setUploading(false);
  }, [uploading, rows, supported]);

  // PIDs the car reports supported but we don't yet have a decoder for.
  const knownPids = new Set(STD_PIDS.map((p) => p.pid.toUpperCase()));
  const extras = supported.filter((p) => !knownPids.has(p));

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex flex-col gap-3 overflow-y-auto bg-black/95 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Gauge className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">PID มาตรฐาน (OBD-II)</span>
          <span className="text-xs text-zinc-500">· 29-bit ถาม-ตอบ</span>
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
          onClick={() => void read()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          สแกน + อ่านค่า
        </button>
        <button
          onClick={() => void share()}
          disabled={uploading || rows.length === 0}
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

      {/* Decoded values */}
      {rows.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {rows.map((r) => {
            const empty = r.value === null && r.text === null;
            return (
              <div
                key={r.pid.id}
                className={`rounded-xl border px-3 py-2 ${
                  empty ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-700 bg-zinc-900'
                }`}
              >
                <div className="truncate text-[11px] text-zinc-500">
                  {r.pid.name} <span className="text-zinc-600">· {r.pid.pid}</span>
                </div>
                {r.text !== null ? (
                  <div
                    className={`text-sm font-semibold ${empty ? 'text-zinc-600' : 'text-zinc-100'}`}
                  >
                    {r.text ?? '—'}
                  </div>
                ) : (
                  <div
                    className={`font-mono text-lg font-bold tabular-nums ${
                      r.value === null ? 'text-zinc-600' : 'text-zinc-100'
                    }`}
                  >
                    {fmt(r.value)}
                    <span className="ml-1 text-xs font-normal text-zinc-500">{r.pid.unit}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Supported PIDs the car reports that we don't decode yet */}
      {extras.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 text-xs font-semibold text-zinc-400">
            PID อื่นที่รถรองรับ (ยังไม่มีตัวถอดรหัส) — {extras.length}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {extras.map((p) => (
              <span
                key={p}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-xs text-zinc-400"
              >
                {p}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Raw fallback */}
      {rawRef.current.length > 0 && (
        <details className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3" open>
          <summary className="cursor-pointer text-xs font-semibold text-zinc-400">
            RAW (ถ้าอัปโหลดไม่ได้ ถ่ายรูปตรงนี้)
          </summary>
          <pre className="mt-2 max-h-56 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-snug text-zinc-300">
            {rawRef.current.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
