"use client";

import { useLayoutEffect, useRef } from "react";
import type { ComponentType, ReactNode } from "react";
import type { PlotParams } from "react-plotly.js";

interface MountedPlotProps extends PlotParams {
  Plot: ComponentType<PlotParams>;
}

/**
 * Forwards a Plot's errors only while that Plot is mounted. react-plotly still reports a draw that
 * was pending when it purged the figure, and that draw fails on the purged graph div.
 */
export function MountedPlot({ Plot, onError, ...plotProps }: MountedPlotProps): ReactNode {
  const mountedPlotRef = useRef<ComponentType<PlotParams> | null>(null);

  // Layout, not passive: this cleanup runs in the commit that purges the figure, while a passive
  // one can run after the purged draw has already failed.
  useLayoutEffect(() => {
    mountedPlotRef.current = Plot;
    return () => {
      mountedPlotRef.current = null;
    };
  }, [Plot]);

  // A new Plot type remounts react-plotly underneath, so the check is per type.
  const handleError = (error: Readonly<Error>) => {
    const isPlotMounted = mountedPlotRef.current === Plot;
    if (isPlotMounted) {
      onError?.(error);
    }
  };

  return <Plot {...plotProps} onError={handleError} />;
}
