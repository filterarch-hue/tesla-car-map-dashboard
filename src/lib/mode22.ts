/**
 * UDS Service 0x22 (ReadDataByIdentifier) scanner for Honda hybrid ECUs.
 *
 * The CarlinKit box talks to an ELM327 BLE dongle (see `obd.ts`). For Mode 22
 * we leave the generic Mode 01 world and address a specific ECU on the CAN bus
 * (e.g. the hybrid battery / IPU controller) by setting the request header
 * (ATSH) and, optionally, a response filter (ATCRA). We then sweep a range of
 * 16-bit Data Identifiers, sending `22 XX XX` and parsing the reply:
 *
 *   positive:  62 XX XX <data…>     ← the ECU answered; we log + track it
 *   negative:  7F 22 <NRC>          ← "requestOutOfRange" etc; skipped
 *
 * Only non-`7F` (positive) answers are recorded to the CSV, with a timestamp,
 * and identical consecutive values for the same DID are de-duplicated so the
 * log captures discoveries and *changes* rather than every poll.
 */

import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

/** A single parsed Service 22 reply. */
export interface DidResult {
  /** 4-hex-char DID, e.g. "1001". */
  did: string;
  kind: 'positive' | 'negative' | 'nodata';
  /** Raw ELM327 text as received. */
  raw: string;
  /** Data bytes (hex, no spaces) for a positive reply. */
  data: string;
  /** Negative response code (hex) for a 7F reply. */
  nrc?: string;
}

/**
 * Remove transient ELM327 status words that can prefix an otherwise-valid
 * reply. "SEARCHING..." is printed on the first request after a protocol
 * (re)init, immediately followed by the real data on the same line — if we
 * don't strip it first, (a) its letters (E/A/C/B…) leak into the parsed hex,
 * and (b) a naive "contains SEARCHING" check throws the whole good reply away.
 */
export function stripElmStatus(s: string): string {
  return s.replace(/SEARCHING\.*/gi, '').replace(/BUS ?INIT:?\.*/gi, '');
}

/** Parse the ELM327 reply to a `22 <did>` request. */
export function parse22(did: string, resp: string): DidResult {
  const raw = resp.trim();
  const d = did.toUpperCase();
  const cleaned = stripElmStatus(resp);
  const hex = cleaned.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (
    !hex ||
    /NO DATA|ERROR|UNABLE|STOPPED|BUFFER|CAN ERROR|\?/i.test(cleaned)
  ) {
    return { did: d, kind: 'nodata', raw, data: '' };
  }
  // Negative response: 7F 22 <nrc>.
  const neg = hex.indexOf('7F22');
  if (neg >= 0) {
    return { did: d, kind: 'negative', raw, data: '', nrc: hex.slice(neg + 4, neg + 6) };
  }
  // Positive response: 62 <did> <data…> (ELM auto-formats multi-frame ISO-TP).
  const marker = '62' + d;
  const at = hex.indexOf(marker);
  if (at >= 0) {
    return { did: d, kind: 'positive', raw, data: hex.slice(at + marker.length) };
  }
  return { did: d, kind: 'nodata', raw, data: '' };
}

/** Decode an ISO-7F negative response code to a short label. */
export function nrcLabel(nrc?: string): string {
  switch ((nrc ?? '').toUpperCase()) {
    case '10':
      return 'generalReject';
    case '11':
      return 'serviceNotSupported';
    case '12':
      return 'subFunctionNotSupported';
    case '13':
      return 'invalidLength';
    case '22':
      return 'conditionsNotCorrect';
    case '31':
      return 'requestOutOfRange';
    case '33':
      return 'securityAccessDenied';
    case '78':
      return 'responsePending';
    default:
      return nrc ? `0x${nrc}` : '';
  }
}

/** Expand an inclusive hex DID range "1000".."10FF" into a list of DIDs. */
export function expandDids(start: string, end: string): string[] {
  const s = parseInt(start, 16);
  const e = parseInt(end, 16);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s || s < 0 || e > 0xffff) {
    return [];
  }
  const out: string[] = [];
  for (let i = s; i <= e; i++) {
    out.push(i.toString(16).toUpperCase().padStart(4, '0'));
  }
  return out;
}

/** Best-effort printable-ASCII rendering of a data-byte hex string. */
export function hexToAscii(hex: string): string {
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const b = parseInt(hex.slice(i, i + 2), 16);
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }
  return out;
}

// --- CSV --------------------------------------------------------------------

export interface CsvRow {
  /** ISO 8601 timestamp (sortable, with timezone). */
  iso: string;
  /** Local HH:MM:SS for quick reading. */
  time: string;
  did: string;
  dataHex: string;
  bytes: number;
  raw: string;
}

const CSV_HEAD = 'timestamp,time,did,data_hex,bytes,raw';

/** Serialise logged rows to RFC-4180 CSV text. */
export function rowsToCsv(rows: CsvRow[]): string {
  const esc = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  const body = rows
    .map((r) =>
      [r.iso, r.time, r.did, r.dataHex, String(r.bytes), r.raw].map(esc).join(',')
    )
    .join('\r\n');
  return CSV_HEAD + '\r\n' + body + (body ? '\r\n' : '');
}

/** Trigger a browser/WebView download of the given CSV text. */
export function downloadCsv(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type SaveResult =
  | { ok: true; method: 'native'; uri: string }
  | { ok: true; method: 'download'; uri: string }
  | { ok: false; error: string };

/**
 * Save the CSV to a real file. On the Android head unit this writes to
 * Documents/mode22/<file> via `@capacitor/filesystem`; on the web/PWA (and if
 * the native write fails) it falls back to a browser download.
 */
export async function saveCsvFile(
  filename: string,
  text: string
): Promise<SaveResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await Filesystem.writeFile({
        path: `mode22/${filename}`,
        data: text,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return { ok: true, method: 'native', uri: res.uri };
    } catch (e) {
      // Native write failed (permission/path) — fall back to a download.
      try {
        downloadCsv(filename, text);
        return { ok: true, method: 'download', uri: filename };
      } catch {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }
  try {
    downloadCsv(filename, text);
    return { ok: true, method: 'download', uri: filename };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
