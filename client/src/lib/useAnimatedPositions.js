import { useEffect, useRef, useState } from 'react';

const STEP_MS = 90;
const HIT_FLASH_MS = 500;

export function useAnimatedPositions(players) {
  const targetsRef = useRef({});
  const previousTargetsRef = useRef({});
  const [display, setDisplay] = useState(() => {
    const init = {};
    players.forEach((p) => (init[p.id] = p.position));
    return init;
  });
  const [hit, setHit] = useState({}); // playerId -> true while the knock-back flash is showing

  useEffect(() => {
    players.forEach((p) => {
      const prevTarget = previousTargetsRef.current[p.id];
      if (prevTarget !== undefined && p.position < prevTarget) {
        setHit((h) => ({ ...h, [p.id]: true }));
        setTimeout(() => setHit((h) => ({ ...h, [p.id]: false })), HIT_FLASH_MS);
      }
      previousTargetsRef.current[p.id] = p.position;
      targetsRef.current[p.id] = p.position;
    });
  }, [players]);

  useEffect(() => {
    const interval = setInterval(() => {
      setDisplay((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id in targetsRef.current) {
          const target = targetsRef.current[id];
          const current = id in prev ? prev[id] : target;
          if (current !== target) {
            next[id] = current < target ? current + 1 : current - 1;
            changed = true;
          } else if (!(id in prev)) {
            next[id] = target;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, STEP_MS);
    return () => clearInterval(interval);
  }, []);

  return { positions: display, hit };
}
