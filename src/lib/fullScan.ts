/**
 * One-button "scan everything": Accord Hybrid battery + 72 cells (29-bit UDS),
 * every supported standard Mode 01 PID, then a short passive CAN sniff on both
 * 11-bit and 29-bit. Everything is merged into ONE text log for sharing.
 * Read-only: only diagnostic requests + ATMA monitor, nothing is written.
 */
import type { ObdApi } from '../hooks/useObd';
import { ACCORD_HYBRID_COMMANDS, ACCORD_CELLS_COMMAND, ahInit, ahRead, unitLabel } from './accordHybrid';
import { STD_PIDS, stdInit, scanSupported, readStdBytes, unknownPid } from './stdPids';
import { parseSniff } from './canSniff';
import { loadCapHistory } from '../hooks/useHealthMonitor';

export interface FullScanResult {
  text: string;
  summary: string[];
}

function fmt(v: number | null): string {
  if (v === null) return '—';
  const a = Math.abs(v);
  return v.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2);
}

const SNIFF_MS = 5000;

export async function runFullScan(
  obd: ObdApi,
  onStatus: (s: string) => void,
  shouldStop: () => boolean = () => false
): Promise<FullScanResult> {
  const out: string[] = [];
  const raw: string[] = [];
  const summary: string[] = [];
  const t0 = Date.now();
  out.push('=== NaviDash FULL SCAN ===');
  out.push(`time: ${new Date().toISOString()}\napp: v${__APP_VERSION__}\n`);

  // 1) Accord Hybrid battery values + cells
  try {
    onStatus('1/3 ตั้งค่า 29-bit แล้วอ่านแบตไฮบริด…');
    await ahInit(obd);
    out.push('## 1. ACCORD HYBRID (29-bit UDS)');
    let ok = 0;
    for (const cmd of ACCORD_HYBRID_COMMANDS) {
      if (shouldStop()) break;
      onStatus(`1/3 แบตไฮบริด · ${cmd.group} 22${cmd.pid}…`);
      const { raw: r, decoded } = await ahRead(obd, cmd);
      raw.push(`[${cmd.group}] ${cmd.reqHeader} 22${cmd.pid}\n  raw: ${r || '(no data)'}`);
      for (const d of decoded) {
        if (d.value !== null) ok++;
        out.push(`  [${cmd.group}] ${d.name}: ${fmt(d.value)} ${unitLabel(d.unit)}`);
      }
    }
    if (!shouldStop()) {
      onStatus('1/3 อ่านแรงดันเซลล์ 72 ก้อน…');
      const { raw: r, decoded } = await ahRead(obd, ACCORD_CELLS_COMMAND);
      raw.push(`[เซลล์ 72] ${ACCORD_CELLS_COMMAND.reqHeader} 22${ACCORD_CELLS_COMMAND.pid}\n  raw: ${r || '(no data)'}`);
      const vals = decoded.map((d) => d.value).filter((v): v is number => v !== null);
      out.push('  cells: ' + decoded.map((c) => (c.value === null ? '-' : c.value.toFixed(0))).join(','));
      if (vals.length) {
        const lo = Math.min(...vals), hi = Math.max(...vals);
        out.push(`  cells summary: ${vals.length}/72 · min ${lo} · max ${hi} · spread ${(hi - lo).toFixed(1)} mV`);
        summary.push(`เซลล์ ${vals.length}/72 ก้อน ต่างกัน ${(hi - lo).toFixed(1)} mV`);
      } else summary.push('เซลล์: ไม่มีข้อมูล');
    }
    summary.unshift(`แบตไฮบริด: อ่านได้ ${ok} ค่า`);
    out.push('\nCAP HISTORY (date cap Ah / ratio / soc):');
    out.push(
      loadCapHistory()
        .slice(-60)
        .map((e) => `  ${e.d} ${e.cap ?? '-'} / ${e.ratio ?? '-'} / ${e.soc ?? '-'}`)
        .join('\n') || '  (none)'
    );
  } catch (e) {
    out.push('  ERROR: ' + (e instanceof Error ? e.message : String(e)));
    summary.push('แบตไฮบริด: ผิดพลาด');
  }

  // 2) Standard Mode 01 PIDs (known + unknown-as-raw)
  if (!shouldStop()) {
    try {
      onStatus('2/3 สแกน PID มาตรฐานที่รถรองรับ…');
      await stdInit(obd);
      const scan = await scanSupported(obd);
      raw.push('STD SUPPORTED:\n  ' + scan.raw.join('\n  '));
      out.push(`\n## 2. STANDARD PIDs\nSUPPORTED (${scan.supported.length}): ${scan.supported.join(' ')}`);
      const known = new Set(STD_PIDS.map((p) => p.pid.toUpperCase()));
      const toRead = [
        ...STD_PIDS.filter((p) => scan.supported.includes(p.pid.toUpperCase())),
        ...scan.supported.filter((p) => !known.has(p) && !['20', '40', '60', '80'].includes(p)).map(unknownPid),
      ];
      let got = 0;
      for (const p of toRead) {
        if (shouldStop()) break;
        onStatus(`2/3 PID 01${p.pid} · ${p.name}…`);
        const resp = await obd.raw('01' + p.pid, 2500);
        const bytes = readStdBytes(p.pid, resp);
        const value = bytes ? p.decode(bytes) : null;
        const text = bytes && p.text ? p.text(bytes) : null;
        if (value !== null || text !== null) got++;
        out.push(`  01${p.pid} ${p.name}: ${text ?? `${fmt(value)} ${p.unit}`}`);
        raw.push(`01${p.pid} (${p.name}) -> ${resp || '(no data)'}`);
      }
      summary.push(`PID มาตรฐาน: อ่านได้ ${got}/${toRead.length} ค่า`);
    } catch (e) {
      out.push('  ERROR: ' + (e instanceof Error ? e.message : String(e)));
      summary.push('PID มาตรฐาน: ผิดพลาด');
    }
  }

  // 3) Passive CAN sniff, 11-bit then 29-bit
  for (const proto of ['6', '7'] as const) {
    if (shouldStop()) break;
    const label = proto === '6' ? '11-bit' : '29-bit';
    try {
      onStatus(`3/3 ดักฟัง CAN ${label} ${SNIFF_MS / 1000} วินาที…`);
      const r = await obd.monitor(SNIFF_MS, proto);
      const ids = parseSniff(r);
      out.push(`\n## 3. CAN SNIFF ${label} (${SNIFF_MS / 1000}s) · ${ids.length} IDs`);
      out.push(ids.map((p) => `  ${p.id}  x${p.count}  ${p.label ?? '(ไม่รู้จัก)'}  | ${p.sample}`).join('\n') || '  (no frames)');
      raw.push(`CAN ${label} RAW:\n${r}`);
      summary.push(`CAN ${label}: เจอ ${ids.length} ID`);
    } catch (e) {
      out.push(`\n## 3. CAN SNIFF ${label}\n  ERROR: ` + (e instanceof Error ? e.message : String(e)));
      summary.push(`CAN ${label}: ผิดพลาด`);
    }
  }

  if (shouldStop()) summary.push('หยุดก่อนครบ');
  out.push(`\nduration: ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  out.push('\n=== RAW ===\n' + raw.join('\n'));
  return { text: out.join('\n'), summary };
}
