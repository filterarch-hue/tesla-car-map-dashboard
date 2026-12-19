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

const trim = (a: number | null) => (a === null ? null : +(((a - 128) * 100) / 128).toFixed(1));
const s16 = (b: number[]) => {
  const v = u16(b);
  return v === null ? null : v >= 32768 ? v - 65536 : v;
};
const hex = (b: number[]) => b.map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const sensorNames = ['B1S1', 'B1S2', 'B1S3', 'B1S4', 'B2S1', 'B2S2', 'B2S3', 'B2S4'];

/** Narrow-band O2 sensor (PIDs 14-1B): A/200 V, B = trim (FF = not used for trim). */
function o2Narrow(n: number): StdPid {
  return {
    pid: (0x14 + n).toString(16).toUpperCase(),
    id: 'o2v' + n,
    name: `O2 sensor ${sensorNames[n]} (แรงดัน)`,
    unit: 'V',
    decode: (b) => (u8(b) === null ? null : +(u8(b)! / 200).toFixed(3)),
    text: (b) => {
      const a = u8(b);
      if (a === null) return null;
      const t = u8(b, 1);
      return `${(a / 200).toFixed(3)} V` + (t === null || t === 0xff ? '' : ` · trim ${trim(t)}%`);
    },
  };
}
/** Wide-band O2 sensor, λ + voltage (PIDs 24-2B). */
function o2WideV(n: number): StdPid {
  return {
    pid: (0x24 + n).toString(16).toUpperCase(),
    id: 'o2wv' + n,
    name: `O2 wideband ${sensorNames[n]} (λ / แรงดัน)`,
    unit: 'λ',
    decode: (b) => (b.length < 2 ? null : +(((b[0] * 256 + b[1]) * 2) / 65536).toFixed(3)),
    text: (b) =>
      b.length < 4
        ? null
        : `λ ${(((b[0] * 256 + b[1]) * 2) / 65536).toFixed(3)} · ${(((b[2] * 256 + b[3]) * 8) / 65536).toFixed(3)} V`,
  };
}
/** Wide-band O2 sensor, λ + current (PIDs 34-3B). */
function o2WideI(n: number): StdPid {
  return {
    pid: (0x34 + n).toString(16).toUpperCase(),
    id: 'o2wi' + n,
    name: `O2 wideband ${sensorNames[n]} (λ / กระแส)`,
    unit: 'λ',
    decode: (b) => (b.length < 2 ? null : +(((b[0] * 256 + b[1]) * 2) / 65536).toFixed(3)),
    text: (b) =>
      b.length < 4
        ? null
        : `λ ${(((b[0] * 256 + b[1]) * 2) / 65536).toFixed(3)} · ${((b[2] * 256 + b[3]) / 256 - 128).toFixed(2)} mA`,
  };
}
const o2Present = (b: number[]) => {
  const a = u8(b);
  if (a === null) return null;
  const on = sensorNames.filter((_, i) => a & (1 << i));
  return on.length ? on.join(', ') : 'ไม่มี';
};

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
  { pid: '08', id: 'stft2', name: 'Fuel trim สั้น (B2)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '09', id: 'ltft2', name: 'Fuel trim ยาว (B2)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '0A', id: 'fuelP', name: 'แรงดันน้ำมันเชื้อเพลิง', unit: 'kPa', decode: (b) => (u8(b) === null ? null : u8(b)! * 3) },
  { pid: '0B', id: 'map', name: 'แรงดันท่อร่วมไอดี', unit: 'kPa', decode: (b) => u8(b) },
  { pid: '0C', id: 'rpm', name: 'รอบเครื่อง', unit: 'rpm', decode: (b) => (u16(b) === null ? null : Math.round(u16(b)! / 4)) },
  { pid: '0D', id: 'speed', name: 'ความเร็วรถ', unit: 'km/h', decode: (b) => u8(b) },
  { pid: '0E', id: 'timing', name: 'องศาจุดระเบิด', unit: '°', decode: (b) => (u8(b) === null ? null : +(u8(b)! / 2 - 64).toFixed(1)) },
  { pid: '0F', id: 'iat', name: 'อุณหภูมิอากาศเข้า', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '10', id: 'maf', name: 'อัตราไหลอากาศ (MAF)', unit: 'g/s', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 100).toFixed(2)) },
  { pid: '11', id: 'throttle', name: 'ลิ้นปีกผีเสื้อ', unit: '%', decode: pct255 },
  { pid: '12', id: 'secAir', name: 'สถานะอากาศเสริม (secondary air)', unit: '', decode: u8, text: (b) => (u8(b) === null ? null : '0x' + hex(b.slice(0, 1))) },
  { pid: '13', id: 'o2Present', name: 'O2 sensor ที่มีในรถ', unit: '', decode: u8, text: o2Present },
  ...Array.from({ length: 8 }, (_, n) => o2Narrow(n)),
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
  { pid: '1D', id: 'o2Present4', name: 'O2 sensor ที่มีในรถ (แบบ 4 แบงก์)', unit: '', decode: u8, text: (b) => (u8(b) === null ? null : '0x' + hex(b.slice(0, 1))) },
  { pid: '1E', id: 'pto', name: 'สถานะอินพุตเสริม (PTO)', unit: '', decode: u8, text: (b) => (u8(b) === null ? null : u8(b)! & 1 ? 'ทำงาน' : 'ไม่ทำงาน') },
  { pid: '1F', id: 'runtime', name: 'เวลาตั้งแต่ติดเครื่อง', unit: 's', decode: u16 },
  { pid: '21', id: 'milDist', name: 'ระยะทางขณะไฟ MIL ติด', unit: 'km', decode: u16 },
  { pid: '22', id: 'railRel', name: 'แรงดันรางหัวฉีด (เทียบสุญญากาศ)', unit: 'kPa', decode: (b) => (u16(b) === null ? null : +(u16(b)! * 0.079).toFixed(1)) },
  { pid: '23', id: 'railGauge', name: 'แรงดันรางหัวฉีด', unit: 'kPa', decode: (b) => (u16(b) === null ? null : u16(b)! * 10) },
  ...Array.from({ length: 8 }, (_, n) => o2WideV(n)),
  { pid: '2C', id: 'egr', name: 'EGR สั่งเปิด', unit: '%', decode: pct255 },
  { pid: '2D', id: 'egrErr', name: 'EGR error', unit: '%', decode: (b) => (u8(b) === null ? null : +(((u8(b)! - 128) * 100) / 128).toFixed(1)) },
  { pid: '2E', id: 'evap', name: 'Evap purge สั่งเปิด', unit: '%', decode: pct255 },
  { pid: '2F', id: 'fuel', name: 'ระดับน้ำมัน', unit: '%', decode: pct255 },
  { pid: '30', id: 'warmups', name: 'จำนวนวอร์มอัพหลังล้างโค้ด', unit: 'ครั้ง', decode: u8 },
  { pid: '31', id: 'distClr', name: 'ระยะทางหลังล้างโค้ด', unit: 'km', decode: u16 },
  { pid: '32', id: 'evapP', name: 'แรงดันไอระเหยถังน้ำมัน', unit: 'Pa', decode: (b) => (s16(b) === null ? null : +(s16(b)! / 4).toFixed(1)) },
  { pid: '33', id: 'baro', name: 'ความกดอากาศ', unit: 'kPa', decode: (b) => u8(b) },
  { pid: '3C', id: 'catTemp', name: 'อุณหภูมิแคทาลิติก (B1S1)', unit: '°C', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 10 - 40).toFixed(1)) },
  ...Array.from({ length: 8 }, (_, n) => o2WideI(n)),
  { pid: '3D', id: 'catTemp21', name: 'อุณหภูมิแคทาลิติก (B2S1)', unit: '°C', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 10 - 40).toFixed(1)) },
  { pid: '3E', id: 'catTemp12', name: 'อุณหภูมิแคทาลิติก (B1S2)', unit: '°C', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 10 - 40).toFixed(1)) },
  { pid: '3F', id: 'catTemp22', name: 'อุณหภูมิแคทาลิติก (B2S2)', unit: '°C', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 10 - 40).toFixed(1)) },
  { pid: '41', id: 'monCycle', name: 'สถานะการตรวจระบบรอบนี้', unit: '', decode: u8, text: (b) => (b.length ? hex(b.slice(0, 4)) : null) },
  { pid: '42', id: 'ecuV', name: 'แรงดันกล่อง ECU', unit: 'V', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 1000).toFixed(2)) },
  { pid: '44', id: 'lambda', name: 'อัตราส่วนผสม (λ)', unit: 'λ', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 32768).toFixed(3)) },
  { pid: '43', id: 'absLoad', name: 'ภาระสัมบูรณ์', unit: '%', decode: (b) => (u16(b) === null ? null : +((u16(b)! * 100) / 255).toFixed(1)) },
  { pid: '45', id: 'relThr', name: 'ลิ้นปีกผีเสื้อ (สัมพัทธ์)', unit: '%', decode: pct255 },
  { pid: '46', id: 'ambient', name: 'อุณหภูมิอากาศนอก', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '47', id: 'absThrB', name: 'ลิ้นปีกผีเสื้อ B', unit: '%', decode: pct255 },
  { pid: '48', id: 'absThrC', name: 'ลิ้นปีกผีเสื้อ C', unit: '%', decode: pct255 },
  { pid: '49', id: 'accelD', name: 'คันเร่ง (ตำแหน่ง D)', unit: '%', decode: pct255 },
  { pid: '4A', id: 'accelE', name: 'คันเร่ง (ตำแหน่ง E)', unit: '%', decode: pct255 },
  { pid: '4B', id: 'accelF', name: 'คันเร่ง (ตำแหน่ง F)', unit: '%', decode: pct255 },
  { pid: '4C', id: 'thrCmd', name: 'ลิ้นปีกผีเสื้อ (สั่งงาน)', unit: '%', decode: pct255 },
  { pid: '4D', id: 'milTime', name: 'เวลาขณะไฟ MIL ติด', unit: 'นาที', decode: u16 },
  { pid: '4E', id: 'clrTime', name: 'เวลาหลังล้างโค้ด', unit: 'นาที', decode: u16 },
  { pid: '4F', id: 'maxVals', name: 'ค่าสูงสุด (λ, V, mA, MAP)', unit: '', decode: u8, text: (b) => (b.length ? hex(b.slice(0, 4)) : null) },
  { pid: '50', id: 'mafMax', name: 'MAF สูงสุด', unit: 'g/s', decode: (b) => (u8(b) === null ? null : u8(b)! * 10) },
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
  { pid: '52', id: 'ethanol', name: 'สัดส่วนเอทานอล', unit: '%', decode: pct255 },
  { pid: '53', id: 'evapAbs', name: 'แรงดันไอระเหย (สัมบูรณ์)', unit: 'kPa', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 200).toFixed(2)) },
  { pid: '54', id: 'evapP2', name: 'แรงดันไอระเหยถังน้ำมัน (ช่วงกว้าง)', unit: 'Pa', decode: s16 },
  { pid: '55', id: 'o2Trim13s', name: 'O2 ตัวหลัง trim สั้น (B1/B3)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '56', id: 'o2Trim13l', name: 'O2 ตัวหลัง trim ยาว (B1/B3)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '57', id: 'o2Trim24s', name: 'O2 ตัวหลัง trim สั้น (B2/B4)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '58', id: 'o2Trim24l', name: 'O2 ตัวหลัง trim ยาว (B2/B4)', unit: '%', decode: (b) => trim(u8(b)) },
  { pid: '59', id: 'railAbs', name: 'แรงดันรางหัวฉีด (สัมบูรณ์)', unit: 'kPa', decode: (b) => (u16(b) === null ? null : u16(b)! * 10) },
  { pid: '5A', id: 'accelRel', name: 'คันเร่ง (สัมพัทธ์)', unit: '%', decode: pct255 },
  { pid: '5B', id: 'hvLife', name: 'SOC แบตไฮบริด (PID 5B)', unit: '%', decode: pct255 },
  { pid: '5C', id: 'oilTemp', name: 'อุณหภูมิน้ำมันเครื่อง', unit: '°C', decode: (b) => (u8(b) === null ? null : u8(b)! - 40) },
  { pid: '5D', id: 'injTiming', name: 'จังหวะฉีดน้ำมัน', unit: '°', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 128 - 210).toFixed(2)) },
  { pid: '5E', id: 'fuelRate', name: 'อัตราสิ้นเปลืองน้ำมัน', unit: 'L/h', decode: (b) => (u16(b) === null ? null : +(u16(b)! / 20).toFixed(2)) },
  { pid: '5F', id: 'emisReq', name: 'มาตรฐานไอเสียที่รถออกแบบ', unit: '', decode: u8, text: (b) => (u8(b) === null ? null : '0x' + hex(b.slice(0, 1))) },
  {
    pid: '66', id: 'mafAB', name: 'MAF เซ็นเซอร์ A / B', unit: 'g/s',
    decode: (b) => (b.length < 3 ? null : +((b[1] * 256 + b[2]) / 32).toFixed(2)),
    text: (b) => (b.length < 3 ? null : `A ${((b[1] * 256 + b[2]) / 32).toFixed(2)}` + (b.length >= 5 && b[0] & 2 ? ` · B ${((b[3] * 256 + b[4]) / 32).toFixed(2)}` : '') + ' g/s'),
  },
  {
    pid: '67', id: 'ectAB', name: 'อุณหภูมิน้ำหล่อเย็น เซ็นเซอร์ 1 / 2', unit: '°C',
    decode: (b) => (b.length < 2 ? null : b[1] - 40),
    text: (b) => (b.length < 2 ? null : `${b[1] - 40}` + (b.length >= 3 && b[0] & 2 ? ` / ${b[2] - 40}` : '') + ' °C'),
  },
  {
    pid: '68', id: 'iatAB', name: 'อุณหภูมิอากาศเข้า เซ็นเซอร์ 1 / 2', unit: '°C',
    decode: (b) => (b.length < 2 ? null : b[1] - 40),
    text: (b) => (b.length < 2 ? null : `${b[1] - 40}` + (b.length >= 3 && b[0] & 2 ? ` / ${b[2] - 40}` : '') + ' °C'),
  },
  {
    pid: '6C', id: 'thrActAB', name: 'มอเตอร์ลิ้นปีกผีเสื้อ (สั่ง) A / B', unit: '%',
    decode: (b) => (b.length < 2 ? null : +((b[1] * 100) / 255).toFixed(1)),
    text: (b) => (b.length < 2 ? null : `${((b[1] * 100) / 255).toFixed(1)}` + (b.length >= 3 && b[0] & 2 ? ` / ${((b[2] * 100) / 255).toFixed(1)}` : '') + ' %'),
  },
  { pid: '61', id: 'torqueDemand', name: 'แรงบิดที่คนขับต้องการ', unit: '%', decode: (b) => (u8(b) === null ? null : u8(b)! - 125) },
  { pid: '62', id: 'torqueActual', name: 'แรงบิดจริงของเครื่อง', unit: '%', decode: (b) => (u8(b) === null ? null : u8(b)! - 125) },
  { pid: '63', id: 'torqueRef', name: 'แรงบิดอ้างอิงของเครื่อง', unit: 'Nm', decode: u16 },
];

/** Generic row for a supported PID we have no decoder for: shows the raw bytes. */
export function unknownPid(pid: string): StdPid {
  return { pid, id: 'x' + pid, name: 'ยังไม่รู้จัก (ค่าดิบ)', unit: '', decode: () => null, text: (b) => (b.length ? hex(b) : null) };
}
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

/** PID 01 from every ECU that answered: lamp on if any says so, codes added up. */
export function readMonitorStatus(resp: string): { mil: boolean; dtcCount: number } | null {
  const all = (resp || '')
    .split(/[\r\n]+/)
    .map((l) => readStdBytes('01', l))
    .filter((b): b is number[] => !!b);
  if (!all.length) return null;
  return { mil: all.some((b) => (b[0] & 0x80) !== 0), dtcCount: all.reduce((n, b) => n + (b[0] & 0x7f), 0) };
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
  for (const base of ['00', '20', '40', '60']) {
    const resp = await obd.raw('01' + base, 3500);
    raw.push(`01${base} -> ${resp || '(no data)'}`);
    for (const p of parseSupported(base, resp)) supported.add(p);
    // Stop early if this range reports no "next range" PID and returned nothing.
    if (!resp || /NO DATA|UNABLE/i.test(resp)) break;
  }
  return { supported: [...supported].sort(), raw };
}
