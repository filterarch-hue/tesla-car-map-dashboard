/**
 * Standard OBD-II Mode 01 PIDs (SAE J1979), read via request/response on this
 * car's 29-bit link (ATSP7). Unlike the free-running broadcast frames (which the
 * gateway blocks from the OBD port), these answer fine — the 0100 probe showed
 * two ECUs responding. We scan the supported-PID bitmasks (0100/0120/0140) and
 * read whichever of the PIDs below the car actually supports.
 */

import type { ObdApi } from '../hooks/useObd';

export interface StdPid {
  /** PID hex, e.g. '0C'. */
  pid: string;
  /** Short id for keys. */
  id: string;
  /** Thai label. */
  name: string;
  /** Display unit. */
  unit: string;
  /** Decode the data bytes after the `41 <pid>` echo; null if not decodable. */
  decode: (b: number[]) => number | null;
  /** Optional: render a status/enum value as text (shown instead of the number). */
  text?: (b: number[]) => string | null;
}

const u8 = (b: number[], i = 0) => (b.length > i ? b[i] : null);
const u16 = (b: number[]) => (b.length > 1 ? b[0] * 256 + b[1] : null);
const pct255 = (b: number[]) => {
  const a = u8(b);
  return a === null ? null : +((a * 100) / 255).toFixed(1);
};

const FUEL_TYPE: Record<number, string> = {
  0: 'ไม่ระบุ',
  1: 'เบนซิน',
  2: 'เมทานอล',
  3: 'เอทานอล',
  4: 'ดีเซล',
  5: 'LPG',
  6: 'CNG',
  7: 'โพรเพน',
  8: 'ไฟฟ้า',
  9: 'ไบไฟเบนซิน',
  10: 'ไบไฟ CNG',
};

const OBD_STD: Record<number, string> = {
  1: 'OBD-II (CARB)',
  2: 'OBD (EPA)',
  3: 'OBD + OBD-II',
  6: 'EOBD',
  7: 'EOBD + OBD-II',
  8: 'EOBD + OBD',
  11: 'JOBD',
};

/** PID 03 fuel-system status for one bank byte. */
function fuelSysStatus(a: number | null): string | null {
  if (a === null) return null;
  switch (a) {
    case 0:
      return 'ปิดอยู่';
    case 1:
      return 'open loop (ยังไม่ถึงอุณหภูมิ)';
    case 2:
      return 'closed loop (ปกติ)';
    case 4:
      return 'open loop (ตามภาระ)';
    case 8:
      return 'open loop (มี fault)';
    case 16:
      return 'closed loop (มี fault)';
    default:
      return `0x${a.toString(16).toUpperCase()}`;
  }
}

/** Known Mode 01 PIDs we can show. Only the supported ones get read/displayed. */
export const STD_PIDS: StdPid[] = [
  {
    pid: '01',
    id: 'mil',
    name: 'ไฟ Check Engine + DTC',
    unit: '',
    decode: (b) => (u8(b) === null ? null : u8(b)! & 0x7f),
    text: (b) => {
      const a = u8(b);
      if (a === null) return null;
      return `${a & 0x80 ? '🔴 ติด' : '🟢 ดับ'} · ${a & 0x7f} รหัส`;
    },
  },
  {
    pid: '03',
    id: 'fuelsys',
    name: 'สถานะระบบเชื้อเพลิง',
    unit: '',
    decode: () => null,
    text: (b) => fuelSysStatus(u8(b)),
  },
  { pid: '04', id: 'load', name: 'ภาระเครื่องยนต์', unit: '%', decode: pct255 },
  { pid: '05', id: 'coolant', name: 'อุณหภูมิน้ำหล่อเย็น', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '06', id: 'stft', name: 'Fuel trim สั้น (B1)', unit: '%', decode: (b) => (u8(b) === null ? null : +(((u8(b)! - 128) * 100) / 128).toFixed(1)) },
  { pid: '07', id: 'ltft', name: 'Fuel trim ยาว (B1)', unit: '%', decode: (b) => (u8(b) === null ? null : +(((u8(b)! - 128) * 100) / 128).toFixed(1)) },
  { pid: '0B', id: 'map', name: 'แรงดันท่อร่วมไอดี', unit: 'kPa', decode: (b) => u8(b) },
  { pid: '0C', id: 'rpm', name: 'รอบเครื่อง', unit: 'rpm', decode: (b) => (u16(b) === null ? null : Math.round(u16(b)! / 4)) },
  { pid: '0D', id: 'speed', name: 'ความเร็วรถ', unit: 'km/h', decode: (b) => u8(b) },
  { pid: '0E', id: 'timing', name: 'องศาจุดระเบิด', unit: '°', decode: (b) => (u8(b) === null ? null : +(u8(b)! / 2 - 64).toFixed(1)) },
  { pid: '0F', id: 'iat', name: 'อุณหภูมิอากาศเข้า', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '10', id: 'maf', name: 'อัตราไหลอากาศ (MAF)', unit: 'g/s', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 100).toFixed(2)) },
  { pid: '11', id: 'throttle', name: 'ลิ้นปีกผีเสื้อ', unit: '%', decode: pct255 },
  {
    pid: '1C',
    id: 'obdStd',
    name: 'มาตรฐาน OBD',
    unit: '',
    decode: u8,
    text: (b) => {
      const a = u8(b);
      return a === null ? null : OBD_STD[a] ?? `0x${a.toString(16).toUpperCase()}`;
    },
  },
  { pid: '1F', id: 'runtime', name: 'เวลาตั้งแต่ติดเครื่อง', unit: 's', decode: u16 },
  { pid: '21', id: 'milDist', name: 'ระยะทางขณะไฟ MIL ติด', unit: 'km', decode: u16 },
  { pid: '2C', id: 'egr', name: 'EGR สั่งเปิด', unit: '%', decode: pct255 },
  { pid: '2D', id: 'egrErr', name: 'EGR error', unit: '%', decode: (b) => (u8(b) === null ? null : +(((u8(b)! - 128) * 100) / 128).toFixed(1)) },
  { pid: '2E', id: 'evap', name: 'Evap purge สั่งเปิด', unit: '%', decode: pct255 },
  { pid: '2F', id: 'fuel', name: 'ระดับน้ำมัน', unit: '%', decode: pct255 },
  { pid: '30', id: 'warmups', name: 'จำนวนวอร์มอัพหลังล้างโค้ด', unit: 'ครั้ง', decode: u8 },
  { pid: '31', id: 'distClr', name: 'ระยะทางหลังล้างโค้ด', unit: 'km', decode: u16 },
  { pid: '33', id: 'baro', name: 'ความกดอากาศ', unit: 'kPa', decode: (b) => u8(b) },
  { pid: '3C', id: 'catTemp', name: 'อุณหภูมิแคทาลิติก (B1S1)', unit: '°C', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 10 - 40).toFixed(1)) },
  { pid: '42', id: 'ecuV', name: 'แรงดันกล่อง ECU', unit: 'V', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 1000).toFixed(2)) },
  { pid: '44', id: 'lambda', name: 'อัตราส่วนผสม (λ)', unit: 'λ', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 32768).toFixed(3)) },
  { pid: '43', id: 'absLoad', name: 'ภาระสัมบูรณ์', unit: '%', decode: (b) => (u16(b) === null ? null : +((u16(b)! * 100) / 255).toFixed(1)) },
  { pid: '46', id: 'ambient', name: 'อุณหภูมิอากาศนอก', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '47', id: 'absThrB', name: 'ลิ้นปีกผีเสื้อ B', unit: '%', decode: pct255 },
  { pid: '49', id: 'accelD', name: 'คันเร่ง (ตำแหน่ง D)', unit: '%', decode: pct255 },
  { pid: '4A', id: 'accelE', name: 'คันเร่ง (ตำแหน่ง E)', unit: '%', decode: pct255 },
  {
    pid: '51',
    id: 'fuelType',
    name: 'ชนิดเชื้อเพลิง',
    unit: '',
    decode: u8,
    text: (b) => {
      const a = u8(b);
      return a === null ? null : FUEL_TYPE[a] ?? `0x${a.toString(16).toUpperCase()}`;
    },
  },
  { pid: '5B', id: 'hvLife', name: 'SOC แบตไฮบริด (PID 5B)', unit: '%', decode: pct255 },
  { pid: '5C', id: 'oilTemp', name: 'อุณหภูมิน้ำมันเครื่อง', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '5E', id: 'fuelRate', name: 'อัตราสิ้นเปลืองน้ำมัน', unit: 'L/h', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 20).toFixed(2)) },
];

/** Put the ELM327 on the car's 29-bit link for standard Mode 01 requests. */
export async function stdInit(obd: ObdApi): Promise<void> {
  await obd.raw('ATD', 1500);
  await obd.raw('ATE0', 1500);
  await obd.raw('ATSP7', 1500); // ISO 15765-4 29-bit 500k (this car answers here)
  await obd.raw('ATH0', 1500); // headers off — responses are just "41 XX …"
  await obd.raw('ATS1', 1500); // spaces on for readability
}

/** Pull the hex bytes that follow a `41<pid>` echo on one response line. */
function bytesAfterMarker(line: string, marker: string): number[] | null {
  const hex = line.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  const at = hex.indexOf(marker);
  if (at < 0) return null;
  const d = hex.slice(at + marker.length);
  const out: number[] = [];
  for (let i = 0; i + 1 < d.length; i += 2) out.push(parseInt(d.slice(i, i + 2), 16));
  return out.length ? out : null;
}

/** Decode a single PID response ("41 0C 1A F8" → bytes [0x1A,0xF8]). */
export function readStdBytes(pid: string, resp: string): number[] | null {
  if (!resp || /NO DATA|ERROR|UNABLE|SEARCHING|STOPPED|\?/i.test(resp)) return null;
  const marker = '41' + pid.toUpperCase();
  for (const line of resp.split(/[\r\n]+/)) {
    const b = bytesAfterMarker(line, marker);
    if (b) return b;
  }
  // Fallback: no line breaks (single concatenated line) — decoders use b[0]/b[1].
  return bytesAfterMarker(resp, marker);
}

/**
 * Parse a supported-PID response (0100/0120/0140) into the PID hex codes it
 * reports. `baseHex` is '00' | '20' | '40'; the 4-byte bitmask that follows maps
 * to PIDs base+1 … base+32. Multiple ECU replies are OR-ed together.
 */
export function parseSupported(baseHex: string, resp: string): string[] {
  if (!resp) return [];
  const marker = '41' + baseHex.toUpperCase();
  const hex = resp.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  const base = parseInt(baseHex, 16);
  const found = new Set<string>();
  let idx = hex.indexOf(marker);
  while (idx >= 0) {
    const d = hex.slice(idx + marker.length, idx + marker.length + 8);
    if (d.length === 8) {
      const mask = parseInt(d, 16) >>> 0;
      for (let bit = 0; bit < 32; bit++) {
        if (mask & (0x80000000 >>> bit)) {
          found.add((base + bit + 1).toString(16).toUpperCase().padStart(2, '0'));
        }
      }
    }
    idx = hex.indexOf(marker, idx + 1);
  }
  return [...found];
}

export interface StdScan {
  /** All PID hex codes the car reports as supported (across ECUs). */
  supported: string[];
  /** Raw text of each supported-PID query, for sharing. */
  raw: string[];
}

/** Query 0100/0120/0140 and union the supported-PID sets. */
export async function scanSupported(obd: ObdApi): Promise<StdScan> {
  const supported = new Set<string>();
  const raw: string[] = [];
  for (const base of ['00', '20', '40']) {
    const resp = await obd.raw('01' + base, 3500);
    raw.push(`01${base} -> ${resp || '(no data)'}`);
    for (const p of parseSupported(base, resp)) supported.add(p);
    // Stop early if this range reports no "next range" PID and returned nothing.
    if (!resp || /NO DATA|UNABLE/i.test(resp)) break;
  }
  return { supported: [...supported].sort(), raw };
}
