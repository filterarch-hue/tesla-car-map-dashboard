/**
 * Known UDS Service 0x22 PIDs for the Honda Accord Hybrid, with names + scaling,
 * so NaviDash can read *named* values instead of sweeping DIDs blindly.
 *
 * Signal definitions are derived from the OBDb project's Honda-Accord-Hybrid
 * signalset (https://github.com/OBDb/Honda-Accord-Hybrid), licensed
 * CC BY-SA 4.0 © the OBDb contributors. See src/data for the original notice.
 *
 * IMPORTANT — addressing: the Accord Hybrid's enhanced ECUs use **29-bit CAN**
 * (ISO 15765-4, 29-bit, 500 kbps), not the 11-bit 7Ex scheme. The HV battery /
 * IPU answers at request ID 18DA01F1 (response 18DAF101). That is why every
 * 11-bit (7E0–7E7) attempt returned nothing. We address it via ATCP (priority
 * byte) + ATSH (lower 3 bytes) + ATCRA (response filter).
 */

import type { ObdApi } from '../hooks/useObd';
import { stripElmStatus } from './mode22';

export interface AhSignal {
  id: string;
  name: string;
  /**
   * Bit offset per OBDb: byte 0 is the FIRST data byte AFTER the `62 <pid>` echo
   * (i.e. not counting the 3-byte service+DID response header).
   */
  bix: number;
  len: number;
  mul?: number;
  div?: number;
  add?: number;
  sign?: boolean;
  unit: string;
}

export interface AhCommand {
  /** Group label for the UI. */
  group: string;
  /** Full 29-bit request header, e.g. "18DA01F1". */
  reqHeader: string;
  /** Full 29-bit response ID to filter on, e.g. "18DAF101". Omit = accept any. */
  respFilter?: string;
  /** 4-hex DID after service 22, e.g. "202A". */
  pid: string;
  signals: AhSignal[];
}

// 72 individual cell voltages live in one block (DID 2028): A1 at bit 216,
// then +16 bits each, len 16, value = raw / 5 mV.
const CELL_SIGNALS: AhSignal[] = Array.from({ length: 72 }, (_, i) => ({
  id: `CELL_${i + 1}`,
  name: `เซลล์ A${i + 1}`,
  bix: 216 + i * 16,
  len: 16,
  div: 5,
  unit: 'millivolts',
}));

/** Curated, high-value commands for a hybrid dashboard (fast to poll). */
export const ACCORD_HYBRID_COMMANDS: AhCommand[] = [
  {
    group: 'แบตไฮบริด',
    reqHeader: '18DA01F1',
    respFilter: '18DAF101',
    pid: '202A',
    signals: [
      { id: 'SOC', name: 'SOC (สถานะประจุ)', bix: 400, len: 8, unit: 'percent' },
      { id: 'HVB_I', name: 'กระแสแบตรวม', bix: 456, len: 16, div: 50, sign: true, unit: 'amps' },
      { id: 'HVB_V', name: 'แรงดันแพ็ก', bix: 488, len: 16, div: 20, unit: 'volts' },
      { id: 'CELL_MAX_SOC', name: 'เซลล์ SOC สูงสุด', bix: 584, len: 16, div: 100, unit: 'percent' },
      { id: 'CELL_MIN_SOC', name: 'เซลล์ SOC ต่ำสุด', bix: 600, len: 16, div: 100, unit: 'percent' },
      { id: 'AAT_CAB', name: 'อุณหภูมิในห้องโดยสาร', bix: 832, len: 8, sign: true, unit: 'celsius' },
      { id: 'AAT_OUT', name: 'อุณหภูมิภายนอก', bix: 840, len: 8, sign: true, unit: 'celsius' },
      // OBDb's HVB_CAP (bix 1336) reads 0 on this car. Candidates found by comparing
      // two drives (SOC 34%/+9 A vs 40%/-27 A): these 16-bit words did not move.
      // UNCONFIRMED: 470 also appears in 2010 where OBDb calls it DC-DC temp 47.0 °C.
      { id: 'CAP_CAND', name: 'ความจุแบต (ประมาณ, ยังไม่ยืนยัน)', bix: 752, len: 16, div: 100, unit: 'ampereHours' },
      { id: 'RATIO_CAND', name: 'ค่าคงที่ 0x2710 (ยังไม่ทราบความหมาย)', bix: 1064, len: 16, div: 100, unit: 'percent' },
    ],
  },
  {
    group: 'แบตไฮบริด',
    reqHeader: '18DA01F1',
    respFilter: '18DAF101',
    pid: '202C',
    signals: [
      { id: 'MOD_1A_T', name: 'อุณหภูมิโมดูล 1A', bix: 472, len: 16, div: 10, sign: true, unit: 'celsius' },
      { id: 'MOD_3A_T', name: 'อุณหภูมิโมดูล 3A', bix: 504, len: 16, div: 10, sign: true, unit: 'celsius' },
      { id: 'ECT_1', name: 'อุณหภูมิน้ำหล่อเย็น 1', bix: 1608, len: 16, div: 10, sign: true, unit: 'celsius' },
    ],
  },
  {
    group: 'มอเตอร์/แบต',
    reqHeader: '18DBEFF1',
    pid: '2001',
    signals: [
      { id: 'MOT_INV_I', name: 'กระแส inverter มอเตอร์', bix: 48, len: 16, div: 100, sign: true, unit: 'amps' },
      { id: 'BAT_COOL_T', name: 'อุณหภูมิน้ำหล่อเย็นแบต', bix: 88, len: 8, add: -40, unit: 'celsius' },
      { id: 'BAT_MOD_PWR', name: 'กำลังไฟแบต', bix: 168, len: 16, mul: 0.016, sign: true, unit: 'kilowatts' },
      { id: 'GEN_RPM', name: 'รอบมอเตอร์เจน', bix: 184, len: 8, mul: 64, unit: 'rpm' },
      { id: 'BAT_FAN3', name: 'พัดลมแบต 3', bix: 288, len: 8, mul: 100, unit: 'rpm' },
    ],
  },
  {
    group: 'มอเตอร์/แบต',
    reqHeader: '18DBEFF1',
    pid: '2010',
    signals: [
      { id: 'HVB_I2', name: 'กระแสแบต HV', bix: 32, len: 16, div: 100, sign: true, unit: 'amps' },
      { id: 'DCDC_T', name: 'อุณหภูมิ DC-DC', bix: 104, len: 16, div: 10, sign: true, unit: 'celsius' },
    ],
  },
  {
    group: 'มอเตอร์/แบต',
    reqHeader: '18DBEFF1',
    pid: '2012',
    signals: [
      { id: 'SOC2', name: 'SOC', bix: 40, len: 8, unit: 'percent' },
      { id: 'CELL_MAX_SOC2', name: 'เซลล์ SOC สูงสุด', bix: 208, len: 16, div: 100, sign: true, unit: 'percent' },
    ],
  },
];

/** Separate heavy read: all 72 cell voltages (one big multi-frame response). */
export const ACCORD_CELLS_COMMAND: AhCommand = {
  group: 'แรงดันเซลล์',
  reqHeader: '18DA01F1',
  respFilter: '18DAF101',
  pid: '2028',
  signals: CELL_SIGNALS,
};

export interface Decoded {
  id: string;
  name: string;
  value: number | null;
  unit: string;
}

/**
 * Reassemble an ELM327 ISO-TP multi-frame reply into one clean hex payload.
 *
 * With CAF on, a long reply is printed as a length header then one line per
 * frame, each prefixed by a hex frame index: `0F6`,`0:62202A…`,`1:FFFF…`,…
 * When the box strips the CRs the lines glue together as
 * `0F60:62202A…1:FFFF…2:…`, so every chunk between colons ends with the NEXT
 * frame's index digit. We must drop those index digits — leaving them in (the
 * old bug) shifted every byte and corrupted all offsets. Single-frame replies
 * have no colons and are just cleaned. The declared length (from the header)
 * trims the ISO-TP padding (00/55/AA) off the tail.
 */
function reassembleIsoTp(s: string): string {
  const stripped = stripElmStatus(s);
  const framed = reassembleHeaderFrames(stripped);
  if (framed !== null) return framed;
  if (!stripped.includes(':')) {
    return stripped.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  }
  const parts = stripped.split(':');
  // parts[0] = <length><index0> — no data. Middle parts end with the next
  // frame's index (drop 1 char). The final part is pure data.
  let data = '';
  for (let i = 1; i < parts.length; i++) {
    let chunk = parts[i].replace(/[^0-9A-Fa-f]/g, '');
    if (i < parts.length - 1) chunk = chunk.slice(0, -1);
    data += chunk;
  }
  data = data.toUpperCase();
  // Trim to the declared total length (header minus its trailing index digit).
  const declared = parseInt(parts[0].replace(/[^0-9A-Fa-f]/g, '').slice(0, -1), 16);
  if (declared > 0 && declared * 2 < data.length) data = data.slice(0, declared * 2);
  return data;
}

/**
 * Headers-on (ATH1) output: each line is a raw CAN frame "18 DA F1 01 <PCI> …".
 * Rebuild the ISO-TP payload from First/Consecutive frames ourselves.
 * Returns null when the reply is not in this format.
 */
function reassembleHeaderFrames(s: string): string | null {
  const lines = s
    .split(/[\r\n]+/)
    .map((l) => l.replace(/[^0-9A-Fa-f]/g, '').toUpperCase())
    .filter((l) => /^18DA[0-9A-F]{4}/.test(l) && l.length >= 10);
  if (!lines.length) return null;
  let data = '';
  let declared = 0;
  for (const l of lines) {
    const body = l.slice(8);
    const type = body[0];
    if (type === '0') {
      const n = parseInt(body.slice(1, 2), 16);
      return body.slice(2, 2 + n * 2);
    }
    if (type === '1') {
      declared = parseInt(body.slice(1, 4), 16);
      data = body.slice(4);
    } else if (type === '2' && declared) {
      data += body.slice(2);
    }
  }
  if (!declared) return null;
  return data.slice(0, declared * 2);
}

/** Extract an unsigned big-endian bit field; multiplication keeps len up to 32 safe. */
function bits(bytes: number[], bix: number, len: number): number | null {
  let raw = 0;
  for (let i = 0; i < len; i++) {
    const bit = bix + i;
    const byteIdx = bit >> 3;
    if (byteIdx >= bytes.length) return null;
    const bitInByte = 7 - (bit & 7);
    raw = raw * 2 + ((bytes[byteIdx] >> bitInByte) & 1);
  }
  return raw;
}

/** Decode one command's response into named values. */
export function decodeAhCommand(resp: string, cmd: AhCommand): Decoded[] {
  const hex = reassembleIsoTp(resp);
  const marker = '62' + cmd.pid.toUpperCase();
  const at = hex.indexOf(marker);
  const bytes: number[] = [];
  if (at >= 0) {
    // OBDb bix is measured from the first byte AFTER the `62 <pid>` echo, so
    // start the byte array there (skip the 3-byte response header).
    for (let i = at + marker.length; i + 1 < hex.length; i += 2) {
      bytes.push(parseInt(hex.slice(i, i + 2), 16));
    }
  }
  return cmd.signals.map((s) => {
    let value: number | null = null;
    let unit = s.unit;
    if (bytes.length > 0) {
      let raw = bits(bytes, s.bix, s.len);
      if (raw !== null) {
        if (s.sign && raw >= 2 ** (s.len - 1)) raw -= 2 ** s.len;
        value = (raw * (s.mul ?? 1)) / (s.div ?? 1) + (s.add ?? 0);
        if (unit === 'fahrenheit') {
          value = (value - 32) / 1.8;
          unit = 'celsius';
        }
      }
    }
    return { id: s.id, name: s.name, value, unit };
  });
}

/** Short unit label for display. */
export function unitLabel(unit: string): string {
  switch (unit) {
    case 'percent':
      return '%';
    case 'volts':
      return 'V';
    case 'amps':
      return 'A';
    case 'celsius':
      return '°C';
    case 'kilowatts':
      return 'kW';
    case 'rpm':
      return 'rpm';
    case 'millivolts':
      return 'mV';
    case 'ampereHours':
      return 'Ah';
    case 'kilopascal':
      return 'kPa';
    case 'offon':
      return '';
    default:
      return unit;
  }
}

/** Put the ELM into 29-bit mode once before reading Accord Hybrid commands. */
export async function ahInit(o: ObdApi): Promise<void> {
  await o.raw('ATSP7', 3000); // ISO 15765-4, CAN 29-bit, 500 kbps
  await o.raw('ATH0', 1500); // headers off so CAF prints the reassembled payload
  await o.raw('ATCAF1', 2000); // auto ISO-TP (handles multi-frame reassembly)
}

/** Read + decode one command (sets the 29-bit header, sends 22<pid>). */
export async function ahRead(
  o: ObdApi,
  cmd: AhCommand
): Promise<{ raw: string; decoded: Decoded[] }> {
  await o.raw('ATCP' + cmd.reqHeader.slice(0, 2), 1500); // priority byte (18)
  await o.raw('ATSH' + cmd.reqHeader.slice(2), 1500); // lower 3 bytes (DA01F1)
  await o.raw(cmd.respFilter ? 'ATCRA' + cmd.respFilter : 'ATAR', 1500);
  await o.raw('ATFCSH' + cmd.reqHeader, 1500); // flow-control header for multi-frame
  let raw = '';
  try {
    raw = await o.raw('22' + cmd.pid, 6000);
  } catch {
    raw = '';
  }
  return { raw, decoded: decodeAhCommand(raw, cmd) };
}
