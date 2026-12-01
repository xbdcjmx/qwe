"use client";

import { useCallback, useRef, useState } from "react";

export interface IdempotentRunner {
  pending: boolean;
  run: <T>(action: (key: string) => Promise<T>) => Promise<T | undefined>;
  reset: () => void;
}

/** 处理newkey。 */
function newKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** React Hook：管理idempotency状态与副作用。 */
export function useIdempotency(): IdempotentRunner {
  const [pending, setPending] = useState(false);
  const keyRef = useRef<string | null>(null);
  const pendingRef = useRef(false);

  const run = useCallback(async <T,>(action: (key: string) => Promise<T>) => {
    if (pendingRef.current) return undefined;
    if (!keyRef.current) keyRef.current = newKey();
    pendingRef.current = true;
    setPending(true);
    try {
      return await action(keyRef.current);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => {
    keyRef.current = null;
  }, []);

  return { pending, run, reset };
}