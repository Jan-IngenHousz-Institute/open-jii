"use client";

import { tomatoDays } from "@/lib/public-plots/plot-data";
import { numberWord } from "@/lib/public-plots/plot-facts";
import { formatDay, formatMonth, formatNumber } from "@/lib/public-plots/plot-format";
import { Fragment } from "react";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { percent, PlotPanel } from "./plot-panel";

const INSET = { left: 34, right: 4, top: 44, bottom: 74 };
const COLDEST = -8;

const differenceAt = (difference: number) => difference / COLDEST;

/** The lowest the small plot gets, axes included. Its dots are placed for this height. */
const TILE_HEIGHT = 260;
const FULL_HEIGHT = 460;

const DOT_RADIUS = { tile: 3, full: 3.8 };
const RING = 1.5;

// A filled dot has its ring around it, an open one inside its edge, so both are equally large.
const filledDot = "stroke-card stroke-[1.5px] [paint-order:stroke]";

const GROUPS = {
  watered: {
    dot: cn("fill-primary", filledDot),
    mean: "stroke-primary",
    name: "fill-primary",
  },
  drought: {
    dot: cn("fill-public-sunlight", filledDot),
    mean: "stroke-public-sunlight",
    name: "fill-public-sunlight",
  },
  wateredAgain: {
    dot: "fill-card stroke-public-sunlight stroke-[1.5px]",
    mean: "stroke-public-sunlight",
    name: "fill-public-sunlight",
  },
};

/**
 * Moves dots that would cover each other sideways, each as little as it needs to stand beside the
 * others. `height` is the lowest the plot gets.
 */
export function spreadDots(values: number[], radius: number, height: number) {
  const apart = radius * 2 + 0.5;
  const placed: { dx: number; y: number }[] = [];
  for (const value of values) {
    const y = differenceAt(value) * height;
    const beside = placed.flatMap((dot) => {
      const sideways = Math.sqrt(Math.max(0, apart ** 2 - (dot.y - y) ** 2));
      return [dot.dx + sideways, dot.dx - sideways];
    });
    const isFree = (dx: number) =>
      placed.every((dot) => Math.hypot(dot.dx - dx, dot.y - y) > apart - 0.001);
    // Beside the outermost dot there is always room.
    const dx = [0, ...beside].filter(isFree).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    placed.push({ dx, y });
  }
  return placed.map(({ dx }) => dx);
}

interface TomatoChartProps {
  locale: string;
  /** `tile` fills a small picture frame, `full` stands on its own. */
  size: "tile" | "full";
}

/** One dot per plant per day and a bar for each group's mean. */
export function TomatoChart({ locale, size }: TomatoChartProps) {
  const { t } = useTranslation("publicSite");
  const radius = DOT_RADIUS[size];
  const lowestHeight = (size === "tile" ? TILE_HEIGHT : FULL_HEIGHT) - INSET.top - INSET.bottom;

  const minus = (value: number) => formatNumber(Math.abs(value), locale, 1);
  const spoken = Object.fromEntries(
    tomatoDays.flatMap(({ date, watered, other }, index) => [
      [`day${index + 1}`, formatDay(date, locale)],
      [`watered${index + 1}`, minus(watered.mean)],
      [`other${index + 1}`, minus(other.mean)],
    ]),
  );

  return (
    <div
      role="img"
      aria-label={t("tomato.description", {
        ...spoken,
        days: numberWord(tomatoDays.length, locale),
        month: formatMonth(tomatoDays[0].date, locale),
      })}
      className="@container relative w-full"
      style={{ height: size === "tile" ? "100%" : FULL_HEIGHT }}
    >
      <PlotPanel
        inset={INSET}
        ticksY={[0, -2, -4, -6, COLDEST].map((value) => ({
          at: differenceAt(value),
          label: value === 0 ? "0" : `−${formatNumber(-value, locale)}`,
          className: value === 0 ? "stroke-foreground stroke-[1.5px]" : undefined,
        }))}
      >
        <text x={-INSET.left} y={-29}>
          {t("tomato.axis")}
        </text>
        <text x="100%" y="0" dy={19} textAnchor="end">
          {t("tomato.sameAsAir")}
        </text>
        {tomatoDays.map(({ date, watered, other }, day) => (
          <Fragment key={date}>
            {day > 0 && (
              <line
                x1={percent(day / tomatoDays.length)}
                x2={percent(day / tomatoDays.length)}
                y1="0"
                y2="100%"
                className="stroke-border @max-[620px]:hidden"
              />
            )}
            {[watered, other].map(({ group, mean, plantMeans }, side) => {
              const x = percent((day + (side === 0 ? 0.27 : 0.73)) / tomatoDays.length);
              const y = percent(differenceAt(mean));
              const offsets = spreadDots(plantMeans, radius, lowestHeight);
              return (
                <g key={group}>
                  {plantMeans.map((value, plant) => (
                    <circle
                      key={plant}
                      cx={x}
                      cy={percent(differenceAt(value))}
                      r={group === "wateredAgain" ? radius - RING / 2 : radius}
                      transform={`translate(${offsets[plant]} 0)`}
                      className={GROUPS[group].dot}
                    />
                  ))}
                  <svg x={x} y={y} className="overflow-visible">
                    <path
                      d="M-17 0H17"
                      className={cn("@min-[620px]:scale-x-[2.2] stroke-[3px]", GROUPS[group].mean)}
                    />
                  </svg>
                  <text
                    x={x}
                    y="100%"
                    dy={20}
                    textAnchor="middle"
                    className={cn(
                      "@max-[300px]:text-[13px] @max-[260px]:text-[11px] @max-[260px]:tracking-tight font-semibold",
                      GROUPS[group].name,
                      side === 1 && "@max-[620px]:translate-y-[18px]",
                    )}
                  >
                    {t(`tomato.${group}`)}
                  </text>
                </g>
              );
            })}
            <text x={percent((day + 0.5) / tomatoDays.length)} y="100%" dy={66} textAnchor="middle">
              {formatDay(date, locale)}
            </text>
          </Fragment>
        ))}
      </PlotPanel>
    </div>
  );
}
