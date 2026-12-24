"use client";

import { useIsHydrated } from "@/hooks/useIsHydrated";
import { week } from "@/lib/public-plots/plot-data";
import type { WeekHour } from "@/lib/public-plots/plot-data";
import { plotFacts } from "@/lib/public-plots/plot-facts";
import { formatHour, formatNumber, formatShortDay } from "@/lib/public-plots/plot-format";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { HourSlider, hourUnderPointer } from "./hour-slider";
import { linePath, percent, PlotPanel, Stretched, traceClass } from "./plot-panel";

const HEIGHT = 470;
const LIGHT = { left: 56, right: 8, top: 38, bottom: HEIGHT - 188 };
const PSII_YIELD = { left: 56, right: 8, top: 254, bottom: HEIGHT - 424 };

const lightAt = (light: number) => 1 - light / 1000;
const yieldAt = (psiiYield: number) => 1 - (psiiYield - 0.4) / 0.4;

const lightLine = linePath(week.hours.map((hour) => ({ ...hour, y: lightAt(hour.light) })));
const yieldLine = linePath(week.hours.map((hour) => ({ ...hour, y: yieldAt(hour.psiiYield) })));

/** The days under a week's time axis. A narrow plot has room for every other one. */
export function dayTicks(locale: string) {
  return week.days.map(({ date, x }, index) => ({
    at: x,
    label: formatShortDay(date, locale),
    className: index % 2 === 1 ? "@max-[560px]:hidden" : undefined,
  }));
}

export function hourValues(hour: WeekHour, locale: string) {
  return {
    when: formatHour(hour.time, locale),
    light: formatNumber(hour.light, locale),
    psiiYield: formatNumber(hour.psiiYield, locale, 2),
    temperature: formatNumber(hour.temperature, locale, 1),
    sensors: formatNumber(hour.sensors, locale),
  };
}

function Selected({ hour, y, className }: { hour: WeekHour; y: number; className: string }) {
  const x = percent(hour.x);
  return (
    <>
      <line x1={x} x2={x} y1="0" y2="100%" className="stroke-muted-foreground" />
      <circle cx={x} cy={percent(y)} r={5} className={cn("fill-card stroke-[2.75px]", className)} />
    </>
  );
}

/** Light above, yield of photosystem II below, on one time axis. Arrow keys, a tap or a mouse read an hour. */
export function WeekChart({ locale }: { locale: string }) {
  const { t } = useTranslation("publicSite");
  const isHydrated = useIsHydrated();
  const [selected, setSelected] = useState(week.flashHour);
  const hour = week.hours[selected];
  const facts = plotFacts(locale);
  const values = hourValues(hour, locale);

  return (
    <div className="grid gap-1.5">
      <div
        role="img"
        aria-label={t("week.description", {
          from: facts.weekStart,
          to: facts.weekEnd,
          days: facts.weekDays,
        })}
        className="@container relative touch-pan-y"
        style={{ height: HEIGHT }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") setSelected(hourUnderPointer(event, LIGHT));
        }}
        onClick={(event) => setSelected(hourUnderPointer(event, LIGHT))}
      >
        <PlotPanel
          inset={LIGHT}
          title={t("week.lightAxis")}
          ticksY={[0, 500, 1000].map((value) => ({
            at: lightAt(value),
            label: formatNumber(value, locale),
          }))}
        >
          <Stretched>
            <path d={lightLine} className={cn(traceClass, "stroke-public-sunlight")} />
          </Stretched>
          {isHydrated && (
            <Selected hour={hour} y={lightAt(hour.light)} className="stroke-public-sunlight" />
          )}
        </PlotPanel>
        <PlotPanel
          inset={PSII_YIELD}
          title={t("week.yieldAxis")}
          ticksX={dayTicks(locale)}
          ticksY={[0.4, 0.5, 0.6, 0.7, 0.8].map((value) => ({
            at: yieldAt(value),
            label: formatNumber(value, locale, 1),
          }))}
        >
          <Stretched>
            <path d={yieldLine} className={cn(traceClass, "stroke-primary")} />
          </Stretched>
          {isHydrated && (
            <Selected hour={hour} y={yieldAt(hour.psiiYield)} className="stroke-primary" />
          )}
        </PlotPanel>
      </div>
      {isHydrated && (
        <HourSlider
          label={t("week.chooseHour")}
          hour={selected}
          onHour={setSelected}
          reading={t("week.reading", values)}
          spoken={t("week.readingSpoken", values)}
          labelClassName="text-foreground font-semibold"
          readingClassName="order-last min-h-[2.8em] leading-[1.4] md:min-h-[1.4em]"
        />
      )}
    </div>
  );
}
