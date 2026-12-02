"use client";

import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useState, useSyncExternalStore } from "react";

import type { CartesianAxisTypes } from "@repo/ui/components/charts/types";

function createAxisPreviews() {
  const axesByChart = new Map<string, CartesianAxisTypes>();
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get(key: string) {
      return axesByChart.get(key);
    },
    set(key: string, axes: CartesianAxisTypes | undefined) {
      const current = axesByChart.get(key);
      if (current?.x === axes?.x && current?.y === axes?.y) return;
      if (axes) axesByChart.set(key, axes);
      else axesByChart.delete(key);
      listeners.forEach((listener) => listener());
    },
  };
}

const Previews = createContext<ReturnType<typeof createAxisPreviews> | undefined>(undefined);
const PreviewKey = createContext("workspace");
const emptySnapshot = () => undefined;
const emptySubscribe = () => () => undefined;

export function ChartAxisPreviewProvider({ children }: { children: ReactNode }) {
  const [previews] = useState(createAxisPreviews);
  return <Previews.Provider value={previews}>{children}</Previews.Provider>;
}

export function ChartAxisPreviewScope({ id, children }: { id: string; children: ReactNode }) {
  return <PreviewKey.Provider value={id}>{children}</PreviewKey.Provider>;
}

export function useChartAxisPreview(): CartesianAxisTypes | undefined {
  const previews = useContext(Previews);
  const key = useContext(PreviewKey);
  return useSyncExternalStore(
    previews?.subscribe ?? emptySubscribe,
    () => previews?.get(key),
    emptySnapshot,
  );
}

export function useChartAxisPreviewPublisher():
  | ((axes: CartesianAxisTypes | undefined) => void)
  | undefined {
  const previews = useContext(Previews);
  const key = useContext(PreviewKey);
  const publish = useCallback(
    (axes: CartesianAxisTypes | undefined) => previews?.set(key, axes),
    [previews, key],
  );
  return previews ? publish : undefined;
}
