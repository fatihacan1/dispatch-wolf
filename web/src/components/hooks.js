import { useEffect, useState } from 'react';
// Re-render every `ms` (0 = never), for clocks like call duration.
export function useTick(ms) {
  const [, set] = useState(0);
  useEffect(() => { if (!ms) return; const t = setInterval(() => set(x => x + 1), ms); return () => clearInterval(t); }, [ms]);
}
