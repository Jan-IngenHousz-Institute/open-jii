"use client";

import type { PointerEvent } from "react";
import { useState } from "react";

import styles from "./follow-reading.module.css";
import { reading, week } from "./reading";

const LEFT = 60;
const own = { label: "Your flash", value: reading.psiiYield, ...week.own };

/** The place in the list of the hour nearest to a position in the chart. */
const hourAt = (x: number) =>
  week.hours.reduce(
    (nearest, hour, index) =>
      Math.abs(hour.x - x) < Math.abs(week.hours[nearest].x - x) ? index : nearest,
    0,
  );

/**
 * Eight days of barley. The gold dot is the flash from the top of the page until you point at an
 * hour, or step through the hours with the arrow keys.
 */
export function WeekChart() {
  const [pointed, setPointed] = useState<number | null>(null);
  const [stepped, setStepped] = useState(() => hourAt(own.x));
  const [isStepping, setIsStepping] = useState(false);
  const index = pointed ?? (isStepping ? stepped : null);
  const hour = index === null ? null : week.hours[index];
  const shown = hour ?? own;

  function readAt(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * (week.width + LEFT + 4) - LEFT;
    setPointed(hourAt(x));
  }

  /** The hour a screen reader hears is then also the one on the screen, wherever the pointer rests. */
  function followKeyboard() {
    setIsStepping(true);
    setPointed(null);
  }

  return (
    <figure className={styles.week}>
      <p className={styles.readout} aria-hidden="true">
        <strong>{shown.value.toFixed(2)}</strong> {shown.label}
      </p>
      <input
        type="range"
        data-needs-scripts
        className="sr-only"
        aria-label="Hour in the chart, Amsterdam time"
        aria-valuetext={`${week.hours[stepped].label}, yield ${week.hours[stepped].value.toFixed(2)}`}
        min={0}
        max={week.hours.length - 1}
        value={stepped}
        onChange={(event) => {
          setStepped(Number(event.target.value));
          followKeyboard();
        }}
        onKeyDown={followKeyboard}
        onFocus={followKeyboard}
        onBlur={() => setIsStepping(false)}
      />
      <svg
        viewBox={`${-LEFT} -20 ${week.width + LEFT + 4} ${week.height + 60}`}
        role="img"
        aria-label={`Yield of photosystem II in barley over eight days, lowest around noon each day. The gold dot is the reading above, ${reading.psiiYield.toFixed(2)}.`}
        onPointerMove={readAt}
        onPointerDown={readAt}
        onPointerLeave={() => setPointed(null)}
      >
        <rect
          x={-LEFT}
          y={-20}
          width={week.width + LEFT + 4}
          height={week.height + 60}
          opacity={0}
        />
        {week.ticks.map(({ value, y }) => (
          <g key={value}>
            <line className={styles.grid} x1={0} x2={week.width} y1={y} y2={y} />
            <text
              className={styles.label}
              x={-12}
              y={y}
              dominantBaseline="central"
              textAnchor="end"
            >
              {value}
            </text>
          </g>
        ))}
        {week.days.map(({ day, label, x, path }) => (
          <g key={day} className={styles.day}>
            <path className={styles.line} d={path} />
            <text className={styles.label} x={x} y={week.height + 30} textAnchor="middle">
              {label}
            </text>
          </g>
        ))}
        {hour && (
          <line className={styles.crosshair} x1={hour.x} x2={hour.x} y1={-20} y2={week.height} />
        )}
        <circle className={styles.own} cx={own.x} cy={own.y} r={hour ? 7 : 11} />
        {hour && <circle className={styles.hour} cx={hour.x} cy={hour.y} r={8} />}
      </svg>
      <figcaption>
        Yield of photosystem II: the estimated share of the absorbed light used for photochemistry.
        It does not show how much carbon the leaves take up, or why it falls around noon. Mean of
        about 800 sensors for each hour, 26 September to 3 October 2026, Amsterdam time.
      </figcaption>
    </figure>
  );
}
