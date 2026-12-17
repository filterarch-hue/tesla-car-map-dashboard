import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, ScanLine, UploadCloud, Square } from 'lucide-react';
import type { ObdApi } from '../hooks/useObd';
import { runFullScan } from '../lib/fullScan';
import { uploadLog } from '../lib/logshare';

interface FullScanPanelProps {
  obd: ObdApi;
  onClose: () => void;
}

/** One button: battery + cells, standard PIDs and CAN sniff merged into one shareable log. */
export default function FullScanPanel({ obd, onClose }: FullScanPanelProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('กดสแกนทั้งหมดตอนรถติดเครื่อง (ใช้เวลาราว 1 นาที)');
  const [summary, setSummary] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const stopRef = useRef(false);
  const connected = obd.isConnected();

  useEffect(() => {
    obd.pausePolling();
    return () => {
      stopRef.current = true;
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

  const run = useCallback(async () => {
    if (busy || !connected) return;
    setBusy(true);
    stopRef.current = false;
    setShareMsg(null);
    setSummary([]);
    setText('');
    try {
      const res = await runFullScan(obd, setStatus, () => stopRef.current);
      setText(res.text);
      setSummary(res.summary);
      setStatus('สแกนเสร็จ ✓ กด "ส่งล็อกให้ Claude" ได้เลย');
    } catch (e) {
      setStatus('ผิดพลาด: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [busy, connected, obd]);

  const share = useCallback(async () => {
    if (uploading || !text) return;
    setUploading(true);
    setShareMsg('กำลังอัปโหลด…');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(text, `navidash-fullscan-${stamp}.txt`);
    setShareMsg(
      res.ok && res.url ? `📤 ส่งลิงก์นี้ให้ Claude: ${res.url}` : `✗ อัปโหลดไม่สำเร็จ: ${res.error ?? 'unknown'}`
    );
    setUploading(false);
  }, [uploading, text]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-[60] flex flex-col gap-3 overflow-y-auto bg-black/95 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ScanLine className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">สแกนทั้งหมด</span>
          <span className="text-xs text-zinc-500">· แบต + เซลล์ · PID มาตรฐาน · ดักฟัง CAN</span>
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
          onClick={() => void run()}
          disabled={!connected || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-sm font-semibold text-amber-300 active:bg-amber-500/25 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
          สแกนทั้งหมด
        </button>
        {busy && (
          <button
            onClick={() => (stopRef.current = true)}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-600 bg-zinc-800 px-4 text-sm text-zinc-200 active:bg-zinc-700"
          >
            <Square className="h-4 w-4" />
            หยุด
          </button>
        )}
        <button
          onClick={() => void share()}
          disabled={uploading || !text || busy}
          className="flex min-h-touch items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 text-sm font-medium text-sky-300 active:bg-sky-500/25 disabled:opacity-40"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
          ส่งล็อกให้ Claude
        </button>
      </div>

      <div className="text-sm text-zinc-300">{status}</div>
      {shareMsg && <div className="break-all text-sm text-sky-300">{shareMsg}</div>}
      {summary.length > 0 && (
        <ul className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-sm text-zinc-200">
          {summary.map((s) => (
            <li key={s}>• {s}</li>
          ))}
        </ul>
      )}
      {text && (
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-xl bg-zinc-950 p-3 text-[11px] leading-snug text-zinc-400">
          {text.split('\n=== RAW ===')[0]}
        </pre>
      )}
    </div>
  );
}
