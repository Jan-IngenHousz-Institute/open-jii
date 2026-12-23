"use client";

import { HOURLY_READINGS_FRAGMENT, week } from "@/lib/public-plots/plot-data";
import { formatNumber } from "@/lib/public-plots/plot-format";
import { useEffect, useRef } from "react";

import { useTranslation } from "@repo/i18n";

import { hourValues } from "./week-chart";

const cellClass = "border-border whitespace-nowrap border-b py-1.5 pr-7 text-left";

/** Every value behind the week chart. A link to its address opens it. */
export function HourlyReadings({ locale }: { locale: string }) {
  const { t } = useTranslation("publicSite");
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const openWhenLinked = () => {
      if (window.location.hash !== `#${HOURLY_READINGS_FRAGMENT}` || !details.current) return;
      details.current.open = true;
      details.current.scrollIntoView({ behavior: "instant" });
    };
    openWhenLinked();
    window.addEventListener("hashchange", openWhenLinked);
    return () => window.removeEventListener("hashchange", openWhenLinked);
  }, []);

  return (
    // A browser may open it for the address before React starts.
    <details ref={details} suppressHydrationWarning>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t("week.table")}</summary>
      <div
        id={HOURLY_READINGS_FRAGMENT}
        role="region"
        aria-label={t("week.table")}
        // Focusable, so that arrow keys can scroll it.
        tabIndex={0}
        className="max-h-[340px] scroll-mt-16 overflow-auto"
      >
        <table className="border-collapse text-base tabular-nums">
          <thead>
            <tr>
              {(
                [
                  "week.columnHour",
                  "week.columnLight",
                  "week.columnYield",
                  "week.columnTemperature",
                  "week.columnSensors",
                ] as const
              ).map((column) => (
                <th key={column} scope="col" className={cellClass}>
                  {t(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {week.hours.map((hour) => {
              const values = hourValues(hour, locale);
              return (
                <tr key={hour.time}>
                  <td className={cellClass}>{values.when}</td>
                  <td className={cellClass}>{values.light}</td>
                  <td className={cellClass}>{formatNumber(hour.psiiYield, locale, 3)}</td>
                  <td className={cellClass}>{values.temperature}</td>
                  <td className={cellClass}>{values.sensors}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
