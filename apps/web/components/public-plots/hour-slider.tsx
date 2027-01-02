"use client";

import { nearestHour, week } from "@/lib/public-plots/plot-data";
import type { MouseEvent } from "react";
import { useId } from "react";

import { cn } from "@repo/ui/lib/utils";

import type { PlotInset } from "./plot-panel";

/** The hour under the pointer, on a plot whose time axis lies between the insets. */
export function hourUnderPointer(
  event: MouseEvent<HTMLElement>,
  { left, right }: Pick<PlotInset, "left" | "right">,
) {
  const box = event.currentTarget.getBoundingClientRect();
  return nearestHour((event.clientX - box.left - left) / (box.width - left - right));
}

interface HourSliderProps {
  label: string;
  hour: number;
  onHour: (hour: number) => void;
  reading: string;
  /** The reading with its units in words, for screen readers. */
  spoken: string;
  className?: string;
  labelClassName?: string;
  readingClassName?: string;
}

export function HourSlider({
  label,
  hour,
  onHour,
  reading,
  spoken,
  className,
  labelClassName,
  readingClassName,
}: HourSliderProps) {
  const id = useId();

  return (
    <div className={cn("grid gap-0.5 text-base", className)}>
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      <output htmlFor={id} className={cn("text-foreground tabular-nums", readingClassName)}>
        {reading}
      </output>
      <input
        id={id}
        type="range"
        min={0}
        max={week.hours.length - 1}
        value={hour}
        aria-valuetext={spoken}
        onChange={(event) => onHour(Number(event.target.value))}
        className="accent-primary col-span-full m-0 h-7 w-full cursor-ew-resize"
      />
    </div>
  );
}
