"use client";

import { createContext, useCallback, useState } from "react";

import type { ChartFigureSource } from "./figure-export";

export const ChartFigureRegistration = createContext<
  ((source: ChartFigureSource) => () => void) | null
>(null);

export function useChartFigureRegistration() {
  const [figureSource, setFigureSource] = useState<ChartFigureSource | null>(null);
  const registerFigure = useCallback((source: ChartFigureSource) => {
    setFigureSource(source);
    return () => setFigureSource((current) => (current === source ? null : current));
  }, []);

  return { figureSource, registerFigure };
}
