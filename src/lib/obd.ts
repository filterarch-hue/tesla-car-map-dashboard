import {
  BleClient,
  dataViewToText,
  textToDataView,
  type ScanResult,
} from '@capacitor-community/bluetooth-le';

/**
 * ELM327-over-BLE OBD-II client for cheap Bluetooth 5.x dongles (e.g. BT-01).
 * Auto-discovers the write/notify characteristics (they vary by clone), runs
 * the ELM327 init handshake, then polls standard Mode 01 PIDs. Everything is
 * surfaced through callbacks so an on-screen debug panel can show what happens
 * — no laptop needed in the car.
 */

export interface ObdReading {
  speedKmh: number | null;
  rpm: number | null;
  coolantC: number | null;
  voltage: number | null;
}

export type ObdState =
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'init'
  | 'ready'
  | 'error';

export interface ObdStatus {
  state: ObdState;
  deviceName?: string;
  deviceId?: string;
  serviceUuid?: string;
  writeUuid?: string;
  notifyUuid?: string;
  error?: string;
}

export interface ObdDevice {
  deviceId: string;
  name: string;
}

type Emit = {
  onStatus: (s: ObdStatus) => void;
  onReading: (r: ObdReading) => void;
  onLog: (line: string) => void;
  onDevices: (d: ObdDevice[]) => void;
};

const EMPTY_READING: ObdReading = {
  speedKmh: null,
  rpm: null,
  coolantC: null,
  voltage: null,
};

/** Names that typically belong to ELM327 OBD dongles. */
const OBD_NAME_HINT = /obd|elm|vlink|v-link|viecar|konnwei|ios-?vlink|bt-?01/i;

export class ObdManager {
  private emit: Emit;
  private deviceId: string | null = null;
  private serviceUuid = '';
  private writeUuid = '';
  private notifyUuid = '';
  private buffer = '';
  private pending: ((resp: string) => void) | null = null;
  /** When set, incoming notify chunks are streamed here instead of the normal
   *  `>`-terminated request/response path. Used by ATMA monitor-all sniffing,
   *  which streams frames continuously and never emits a prompt until stopped. */
  private sniffSink: ((chunk: string) => void) | null = null;
  /** Serializes commands: the ELM327 has one request slot, and the Mode 01
   *  gauge poll and the 29-bit battery reads both call send(). Without this they
   *  can clobber each other's `pending` and cross responses (card flickers to —). */
  private busy: Promise<unknown> = Promise.resolve();
  private polling = false;
  private connected = false;
  private reading: ObdReading = { ...EMPTY_READING };
  private found = new Map<string, ObdDevice>();

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private log(line: string) {
    this.emit.onLog(line);
  }
  private status(s: Partial<ObdStatus> & { state: ObdState }) {
    this.emit.onStatus({
      deviceName: this.currentName,
      deviceId: this.deviceId ?? undefined,
      serviceUuid: this.serviceUuid,
      writeUuid: this.writeUuid,
      notifyUuid: this.notifyUuid,
      ...s,
    });
  }
  private currentName = '';

  /** Scan for BLE devices for `ms` and report OBD-looking ones. */
  async scan(ms = 6000): Promise<void> {
    try {
      await BleClient.initialize({ androidNeverForLocation: true });
      this.found.clear();
      this.emit.onDevices([]);
      this.status({ state: 'scanning' });
      this.log(`สแกน BLE ${ms / 1000}s…`);
      await BleClient.requestLEScan({ allowDuplicates: false }, (r: ScanResult) => {
        const name = r.device.name ?? r.localName ?? '';
        if (!name) return;
        const dev = { deviceId: r.device.deviceId, name };
        this.found.set(dev.deviceId, dev);
        // Surface OBD-looking devices first, then everything else.
        const list = [...this.found.values()].sort(
          (a, b) => Number(OBD_NAME_HINT.test(b.name)) - Number(OBD_NAME_HINT.test(a.name))
        );
        this.emit.onDevices(list);
      });
      await new Promise((res) => setTimeout(res, ms));
      await BleClient.stopLEScan();
      this.log(`เจอ ${this.found.size} อุปกรณ์`);
      this.status({ state: 'idle' });
    } catch (e) {
      this.fail('scan', e);
    }
  }

  async connect(device: ObdDevice): Promise<void> {
    try {
      this.currentName = device.name;
      this.status({ state: 'connecting' });
      this.log(`เชื่อมต่อ ${device.name}…`);
      // Needed when reconnecting to a remembered dongle without scanning first.
      await BleClient.initialize({ androidNeverForLocation: true });
      if (this.deviceId !== device.deviceId) {
        this.serviceUuid = '';
        this.writeUuid = '';
        this.notifyUuid = '';
      }
      this.buffer = '';
      this.pending = null;
      await BleClient.connect(
        device.deviceId,
        () => {
          this.log('อุปกรณ์ตัดการเชื่อมต่อ');
          this.polling = false;
          this.connected = false;
          this.status({ state: 'idle' });
        },
        { timeout: 12000 }
      );
      this.deviceId = device.deviceId;
      await this.discover(device.deviceId);
      await this.startNotify();
      await this.handshake();
      this.connected = true;
      this.polling = true;
      this.status({ state: 'ready' });
      this.pollLoop();
    } catch (e) {
      // Drop a half-open link so the next auto-retry starts clean.
      BleClient.disconnect(device.deviceId).catch(() => {});
      this.fail('connect', e);
    }
  }

  /** Find a service that has both a writable and a notify characteristic. */
  private async discover(id: string) {
    const services = await BleClient.getServices(id);
    this.log(`เจอ ${services.length} service`);
    for (const svc of services) {
      let write = '';
      let notify = '';
      for (const c of svc.characteristics) {
        const p = c.properties;
        if (!write && (p.write || p.writeWithoutResponse)) write = c.uuid;
        if (!notify && (p.notify || p.indicate)) notify = c.uuid;
      }
      this.log(`  ${short(svc.uuid)} → w:${short(write)} n:${short(notify)}`);
      if (write && notify && !this.writeUuid) {
        this.serviceUuid = svc.uuid;
        this.writeUuid = write;
        this.notifyUuid = notify;
      }
    }
    if (!this.writeUuid) throw new Error('ไม่พบ characteristic ที่เขียน/แจ้งเตือนได้');
    this.log(
      `ใช้ svc:${short(this.serviceUuid)} w:${short(this.writeUuid)} n:${short(
        this.notifyUuid
      )}`
    );
  }

  private async startNotify() {
    await BleClient.startNotifications(
      this.deviceId!,
      this.serviceUuid,
      this.notifyUuid,
      (value) => this.onData(dataViewToText(value))
    );
  }

  private onData(text: string) {
    // During an ATMA sniff, frames arrive without a `>` prompt — route the raw
    // stream straight to the collector and skip request/response handling.
    if (this.sniffSink) {
      this.sniffSink(text);
      return;
    }
    this.buffer += text;
    if (this.buffer.includes('>')) {
      const resp = this.buffer.replace(/>/g, '').trim();
      this.buffer = '';
      const p = this.pending;
      this.pending = null;
      p?.(resp);
    }
  }

  /**
   * Send an ELM327 command and await its `>`-terminated reply. Calls are
   * serialized through `this.busy` so only one command is in flight at a time —
   * the gauge poll and the battery reader share a single request slot.
   */
  private send(cmd: string, timeout = 2500): Promise<string> {
    const run = () =>
      new Promise<string>((resolve) => {
        const t = setTimeout(() => {
          if (this.pending) {
            this.pending = null;
            resolve('');
          }
        }, timeout);
        this.pending = (r: string) => {
          clearTimeout(t);
          resolve(r);
        };
        BleClient.write(
          this.deviceId!,
          this.serviceUuid,
          this.writeUuid,
          textToDataView(cmd + '\r')
        ).catch(() => {});
        this.log(`» ${cmd}`);
      });
    const p = this.busy.then(run, run);
    // Keep the chain alive regardless of each command's outcome.
    this.busy = p.then(
      () => undefined,
      () => undefined
    );
    return p;
  }

  private async handshake() {
    this.status({ state: 'init' });
    for (const cmd of ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']) {
      const r = await this.send(cmd, 3000);
      this.log(`« ${r || '(timeout)'}`);
      await delay(120);
    }
  }

  private async pollLoop() {
    while (this.polling) {
      await this.readOne('010D', (b) => (this.reading.speedKmh = b[0]));
      await this.readOne('010C', (b) =>
        (this.reading.rpm = Math.round((b[0] * 256 + b[1]) / 4))
      );
      await this.readOne('0105', (b) => (this.reading.coolantC = b[0] - 40));
      await this.readOne('0142', (b) =>
        (this.reading.voltage = +((b[0] * 256 + b[1]) / 1000).toFixed(1))
      );
      this.emit.onReading({ ...this.reading });
      await delay(250);
    }
  }

  private async readOne(pid: string, apply: (bytes: number[]) => void) {
    if (!this.polling) return;
    const resp = await this.send(pid);
    this.log(`« ${resp || '(no data)'}`);
    const bytes = parsePidBytes(pid, resp);
    if (bytes) apply(bytes);
  }

  async disconnect() {
    this.polling = false;
    this.connected = false;
    try {
      if (this.deviceId) await BleClient.disconnect(this.deviceId);
    } catch {
      /* ignore */
    }
    this.reading = { ...EMPTY_READING };
    this.emit.onReading({ ...this.reading });
    this.status({ state: 'idle' });
    this.log('ตัดการเชื่อมต่อแล้ว');
  }

  // --- Low-level access (used by the Mode 22 scanner) ---------------------

  /** True once the ELM327 handshake has completed. */
  isConnected(): boolean {
    return this.connected && !!this.deviceId;
  }

  /** Stop the Mode 01 poll loop so another routine can own the channel. */
  pausePolling(): void {
    this.polling = false;
  }

  /** Resume the Mode 01 poll loop (speed/rpm/… gauges). */
  resumePolling(): void {
    if (this.connected && this.deviceId && !this.polling) {
      this.polling = true;
      this.pollLoop();
    }
  }

  /**
   * Send one raw ELM327 command and return its `>`-terminated reply.
   * The caller must `pausePolling()` first so the Mode 01 loop doesn't
   * contend for the single request slot.
   */
  async raw(cmd: string, timeout = 3000): Promise<string> {
    if (!this.deviceId) throw new Error('ยังไม่ได้เชื่อมต่อ');
    const r = await this.send(cmd, timeout);
    this.log(`« ${r || '(no data)'}`);
    return r;
  }

  /** Reset ELM327 config back to Mode 01 defaults after a Mode 22 session. */
  async restoreDefaults(): Promise<void> {
    for (const c of ['ATD', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']) {
      await this.send(c, 2000);
      await delay(80);
    }
    this.log('คืนค่า ELM327 เป็นค่าเริ่มต้น (Mode 01)');
  }

  /** Write bytes to the ELM327 without waiting for a `>` reply (used by ATMA). */
  private async writeRaw(s: string): Promise<void> {
    if (!this.deviceId) return;
    await BleClient.write(
      this.deviceId,
      this.serviceUuid,
      this.writeUuid,
      textToDataView(s)
    ).catch(() => {});
  }

  /**
   * Passively monitor the CAN bus for `durationMs` using ELM327 "monitor all"
   * (ATMA) and return the raw captured text. Headers are turned on and CAN
   * auto-formatting off so each line is `<CAN-ID> <data bytes…>`. Any byte sent
   * stops the monitor, so we write a CR when the window elapses.
   *
   * `protocol` must be set explicitly: `'6'` = ISO 15765-4 11-bit 500k (where the
   * powertrain/body broadcast frames live — RPM, wheel speeds, doors, ADAS) or
   * `'7'` = 29-bit 500k (the HV-battery segment). ATMA on auto-protocol (SP0) has
   * no bus to monitor until a request forces detection, so we force the protocol
   * and send one `0100` to bring the link up first — the probe's reply is
   * prepended to the result so we can tell whether the port answered at all.
   *
   * The caller must `pausePolling()` first — ATMA owns the channel exclusively.
   * Note: a cheap ELM327 clone can drop frames (BUFFER FULL) on a busy bus, and
   * the OBD port's gateway may not bridge free-running traffic at all; absent IDs
   * don't prove the signal is unavailable, only that it isn't on the port.
   */
  async monitorAll(durationMs = 5000, protocol: '6' | '7' = '6'): Promise<string> {
    if (!this.deviceId) throw new Error('ยังไม่ได้เชื่อมต่อ');
    // Establish an explicit protocol and wake the bus before monitoring.
    await this.send('ATD', 1500);
    await delay(60);
    await this.send('ATE0', 1500);
    await delay(60);
    await this.send(`ATSP${protocol}`, 1500);
    await delay(60);
    const probe = await this.send('0100', 3500);
    await delay(60);
    // Readable raw frames: linefeeds + spaces on, headers on, auto-format off.
    for (const c of ['ATL1', 'ATS1', 'ATH1', 'ATCAF0']) {
      await this.send(c, 1500);
      await delay(60);
    }
    let collected = '';
    this.sniffSink = (chunk) => {
      collected += chunk;
    };
    try {
      this.log(`» ATMA (proto ${protocol}, ดักฟัง ${durationMs / 1000}s)`);
      await this.writeRaw('ATMA\r');
      await delay(durationMs);
      // Any character stops ATMA; send a CR and let the final prompt flush.
      await this.writeRaw('\r');
      await delay(400);
    } finally {
      this.sniffSink = null;
      this.buffer = '';
    }
    this.log(`« ดักได้ ${collected.length} อักขระ`);
    const probeLine = probe.replace(/\s*\r?\n\s*/g, ' ').trim() || '(no reply)';
    const proto = protocol === '6' ? 'ISO15765-11bit-500k' : 'ISO15765-29bit-500k';
    return `; protocol=${proto}\n; probe 0100 -> ${probeLine}\n${collected}`;
  }

  private fail(where: string, e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    this.polling = false;
    this.connected = false;
    this.log(`✗ ${where}: ${msg}`);
    this.status({ state: 'error', error: msg });
  }
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function short(uuid: string) {
  if (!uuid) return '—';
  const u = uuid.replace(/-/g, '');
  return u.length > 8 ? uuid.slice(0, 8) : uuid;
}

/**
 * Extract the data bytes from an OBD response for a given "01XX" PID.
 * e.g. cmd "010D", resp "41 0D 3C" -> [0x3C]. Returns null on NO DATA/error.
 */
export function parsePidBytes(cmd: string, resp: string): number[] | null {
  if (!resp || /NO DATA|ERROR|UNABLE|SEARCHING|\?/i.test(resp)) return null;
  const pid = cmd.slice(2, 4).toUpperCase();
  const hex = resp.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  const marker = '41' + pid;
  const at = hex.indexOf(marker);
  if (at < 0) return null;
  const dataHex = hex.slice(at + marker.length);
  const bytes: number[] = [];
  for (let i = 0; i + 1 < dataHex.length; i += 2) {
    bytes.push(parseInt(dataHex.slice(i, i + 2), 16));
  }
  return bytes.length ? bytes : null;
}
