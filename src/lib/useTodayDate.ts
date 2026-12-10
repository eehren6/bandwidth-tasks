import { useEffect, useState } from 'react';
import { getTodayString } from './dateUtils';

/**
 * Reactive local YYYY-MM-DD date string that automatically rolls over at local
 * midnight and whenever the browser tab / app returns to the foreground.
 */
export function useTodayDate(): string {
  const [today, setToday] = useState<string>(() => getTodayString());

  useEffect(() => {
    let timerId: number | null = null;

    const syncDate = () => {
      const current = getTodayString();
      setToday((prev) => (prev === current ? prev : current));
    };

    const scheduleNextMidnight = () => {
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1
      );
      const delayMs = Math.max(1000, nextMidnight.getTime() - now.getTime());
      timerId = window.setTimeout(() => {
        syncDate();
        scheduleNextMidnight();
      }, delayMs);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncDate();
      }
    };

    scheduleNextMidnight();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncDate);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncDate);
    };
  }, []);

  return today;
}
