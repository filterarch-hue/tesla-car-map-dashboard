import { useEffect, useState } from 'react';
import {
  X,
  Play,
  Square,
  Trash2,
  Download,
  ScanLine,
  AlertTriangle,
  Radar,
  Loader2,
  Terminal,
  UploadCloud,
  BatteryCharging,
  Radio,
  Gauge,
} from 'lucide-react';
import type { Mode22Api } from '../hooks/useMode22';
import type { ObdApi } from '../hooks/useObd';
import { hexToAscii, rowsToCsv } from '../lib/mode22';
import { uploadLog } from '../lib/logshare';
import RawTerminalPanel from './RawTerminalPanel';
import AccordReaderPanel from './AccordReaderPanel';
import CanSniffPanel from './CanSniffPanel';
import StdPidPanel from './StdPidPanel';
import FullScanPanel from './FullScanPanel';

interface Mode22PanelProps {
  m22: Mode22Api;
  obd: ObdApi;
  onClose: () => void;
}

/** Group a long hex string into space-separated bytes for readability. */
function groupHex(hex: string): string {
  return hex.replace(/(.{2})/g, '$1 ').trim();
}

function Field({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  width = 'w-24',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  placeholder?: string;
  width?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wide text-zinc-500">
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.trim().toUpperCase())}
        disabled={disabled}
        placeholder={placeholder}
        spellCheck={false}
        className={`${width} rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-sm text-zinc-100 outline-none focus:border-accent/60 disabled:opacity-50`}
      />
    </label>
  );
}

/**
 * Full-screen UDS Service 22 scanner for Honda hybrid ECUs: set the target
 * header/filter + DID range, sweep, watch responding DIDs change live, and
 * export every non-7F answer (with timestamps) to CSV.
 */
export default function Mode22Panel({ m22, obd, onClose }: Mode22PanelProps) {
  const {
    state,
    error,
    config,
    setConfig,
    live,
    rows,
    progress,
    counts,
    ecus,
    ecuScanning,
    findEcus,
    start,
    stop,
    clear,
    saveCsv,
    lastSave,
  } = m22;
  const scanning = state === 'scanning' || state === 'configuring';
  const busy = scanning || ecuScanning;
  const connected = obd.isConnected();
  const [rawOpen, setRawOpen] = useState(false);
  const [accordOpen, setAccordOpen] = useState(false);
  const [sniffOpen, setSniffOpen] = useState(false);
  const [stdOpen, setStdOpen] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  /** Build a plain-text report of the current scan state + CSV. */
  const buildReport = (): string => {
    const lines: string[] = [];
    lines.push('=== NaviDash Mode 22 log ===');
    lines.push(`time: ${new Date().toISOString()}`);
    lines.push(`app: v${__APP_VERSION__}`);
    lines.push(
      `config: header=${config.header} filter=${config.respFilter || '(any)'} ` +
        `did=${config.startDid}..${config.endDid} delay=${config.perDidDelayMs}ms loop=${config.loop}`
    );
    lines.push(`counts: data=${counts.data}  7F=${counts.nak}  none=${counts.none}`);
    lines.push('');
    lines.push('find-ECU (22F190 -> 7E0..7E7):');
    if (ecus.length === 0) {
      lines.push('  (not run)');
    } else {
      for (const e of ecus) {
        lines.push(`  ${e.header}: ${e.kind}${e.info ? ' ' + e.info : ''}`);
      }
    }
    lines.push('');
    lines.push(`responders (non-7F): ${live.length}`);
    for (const e of live) {
      lines.push(
        `  ${e.did}  ${e.bytes}B  x${e.changes}  ${e.data}  "${hexToAscii(e.data)}"`
      );
    }
    lines.push('');
    lines.push(`CSV rows: ${rows.length}`);
    if (rows.length > 0) {
      lines.push(rowsToCsv(rows).trimEnd());
    }
    return lines.join('\n');
  };

  const shareLog = async () => {
    if (uploading) return;
    setUploading(true);
    setShareMsg('กำลังอัปโหลดล็อก…');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const res = await uploadLog(buildReport(), `navidash-mode22-${stamp}.txt`);
    setShareMsg(
      res.ok && res.url
        ? `📤 อัปโหลดแล้ว — ส่งลิงก์นี้ให้ Claude: ${res.url}`
        : `✗ อัปโหลดไม่สำเร็จ: ${res.error ?? 'unknown'}`
    );
    setUploading(false);
  };

  // Tick while scanning so the "changed" flash fades even without new data.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!scanning) return;
    const id = setInterval(() => setNow(Date.now()), 400);
    return () => clearInterval(id);
  }, [scanning]);

  const pct =
    progress.total > 0 ? Math.round((progress.index / progress.total) * 100) : 0;

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex flex-col gap-3 overflow-y-auto bg-black/95 p-4 backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ScanLine className="h-5 w-5 text-accent-soft" />
          <span className="text-lg font-semibold text-zinc-100">
            OBD Mode 22 · Honda Hybrid
          </span>
          <span
            className={`text-sm ${
              state === 'scanning'
                ? 'text-emerald-400'
                : state === 'error'
                ? 'text-red-400'
                : 'text-zinc-400'
            }`}
          >
            ·{' '}
            {state === 'scanning'
              ? `กำลังสแกน (รอบ ${progress.pass})`
              : state === 'configuring'
              ? 'ตั้งค่า ECU…'
              : state === 'error'
              ? 'ผิดพลาด'
              : 'พร้อม'}
          </span>
        </div>
        <button
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-zinc-800"
          aria-label="ปิด"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {/* Not-connected / error banners */}
      {!connected && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          ยังไม่ได้เชื่อมต่อ OBD — เปิดหน้า OBD แล้วเชื่อมต่อ dongle ก่อนเริ่มสแกน
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      {lastSave && (
        <div className="truncate rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 font-mono text-[11px] text-zinc-400">
          {lastSave}
        </div>
      )}
      {shareMsg && (
        <div className="break-all rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 font-mono text-[11px] text-sky-200">
          {shareMsg}
        </div>
      )}

      {/* Config + controls */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
        <Field
          label="Header (ATSH)"
          value={config.header}
          onChange={(v) => setConfig({ header: v })}
          disabled={scanning}
          placeholder="7E4"
          width="w-20"
        />
        <Field
          label="Filter (ATCRA)"
          value={config.respFilter}
          onChange={(v) => setConfig({ respFilter: v })}
          disabled={scanning}
          placeholder="7EC"
          width="w-20"
        />
        <Field
          label="DID เริ่ม"
          value={config.startDid}
          onChange={(v) => setConfig({ startDid: v })}
          disabled={scanning}
          placeholder="1000"
          width="w-20"
        />
        <Field
          label="DID จบ"
          value={config.endDid}
          onChange={(v) => setConfig({ endDid: v })}
          disabled={scanning}
          placeholder="10FF"
          width="w-20"
        />
        <Field
          label="หน่วง (ms)"
          value={String(config.perDidDelayMs)}
          onChange={(v) => setConfig({ perDidDelayMs: Math.max(0, Number(v) || 0) })}
          disabled={busy}
          placeholder="25"
          width="w-16"
        />

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-wide text-zinc-500">วนรอบ</span>
          <input
            type="checkbox"
            checked={config.loop}
            onChange={(e) => setConfig({ loop: e.target.checked })}
            disabled={busy}
            className="h-9 w-9 accent-emerald-500 disabled:opacity-50"
          />
        </label>

        <div className="ml-auto flex flex-wrap gap-2">
          <button
            onClick={() => setRawOpen(true)}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-100 active:bg-zinc-800 disabled:opacity-40"
            title="ยิงคำสั่ง ELM/OBD ดิบ + วินิจฉัยอัตโนมัติ"
          >
            <Terminal className="h-4 w-4" />
            Terminal
          </button>
          <button
            onClick={() => setFullOpen(true)}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-sm font-semibold text-amber-300 active:bg-amber-500/25 disabled:opacity-40"
            title="กดครั้งเดียว: แบต + เซลล์ 72, PID มาตรฐาน, ดักฟัง CAN รวมเป็นล็อกเดียว"
          >
            <ScanLine className="h-4 w-4" />
            สแกนทั้งหมด
          </button>
          <button
            onClick={() => setAccordOpen(true)}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
            title="อ่านค่าที่รู้จักของ Accord Hybrid ผ่าน 29-bit (18DA01F1)"
          >
            <BatteryCharging className="h-4 w-4" />
            Accord Hybrid
          </button>
          <button
            onClick={() => setStdOpen(true)}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
            title="สแกน + อ่าน PID มาตรฐาน OBD-II (29-bit ถาม-ตอบ)"
          >
            <Gauge className="h-4 w-4" />
            PID มาตรฐาน
          </button>
          <button
            onClick={() => setSniffOpen(true)}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 px-4 text-sm font-semibold text-fuchsia-300 active:bg-fuchsia-500/25 disabled:opacity-40"
            title="ดักฟัง CAN broadcast (ATMA) เพื่อดูว่าพอร์ต OBD ปล่อย ID ไหนบ้าง"
          >
            <Radio className="h-4 w-4" />
            ดักฟัง CAN
          </button>
          <button
            onClick={() => void findEcus()}
            disabled={!connected || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-accent/40 bg-accent/15 px-4 text-sm font-medium text-accent-soft active:bg-accent/25 disabled:opacity-40"
            title="ส่ง 22 F190 ไปที่ 7E0–7E7 เพื่อหาว่ามีกล่องที่ที่อยู่ไหน"
          >
            {ecuScanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Radar className="h-4 w-4" />
            )}
            หาที่อยู่กล่อง
          </button>
          {scanning ? (
            <button
              onClick={() => void stop()}
              className="flex min-h-touch items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-4 text-sm font-medium text-red-300 active:bg-red-500/25"
            >
              <Square className="h-4 w-4" />
              หยุด
            </button>
          ) : (
            <button
              onClick={start}
              disabled={!connected || ecuScanning}
              className="flex min-h-touch items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-medium text-emerald-300 active:bg-emerald-500/25 disabled:opacity-40"
            >
              <Play className="h-4 w-4" />
              เริ่มสแกน
            </button>
          )}
          <button
            onClick={() => void saveCsv()}
            disabled={rows.length === 0}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-100 active:bg-zinc-800 disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            บันทึก CSV ({rows.length})
          </button>
          <button
            onClick={() => void shareLog()}
            disabled={uploading || busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 text-sm font-medium text-sky-300 active:bg-sky-500/25 disabled:opacity-40"
            title="อัปโหลดผลสแกน + CSV แล้วได้ลิงก์สั้นไว้ส่งให้ Claude อ่าน"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UploadCloud className="h-4 w-4" />
            )}
            ส่งล็อกให้ Claude
          </button>
          <button
            onClick={clear}
            disabled={busy}
            className="flex min-h-touch items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-sm font-medium text-zinc-300 active:bg-zinc-800 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
            ล้าง
          </button>
        </div>
      </div>

      {/* ECU-address finder results (7E0..7E7) */}
      {(ecuScanning || ecus.length > 0) && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 text-xs font-semibold text-zinc-400">
            หาที่อยู่กล่อง (22 F190 → 7E0–7E7)
            {ecuScanning ? ' · กำลังค้นหา…' : ''}
          </div>
          <div className="flex flex-wrap gap-2">
            {ecus.map((e) => {
              const tone =
                e.kind === 'positive'
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : e.kind === 'negative'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-500';
              const label =
                e.kind === 'positive'
                  ? 'มีกล่อง'
                  : e.kind === 'negative'
                  ? `7F${e.info ? ' ' + e.info : ''}`
                  : 'ไม่ตอบ';
              return (
                <div
                  key={e.header}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-xs ${tone}`}
                  title={e.kind === 'positive' && e.info ? `data: ${e.info}` : ''}
                >
                  {e.header} · {label}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Progress */}
      {scanning && (
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-accent-soft transition-[width] duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono tabular-nums">
            DID {progress.current} · {progress.index}/{progress.total}
          </span>
        </div>
      )}

      {/* Reply tally — tells you at a glance if an ECU lives at this header */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2">
          <div className="text-xs text-emerald-300/80">ได้ข้อมูล</div>
          <div className="text-xl font-bold tabular-nums text-emerald-300">{counts.data}</div>
        </div>
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
          <div className="text-xs text-amber-300/80">ได้ 7F</div>
          <div className="text-xl font-bold tabular-nums text-amber-300">{counts.nak}</div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2">
          <div className="text-xs text-zinc-500">ไม่ตอบ</div>
          <div className="text-xl font-bold tabular-nums text-zinc-300">{counts.none}</div>
        </div>
      </div>

      {/* Live responders */}
      <div className="flex shrink-0 flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
        <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-400">
          <span>DID ที่ตอบ (ไม่ใช่ 7F) — {live.length} รายการ</span>
          <span className="text-zinc-600">ค่าที่เปลี่ยนจะไฮไลต์</span>
        </div>
        <div className="no-scrollbar max-h-72 overflow-y-auto">
          {live.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-zinc-600">
              {scanning
                ? 'กำลังหา DID ที่ ECU ตอบ…'
                : 'ยังไม่มีข้อมูล — กด "เริ่มสแกน"'}
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-zinc-900 text-[10px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-3 py-1.5 font-medium">DID</th>
                  <th className="px-3 py-1.5 font-medium">ข้อมูล (hex)</th>
                  <th className="px-3 py-1.5 font-medium">ASCII</th>
                  <th className="px-3 py-1.5 text-right font-medium">ไบต์</th>
                  <th className="px-3 py-1.5 text-right font-medium">เปลี่ยน</th>
                  <th className="px-3 py-1.5 text-right font-medium">เวลา</th>
                </tr>
              </thead>
              <tbody>
                {live.map((e) => {
                  const fresh = now - e.changedAt < 1200;
                  return (
                    <tr
                      key={e.did}
                      className={`border-b border-zinc-800/50 transition-colors ${
                        fresh ? 'bg-accent/15' : ''
                      }`}
                    >
                      <td className="px-3 py-1.5 font-mono font-semibold text-accent-soft">
                        {e.did}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-zinc-200">
                        {groupHex(e.data) || '—'}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-zinc-500">
                        {hexToAscii(e.data)}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-zinc-400">
                        {e.bytes}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-zinc-400">
                        {e.changes}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-[11px] text-zinc-500">
                        {e.lastTime}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {rawOpen && <RawTerminalPanel obd={obd} onClose={() => setRawOpen(false)} />}
      {accordOpen && <AccordReaderPanel obd={obd} onClose={() => setAccordOpen(false)} />}
      {sniffOpen && <CanSniffPanel obd={obd} onClose={() => setSniffOpen(false)} />}
      {stdOpen && <StdPidPanel obd={obd} onClose={() => setStdOpen(false)} />}
      {fullOpen && <FullScanPanel obd={obd} onClose={() => setFullOpen(false)} />}
    </div>
  );
}
