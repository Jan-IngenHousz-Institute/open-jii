"use client";

import dynamic from "next/dynamic";

import { ChartLoading } from "./chart-loading";

export const TracePlot = dynamic(
  () => import("@repo/ui/components/charts/trace").then((module) => module.TracePlot),
  { ssr: false, loading: ChartLoading },
);
