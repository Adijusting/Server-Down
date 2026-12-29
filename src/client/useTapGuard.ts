import { useCallback, useRef, useState } from 'react';
import { playTap, vibrateTap } from './audio';

export type ActionHandler = (op: string, payload: Record<string, unknown>) => Promise<void>;

/**
 * Client-side tap guard: a 250ms per-control debounce plus a single in-flight action.
 * The server's compare-and-swap check remains the real guard against double taps.
 */
export function useTapGuard(onAction: ActionHandler) {
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const lastTapRef = useRef<Record<string, number>>({});
  const busyRef = useRef(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const guardTap = useCallback(async (key: string, op: string, payload: Record<string, unknown>) => {
    const now = performance.now();
    const last = lastTapRef.current[key] ?? -Infinity;
    if (busyRef.current || now - last < 250) return;

    lastTapRef.current[key] = now;
    busyRef.current = true;
    setPendingKey(key);
    playTap();
    vibrateTap();

    try {
      await actionRef.current(op, payload);
    } finally {
      busyRef.current = false;
      setPendingKey(null);
    }
  }, []);

  return { guardTap, pendingKey };
}
