import { useEffect, useRef, useState } from 'react';
import type { RoleState } from '../shared/types';
import { MATCH_TIME_LIMIT_SEC } from '../shared/types';

/**
 * Smooth 1-second ticker anchored to the server's elapsed_sec on every poll.
 * The phone clock is only used to measure time since the last server sync, never
 * to decide the game time itself.
 */
export function useServerClock(state: RoleState | null): number {
  const [display, setDisplay] = useState(0);
  const anchorRef = useRef({ base: 0, at: 0, active: false });

  useEffect(() => {
    if (!state) {
      anchorRef.current = { base: 0, at: performance.now(), active: false };
      setDisplay(0);
      return;
    }
    const active = state.status === 'active';
    const base = active
      ? state.elapsed_sec
      : (state.game_over?.finished_elapsed_sec ?? state.elapsed_sec);
    anchorRef.current = { base, at: performance.now(), active };
    setDisplay(base);
  }, [state]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const anchor = anchorRef.current;
      let next = anchor.base;
      if (anchor.active) {
        const advance = Math.floor((performance.now() - anchor.at) / 1000);
        next = Math.min(anchor.base + advance, MATCH_TIME_LIMIT_SEC);
      }
      setDisplay((current) => (current === next ? current : next));
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  return display;
}
