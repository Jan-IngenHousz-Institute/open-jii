"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

interface LayoutPreferences {
  prefix: string;
  persistent: boolean;
  memory: Map<string, number | undefined>;
}

export const LayoutScope = createContext<LayoutPreferences | null>(null);

// The fallback belongs to the mounted workbook, so a hidden panel can restore
// its size even if local storage is unavailable or the workbook has no ID yet.
export function useLayoutPreferences(key: string | null) {
  return useMemo<LayoutPreferences>(
    () => ({ prefix: key ?? "", persistent: !!key, memory: new Map() }),
    [key],
  );
}

export function LayoutSection({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(LayoutScope);
  const scope = useMemo(
    () => parent && { ...parent, prefix: parent.prefix + ":" + id },
    [parent, id],
  );
  return <LayoutScope.Provider value={scope}>{children}</LayoutScope.Provider>;
}

export function readSize(scope: LayoutPreferences | null, id: string) {
  if (!scope) return;
  const key = scope.prefix + ":" + id;
  if (!scope.persistent || scope.memory.has(key)) return scope.memory.get(key);
  try {
    const value = localStorage.getItem(key);
    return value && Number.isFinite(Number(value)) ? Number(value) : undefined;
  } catch {
    return undefined;
  }
}

export function storeSize(scope: LayoutPreferences | null, id: string, value?: number) {
  if (!scope) return;
  const key = scope.prefix + ":" + id;
  if (scope.persistent) {
    try {
      if (value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
      scope.memory.delete(key);
      return;
    } catch {
      // A blocked write must also override any older value we can still read.
    }
  }
  scope.memory.set(key, value);
}

const flagChanged = "openjii:workbook-layout-change";

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(flagChanged, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(flagChanged, listener);
  };
}

export function useLayoutFlag(scope: LayoutPreferences | null, id: string) {
  const stored = useSyncExternalStore(
    subscribe,
    () => readSize(scope, id) === 1,
    () => false,
  );
  const [standalone, setStandalone] = useState(false);
  const toggle = useCallback(() => {
    if (!scope) return setStandalone((value) => !value);
    storeSize(scope, id, stored ? 0 : 1);
    // Browsers send storage events only to other tabs.
    window.dispatchEvent(new Event(flagChanged));
  }, [scope, id, stored]);
  return [scope ? stored : standalone, toggle] as const;
}
