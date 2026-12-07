# NaviDash — แผนสถาปัตยกรรมสำหรับ Raspberry Pi 5 (เฟสอนาคต)

เอกสารนี้สรุปว่าจะย้าย NaviDash จากกล่อง CarlinKit (Android 13) ไป Raspberry Pi 5
ได้อย่างไร อะไรใช้ซ้ำได้ อะไรต้องทำใหม่ และ Pi 5 ปลดล็อกอะไรเพิ่ม (CAN/ADAS, กล้อง)

> สถานะ: แผนอนาคต ยังไม่เริ่มทำ — ปัจจุบันรันบน CarlinKit Android ผ่าน Capacitor

---

## 1. หลักการ: แยก 2 ชั้น

```
┌───────────────────────────────────────────────┐
│  CORE (พกพาได้ 100%)                            │
│  React + TypeScript: UI, แผนที่, Mode22,        │
│  decode (accordHybrid), opendbc parser (อนาคต)  │
├───────────────────────────────────────────────┤
│  PLATFORM / ADAPTER layer                       │
│  interfaces กลาง (ดู src/platform/)             │
│    - ObdTransport   (BLE/serial)                │
│    - AppInstaller   (OTA)                        │
│    - LogUploader    (แชร์ล็อก)                   │
│    - CarKeyEvents   (ปุ่มพวงมาลัย)              │
│    - (อนาคต) CanBus (SocketCAN)                 │
├───────────────────────────────────────────────┤
│  HOST implementation                            │
│  Android: Capacitor + Java bridges  ← ปัจจุบัน  │
│  Pi 5:    Electron/Chromium + Linux ← เป้าหมาย  │
└───────────────────────────────────────────────┘
```

**ย้ายแพลตฟอร์ม = เขียน host ชั้นล่างใหม่เท่านั้น** core กับ adapter interface ใช้ซ้ำได้

---

## 2. อะไรใช้ซ้ำได้ / ต้องทำใหม่

| ส่วน | ไฟล์ปัจจุบัน | บน Pi 5 |
|---|---|---|
| UI, แผนที่, สถานะ | `src/` ทั้งหมด (React) | ✅ ใช้ซ้ำ |
| ตรรกะ Mode 22 / decode | `src/lib/mode22.ts`, `src/lib/accordHybrid.ts` | ✅ ใช้ซ้ำ |
| อ่าน OBD (BLE) | `src/lib/obd.ts` (Capacitor BLE) | ✍️ เขียน transport ใหม่ (BlueZ/serial) |
| OTA/อัปเดต | `src/lib/ota.ts` + `MainActivity.java` | ✍️ เปลี่ยนเป็น git pull / อิมเมจ |
| แชร์ล็อก | `src/lib/logshare.ts` + `LogBridge` | ✍️ ใช้ fetch ตรง (Node ไม่มี CORS) |
| ปุ่มพวงมาลัย | `window.onCarKey` + `dispatchKeyEvent` | ✍️ อ่านจาก input event/GPIO |
| ตัวหุ้มแอป | Capacitor Android | ✍️ Electron หรือ Chromium kiosk |

---

## 3. ตัวชี้ขาดจริง: "เอาภาพขึ้นจอรถยังไง"

นี่คือข้อต่างที่สำคัญที่สุด ไม่ใช่เรื่องโค้ด:

- **CarlinKit (ปัจจุบัน):** ยิงภาพเข้า CarPlay/Android Auto ของ**จอโรงงาน** — ใช้จอเดิมได้เลย
- **Pi 5:** ยิงเข้าจอโรงงานตรงๆ **ไม่ได้** ต้องเลือกทางใดทางหนึ่ง:
  1. **จอ/หัวเครื่องมี HDMI in** → Pi ต่อ HDMI ตรง (สะอาดสุด ปลดล็อก Pi เต็มที่)
  2. **จอ aftermarket แยก** สำหรับ Pi โดยเฉพาะ
  3. Pi ทำตัวเป็น **หัวเครื่อง Android Auto** (โปรเจกต์ Crankshaft/OpenAuto) แล้วรับภาพจากมือถือ — คนละโหมดกับการโชว์ UI ของ NaviDash เอง

> ถ้ายังอยากใช้จอโรงงานเดิม → CarlinKit ยังเป็นพระเอก
> ถ้ายอมมี HDMI/จอแยก → Pi 5 ปลดล็อก CAN + กล้องได้เต็มที่

---

## 4. สิ่งที่ Pi 5 "ปลดล็อกเพิ่ม" (เหตุผลหลักที่ย้าย)

### 4.1 CAN / ADAS native
- เสียบ **CAN HAT** (เช่น Waveshare 2-CH CAN HAT, MCP2515-based) บน GPIO
- ได้ **SocketCAN (`can0`) ใน Linux** = CAN interface ชั้นหนึ่ง ไม่ต้องทำ BLE bridge อ้อม
- รัน `python-can` + **opendbc** (Honda Accord DBC) ถอดข้อความได้ตรงๆ
- อ่าน: มุมพวงมาลัย, ความเร็วล้อ, เบรก/คันเร่ง, radar lead-car, ACC/LKAS ฯลฯ

### 4.2 กล้องจริง
- **USB video capture** หรือ CSI → อ่านภาพ **360/LaneWatch** ได้จริง (OBD ทำไม่ได้)
- แสดงภาพกล้องถอยหลัง/รอบคันใน NaviDash ได้

### 4.3 อื่นๆ
- Python + เครื่องมือ comma.ai ทั้ง ecosystem
- CPU/RAM แรงกว่า, เก็บล็อกลงดิสก์ได้สบาย

---

## 5. Bill of Materials (คร่าวๆ สำหรับเฟส Pi)

| ของ | ใช้ทำอะไร | หมายเหตุ |
|---|---|---|
| Raspberry Pi 5 (4/8GB) | คอมหลัก | |
| microSD / NVMe HAT | เก็บ OS/แอป | NVMe ลื่นกว่า |
| **CAN HAT** (MCP2515 หรือ 2-CH) | เข้าถึง CAN bus | หัวใจของเส้น ADAS |
| สายไป OBD ขา 6/14 หรือ tap ขั้วกล้อง | ต่อ CAN | เริ่มที่ OBD ขา 6/14 ง่ายสุด |
| **UPS/Power HAT + เซนส์ไฟ ACC** | เปิด/ปิดตามกุญแจ ไม่ให้ไฟตก | สำคัญเรื่องความเสถียร |
| จอ HDMI หรือหัวเครื่อง HDMI-in | แสดงผล | ตามข้อ 3 |
| USB capture (ถ้าจะอ่านกล้อง) | ภาพกล้องรถ | ออปชัน |

---

## 6. Software stack บน Pi 5

- **OS:** Raspberry Pi OS (64-bit)
- **รันแอป:** Electron (แนะนำ — มี Node เข้าถึง serial/CAN/BLE ได้) หรือ Chromium kiosk fullscreen
- **CAN:** SocketCAN (`can0`) + `python-can` + `opendbc` (บริดจ์ค่าที่ถอดแล้วเข้าแอปผ่าน WebSocket/IPC)
- **OBD (ถ้ายังใช้ ELM327):** ต่อผ่าน USB/BT แล้วคุย serial
- **Boot:** auto-start แอปตอนบูต, ปิดนุ่มนวลตามไฟ ACC

---

## 7. เส้นทางย้าย (migration) แบบไม่เจ็บ

1. **ตอนนี้:** คุมวินัย adapter layer (ดู `src/platform/`) — ทุกอย่างที่แตะฮาร์ดแวร์อยู่หลัง interface
2. **เฟส Pi (เตรียม):** ทำ host ตัวใหม่ (Electron) + implement interface เดิมบน Linux
3. **เฟส Pi (CAN):** เพิ่ม `CanBus` adapter (SocketCAN) + opendbc parser (เป็น TS pure อยู่ใน core)
4. **เฟส Pi (กล้อง):** เพิ่ม video pipeline

เพราะ core ไม่ผูกแพลตฟอร์ม งานหลักคือเขียน host+adapter ใหม่ ไม่ใช่รื้อแอป

---

## 8. สรุปการตัดสินใจ

- **อยู่ CarlinKit ต่อ:** ง่าย ใช้จอโรงงาน แต่เพดานคือ OBD/ELM327 (ไม่มี CAN/กล้อง)
- **ย้าย Pi 5:** ลงแรง host + เรื่องจอ/ไฟ แต่ปลดล็อก CAN/ADAS/กล้องเต็มที่

> คำแนะนำ: ทำเฟส OBD/แบตให้จบบน CarlinKit ก่อน (ของที่มี) แล้วค่อยลงทุน Pi 5 เมื่อจะเอาจริงเรื่อง ADAS/กล้อง
