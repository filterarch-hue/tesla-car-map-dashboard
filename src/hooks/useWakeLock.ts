import { useEffect, useRef } from 'react';

/**
 * Hold a screen Wake Lock while `active` is true so the head unit doesn't dim
 * or sleep during navigation. Re-acquires after the tab becomes visible again.
 */
export function useWakeLock(active: boolean): void {
  const lockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;

    let cancelled = false;

    const acquire = async () => {
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (cancelled) {
          lock.release();
          return;
        }
        lockRef.current = lock;
      } catch {
        /* denied or not permitted (e.g. tab not visible) */
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !lockRef.current) acquire();
    };

    acquire();
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      lockRef.current?.release().catch(() => {});
      lockRef.current = null;
    };
  }, [active]);
}
