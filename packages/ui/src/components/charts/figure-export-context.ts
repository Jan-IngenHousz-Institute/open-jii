"use client";

import { createContext } from "react";

import type { ChartFigureSource } from "./figure-export";

export const ChartFigureRegistration = createContext<
  ((source: ChartFigureSource) => () => void) | null
>(null);
