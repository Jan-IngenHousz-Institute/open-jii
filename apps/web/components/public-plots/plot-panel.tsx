import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

/**
 * The plots are laid out in percentages and pixels, never measured, so the server draws them at
 * every width and their text keeps its size on a phone. Positions run from 0 to 1, left to right and
 * top to bottom; what must not stretch (text, dots) is offset in pixels from such a position.
 */
export const percent = (position: number) => `${Number((position * 100).toFixed(2))}%`;

export interface PlotInset {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Tick {
  at: number;
  label: string;
  className?: string;
}

interface PlotPanelProps {
  inset: PlotInset;
  title?: string;
  ticksX?: Tick[];
  ticksY: Tick[];
  frameClassName?: string;
  children: ReactNode;
}

/** One set of axes inside a positioned parent. Text and marks may reach over its edges. */
export function PlotPanel({
  inset: { left, right, top, bottom },
  title,
  ticksX = [],
  ticksY,
  frameClassName,
  children,
}: PlotPanelProps) {
  return (
    <svg
      aria-hidden="true"
      className="fill-muted-foreground absolute max-w-none overflow-visible text-[15px]"
      style={{
        left,
        top,
        width: `calc(100% - ${left + right}px)`,
        height: `calc(100% - ${top + bottom}px)`,
      }}
    >
      <g className={frameClassName}>
        {ticksY.map(({ at, label, className }) => (
          <g key={label}>
            <line
              x1="0"
              x2="100%"
              y1={percent(at)}
              y2={percent(at)}
              className={cn("stroke-border", className)}
            />
            <text x={-10} y={percent(at)} dy={5} textAnchor="end">
              {label}
            </text>
          </g>
        ))}
        {ticksX.map(({ at, label, className }) => (
          <text
            key={label}
            x={percent(at)}
            y="100%"
            dy={21}
            textAnchor="middle"
            className={className}
          >
            {label}
          </text>
        ))}
        {title && (
          <text x={-left} y={-18}>
            {title}
          </text>
        )}
      </g>
      {children}
    </svg>
  );
}

export interface LinePoint {
  x: number;
  y: number;
  startsLine?: boolean;
}

/** Joins readings point to point, never smoothed, in a square of 1000 that is stretched to fit. */
export function linePath(points: LinePoint[]) {
  return points
    .map(({ x, y, startsLine }, index) => {
      const command = index === 0 || startsLine ? "M" : "L";
      return `${command}${(x * 1000).toFixed(1)} ${(y * 1000).toFixed(1)}`;
    })
    .join("");
}

interface StretchedProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  children: ReactNode;
}

export function Stretched({ x = 0, y = 0, width = 1, height = 1, children }: StretchedProps) {
  return (
    <svg
      x={percent(x)}
      y={percent(y)}
      width={percent(width)}
      height={percent(height)}
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      className="overflow-visible"
    >
      {children}
    </svg>
  );
}

export const traceClass =
  "fill-none stroke-[2.75px] [stroke-linecap:round] [stroke-linejoin:round] [vector-effect:non-scaling-stroke]";
