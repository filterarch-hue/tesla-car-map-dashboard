/**
 * Parse ELM327 "monitor all" (ATMA) output into a frequency table of CAN IDs,
 * and label the ones we recognise on the Honda Accord 2018+ i-MMD platform.
 *
 * IDs below are from commaai/opendbc (honda bosch 2018 / _honda_common), which
 * covers the 10th-gen Accord Hybrid. Keys are the hex arbitration IDs with any
 * leading zeros stripped, so they match what the ELM327 prints regardless of
 * zero-padding. These are broadcast frames on the car's internal bus — whether
 * they reach the OBD port depends on how the gateway bridges the buses.
 */

export interface SniffedId {
  /** CAN arbitration ID as printed by the ELM327 (hex, upper-case). */
  id: string;
  /** How many frames with this ID were captured in the window. */
  count: number;
  /** Most recent data bytes seen for this ID (space-separated hex). */
  sample: string;
  /** Human label if the ID is known, else undefined. */
  label?: string;
}

/** hex ID (leading zeros stripped) -> what the message carries. */
const KNOWN_IDS: Record<string, string> = {
  '158': 'ENGINE_DATA — รอบ/ความเร็ว/odometer',
  '17C': 'POWERTRAIN_DATA — RPM/คันเร่ง/เบรก',
  '130': 'GAS_PEDAL_2 — แรงบิดเครื่อง/คันเร่ง',
  '13C': 'GAS_PEDAL — คันเร่ง',
  '1D0': 'WHEEL_SPEEDS — ความเร็ว 4 ล้อ',
  '255': 'ROUGH_WHEEL_SPEED — ความเร็วล้อ (หยาบ)',
  '1A4': 'VSA_STATUS — เบรก/ระบบทรงตัว',
  '1EA': 'VEHICLE_DYNAMICS — แรง G ข้าง/หน้า-หลัง',
  '1BE': 'BRAKE_MODULE — เหยียบเบรก',
  '184': 'HYBRID_BRAKE_ERROR — error เบรกไฮบริด',
  '18F': 'STEER_STATUS — มุม/แรงพวงมาลัย',
  '1AB': 'STEER_MOTOR_TORQUE — แรงบิดมอเตอร์พวงมาลัย',
  '0E4': 'STEERING_CONTROL — สั่งคุมพวงมาลัย',
  '094': 'KINEMATICS — แรง G',
  '305': 'SEATBELT_STATUS — เข็มขัดนิรภัย',
  '309': 'CAR_SPEED — ความเร็ว/สถานะล็อกประตู',
  '324': 'CRUISE — Cruise/น้ำมันทริป',
  '326': 'SCM_FEEDBACK — ประตูคนขับ/ไฟถอย/เบรกมือ/ไฟเลี้ยว',
  '296': 'SCM_BUTTONS — ปุ่ม Cruise',
  '405': 'DOORS_STATUS — ประตู 4 บาน + ฝาท้าย',
  '516': 'ODOMETER — เลขไมล์รวม',
  '221': 'ECON_STATUS — โหมด ECON/ขับขี่',
  '1C2': 'EPB_STATUS — เบรกมือไฟฟ้า',
  '30C': 'ACC_HUD — ACC/Cruise HUD',
  '39F': 'RADAR_HUD — ระยะรถคันหน้า',
  '374': 'STALK_STATUS — ไฟหน้า/ที่ปัดน้ำฝน',
  '37B': 'STALK_STATUS_2 — ไฟสูง/ต่ำ',
  '35E': 'CAMERA_MESSAGES — ป้ายจำกัดความเร็ว/ไฟสูงออโต้',
  '240': 'LEFT_LANE_LINE_1 — เส้นเลนซ้าย',
  '243': 'RIGHT_LANE_LINE_1 — เส้นเลนขวา',
};

/** Normalise an ID for lookup: upper-case, strip leading zeros (keep one). */
function normId(id: string): string {
  const u = id.toUpperCase().replace(/[^0-9A-F]/g, '');
  const stripped = u.replace(/^0+/, '');
  return stripped || '0';
}

/** Label for a captured ID, or undefined if we don't recognise it. */
export function knownIdLabel(id: string): string | undefined {
  return KNOWN_IDS[normId(id)] || undefined;
}

/** Lines the ELM327 emits that are status, not frames. */
const STATUS_LINE = /^(OK|STOPPED|SEARCHING|BUFFER\s*FULL|CAN\s*ERROR|NO\s*DATA|UNABLE|BUS\s*INIT|ERR|\?|>|AT)/i;

/**
 * Turn raw ATMA text into a per-ID frequency table, busiest first. Each non-empty
 * line is expected as `<ID> <byte> <byte> …`; the first token is the ID.
 */
export function parseSniff(raw: string): SniffedId[] {
  const map = new Map<string, { count: number; sample: string }>();
  for (const line of raw.split(/[\r\n]+/)) {
    const t = line.trim();
    if (!t || STATUS_LINE.test(t) || t.startsWith(';')) continue;
    // Mode 01 replies to the app's own probe (41 xx …) are not bus traffic.
    if (/^41\s+[0-9A-F]{2}\s/i.test(t)) continue;
    const toks = t.split(/\s+/).filter(Boolean);
    if (toks.length < 2) continue;
    const id = toks[0].toUpperCase();
    // IDs are hex (3 digits for 11-bit, up to 8 for 29-bit). Reject junk.
    if (!/^[0-9A-F]{2,8}$/.test(id)) continue;
    const data = toks.slice(1).join(' ');
    const prev = map.get(id);
    if (prev) {
      prev.count += 1;
      prev.sample = data;
    } else {
      map.set(id, { count: 1, sample: data });
    }
  }
  return [...map.entries()]
    .map(([id, v]) => ({ id, count: v.count, sample: v.sample, label: knownIdLabel(id) }))
    .sort((a, b) => b.count - a.count);
}
