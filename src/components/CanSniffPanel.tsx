import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, Radio, UploadCloud } from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import { parseSniff, type SniffedId } from '../lib/canSniff';
import { uploadLog } from '../lib/logshare';

interface CanSniffPanelProps {
  obd: ObdApi;
  onClose: () => void;
}

const DURATIONS = [3, 5, 10] as const;
const PROTOCOLS = [
  { v: '6' as const, label: '11-bit' },
  { v: '7' as const, label: '29-bit' },
];

/**
 * Passive CAN-bus sniffer: runs ELM327 "monitor all" (ATMA) for a few seconds
 * and shows which arbitration IDs the OBD port actually sees, labelling the ones
 * known from opendbc's Honda i-MMD map. This tells us which broadcast signals
 * (RPM, wheel speeds, doors, steering, ADAS…) are reachable without extra
 * hardware. Read-only — it never transmits onto the bus.
 */
export default function CanSniffPanel({ obd, onClose }: CanSniffPanelProps) {
  const [ids, setIds] = useState<SniffedId[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [secs, setSecs] = useState<(typeof DURATIONS)[number]>(5);
  const [proto, setProto] = useState<'6' | '7'>('6');
  const [uploading, setUploading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const connected = obd.isConnected();
  const rawRef = useRef<string>('');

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

  const sniff = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    setShareMsg(null);
    setIds([]);
    try {
      setStatus(`ดักฟัง CAN ${secs} วินาที (${proto === '6' ? '11-bit' : '29-bit'})…`);
      const raw = await obd.monitor(secs * 1000, proto);
      rawRef.current = raw;
      const parsed = parseSniff(raw);
      setIds(parsed);
      const known = parsed.filter((p) => p.label).length;
      setStatus(
        parsed.length
          ? `เจอ ${parsed.length} ID (รู้จัก ${known}) — กด "ส่งล็อกให้ Claude" เพื่อให้ผมช่วยดู`
          : 'ไม่เจอเฟรมเลย — พอร์ต OBD อาจไม่ปล่อย broadcast (ลองอีกครั้ง/ตอนเครื่องติด) แล้วส่งล็อกให้ Claude'
      );
    } catch (e) {
      setStatus('ผิดพลาด: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [busy, connected, obd, secs, proto]);

  const share = useCallback(async () => {
    if (uploading) return;
    setUploading(true);
    setShareMsg('กำลังอัปโหลด…');
    const text =
      '=== NaviDash CAN sniff (ATMA) ===\n' +
      `time: ${new Date().toISOString()}\napp: v${__APP_VERSION__}\nwindow: ${secs}s · proto ${proto === '6' ? '11-bit' : '29-bit'}\n\n` +
      `PARSED IDs (${ids.length}):\n` +
      ids
        .map(
          (p) =>
            `  ${p.id}  x${p.count}  ${p.label ?? '(ไม่รู้จัก)'}  | ${p.sample}`
        )
        .join('\n') +
      '\n\nRAW:\n' +
      rawRef.current;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(text, `navidash-cansniff-${stamp}.txt`);
    setShareMsg(
      res.ok && res.url
        ? `📤 ส่งลิงก์นี้ให้ Claude: ${res.url}`
        : `✗ อัปโหลดไม่สำเร็จ: ${res.error ?? 'unknown'}`
    );
    setUploading(false);
  }, [uploading, ids, secs, proto]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex flex-col gap-3 overflow-y-auto bg-black/95 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Radio className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">ดักฟัง CAN (ATMA)</span>
          <span className="text-xs text-zinc-500">· อ่านอย่างเดียว ไม่ส่งสัญญาณ</span>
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

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-xl border border-zinc-700">
          {DURATIONS.map((d) => (
            <button
              key={d}
              onClick={() => setSecs(d)}
              disabled={busy}
              className={`min-h-touch px-3 text-sm font-medium disabled:opacity-40 ${
                secs === d
                  ? 'bg-accent/25 text-accent-soft'
                  : 'bg-zinc-900 text-zinc-400 active:bg-zinc-800'
              }`}
            >
              {d}s
            </button>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-xl border border-zinc-700">
          {PROTOCOLS.map((p) => (
            <button
              key={p.v}
              onClick={() => setProto(p.v)}
              disabled={busy}
              className={`min-h-touch px-3 text-sm font-medium disabled:opacity-40 ${
                proto === p.v
                  ? 'bg-fuchsia-500/25 text-fuchsia-300'
                  : 'bg-zinc-900 text-zinc-400 active:bg-zinc-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => void sniff()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
          เริ่มดักฟัง
        </button>
        <button
          onClick={() => void share()}
          disabled={uploading || ids.length === 0}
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

      {/* ID table */}
      {ids.length > 0 && (
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
          <div className="border-b border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-400">
            CAN ID ที่พอร์ต OBD มองเห็น — {ids.length} รายการ (เรียงตามความถี่)
          </div>
          <div className="no-scrollbar max-h-[60vh] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-zinc-900 text-[10px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-3 py-1.5 font-medium">ID</th>
                  <th className="px-3 py-1.5 font-medium">คือ (จาก opendbc)</th>
                  <th className="px-3 py-1.5 text-right font-medium">เฟรม</th>
                  <th className="px-3 py-1.5 font-medium">ตัวอย่างข้อมูล</th>
                </tr>
              </thead>
              <tbody>
                {ids.map((p) => (
                  <tr
                    key={p.id}
                    className={`border-b border-zinc-800/50 ${
                      p.label ? 'bg-emerald-500/5' : ''
                    }`}
                  >
                    <td className="px-3 py-1.5 font-mono font-semibold text-accent-soft">
                      {p.id}
                    </td>
                    <td
                      className={`px-3 py-1.5 ${
                        p.label ? 'text-emerald-300' : 'text-zinc-600'
                      }`}
                    >
                      {p.label ?? '—'}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-zinc-400">
                      {p.count}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-zinc-500">
                      {p.sample}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Raw fallback */}
      {rawRef.current && (
        <details className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-zinc-400">
            RAW ATMA (ถ้าอัปโหลดไม่ได้ ถ่ายรูปตรงนี้)
          </summary>
          <pre className="mt-2 max-h-56 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-snug text-zinc-300">
            {rawRef.current}
          </pre>
        </details>
      )}
    </div>
  );
}
