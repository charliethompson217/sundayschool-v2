import { useEffect, useState } from 'react';

export function useDeadlineClock(deadline: number) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const delay = deadline - Date.now();
    if (!Number.isFinite(delay)) return;
    const timeout = Math.max(0, Math.min(delay + 1, 2_147_483_647));
    const timer = window.setTimeout(() => setTick((count) => count + 1), timeout);
    return () => window.clearTimeout(timer);
  }, [deadline, tick]);
}
