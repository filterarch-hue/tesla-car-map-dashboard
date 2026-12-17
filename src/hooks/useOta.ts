import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OTA_REPO,
  fetchLatestRelease,
  getCurrentVersion,
  isNewer,
  startInstall,
  type UpdateInfo,
} from '../lib/ota';

export type OtaPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'uptodate'
  | 'needsPermission'
  | 'error'
  | 'dismissed';

export interface OtaApi {
  phase: OtaPhase;
  current: string;
  update: UpdateInfo | null;
  /** Download progress, 0..100 (native downloads only). */
  progress: number;
  error: string | null;
  /** True when the user manually triggered a check (show checking/up-to-date). */
  announce: boolean;
  install: () => void;
  dismiss: () => void;
  recheck: () => void;
  /** Ask the native wrapper to cold-restart into the newly installed version. */
  restart: () => void;
}

/** Checks GitHub Releases on mount and drives the in-app update flow. */
export function useOta(): OtaApi {
  const [phase, setPhase] = useState<OtaPhase>('idle');
  const [current, setCurrent] = useState('');
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState(false);

  const dismissedRef = useRef(false);

  const check = useCallback(async () => {
    if (!OTA_REPO) {
      setPhase('idle');
      return;
    }
    setPhase('checking');
    setError(null);
    try {
      const cur = await getCurrentVersion();
      setCurrent(cur);
      const latest = await fetchLatestRelease(OTA_REPO);
      if (latest && isNewer(latest.version, cur)) {
        setUpdate(latest);
        if (!dismissedRef.current) setPhase('available');
      } else {
        setUpdate(null);
        setPhase('uptodate');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, []);

  // Check on mount, then every 6 h (the head unit boots straight into the app
  // and can stay up for days, so a launch-only check misses new releases).
  useEffect(() => {
    void check();
    const id = window.setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [check]);

  // Wire native → web progress/install callbacks.
  useEffect(() => {
    window.onOtaProgress = (pct: number) => {
      setProgress(Math.max(0, Math.min(100, Math.round(pct))));
      setPhase((p) => (p === 'installing' ? p : 'downloading'));
    };
    window.onOtaInstalling = () => {
      setProgress(100);
      setPhase('installing');
    };
    window.onOtaNeedsPermission = () => setPhase('needsPermission');
    window.onOtaError = (msg: string) => {
      setError(msg || 'ดาวน์โหลด/ติดตั้งไม่สำเร็จ');
      setPhase('error');
    };
    return () => {
      delete window.onOtaProgress;
      delete window.onOtaInstalling;
      delete window.onOtaNeedsPermission;
      delete window.onOtaError;
    };
  }, []);

  const install = useCallback(() => {
    if (!update) return;
    setError(null);
    setProgress(0);
    const kind = startInstall(update);
    // Native downloads report progress via callbacks; the web path just opens
    // the asset URL in a new tab and the browser/OS takes over.
    setPhase(kind === 'native' ? 'downloading' : 'available');
  }, [update]);

  const dismiss = useCallback(() => {
    dismissedRef.current = true;
    setAnnounce(false);
    setPhase('dismissed');
  }, []);

  const recheck = useCallback(() => {
    dismissedRef.current = false;
    setAnnounce(true);
    void check();
  }, [check]);

  const restart = useCallback(() => {
    try {
      (window as unknown as { AndroidOta?: { restartApp?: () => void } }).AndroidOta?.restartApp?.();
    } catch {
      /* ignore — native bridge only exists on the head unit */
    }
  }, []);

  return { phase, current, update, progress, error, announce, install, dismiss, recheck, restart };
}
