"use client";

import Image from "next/image";
import { useRef } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import sunData from "~/public/barley-day/sun.json";

import { useTranslation } from "@repo/i18n";
import { heightAt, skyAt } from "@repo/sun";
import { usePrefersReducedMotion } from "@repo/ui/hooks/use-prefers-reduced-motion";

import {
  END,
  NOON,
  NOON_INDEX,
  PHONE,
  PHONE_SIZES,
  fallbackUrl,
  renderSet,
  stillSources,
} from "./daylight-images";
import styles from "./daylight.module.css";
import { LiveSky } from "./live-sky";
import { useVisitorSun } from "./use-visitor-sun";
import { isDarkAllDay, placeOnCurve, skyFrame } from "./visitor-sun";

const arc = sunData.steps;
const path = (points: { x: number; y: number }[]) =>
  points.map(({ x, y }) => `${x * 1000},${y * 1000}`).join(" ");
const wideArc = path(arc);
const phoneArc = path(arc.map((point) => ({ x: point.mobileX, y: point.mobileY })));
const noon = arc[NOON * 6];

const yields = arc.filter((_, i) => i % 6 === 0).map((point) => point.yield);
const high = Math.max(...yields);
const low = Math.min(...yields);
const heights = yields.map((value) => (100 * (high - value)) / (high - low));

function blend(values: number[], index: number) {
  const i = Math.min(Math.floor(index), values.length - 2);
  return values[i] + (values[i + 1] - values[i]) * (index - i);
}

const fixed = {
  "--phone-horizon": skyFrame.phone.horizon,
  "--phone-rise": skyFrame.phone.rise,
  "--wide-horizon": skyFrame.wide.horizon,
  "--wide-rise": skyFrame.wide.rise,
  "--noon-wide-x": noon.x,
  "--noon-wide-y": noon.y,
  "--noon-phone-x": noon.mobileX,
  "--noon-phone-y": noon.mobileY,
};

function Grips() {
  return (
    <svg
      aria-hidden
      className={styles.grips}
      width="88"
      height="22"
      fill="none"
      stroke="currentColor"
    >
      <path
        d="M12 4 5 11l7 7M76 4l7 7-7 7"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Daylight({
  children,
  dissolve,
  intro,
  note,
  autoplay,
}: {
  children: ReactNode;
  dissolve: ReactNode;
  intro: string;
  note: string;
  autoplay: boolean;
}) {
  const { t } = useTranslation("publicSite");
  const { detail, root, poster, surface, live, move, moveToHour, settle } = useVisitorSun(
    !usePrefersReducedMotion() && autoplay,
  );
  const drag = useRef<{
    id: number;
    offset: number;
    sun: boolean;
    at: number;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);

  const arrived = live !== undefined && live.phase !== "coming";
  const hour = live?.scene.hour ?? NOON;
  // On the way there the words of the first picture fade out where they stand.
  const wordsHour = arrived ? hour : NOON;
  const minute = Math.round(wordsHour * 6) * 10;
  const reading = minute / 60;
  const measuredAt = `${String(7 + Math.floor(reading)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  const kind = minute % 60 ? "estimated" : "measured";
  const readingText = t("hero.used", { percent: Math.round(blend(yields, reading) * 100) });

  const at = live?.scene.view.at ?? 0;
  const height = live ? heightAt(live.scene.view.curve, at) : 1;
  const down = height < 0;
  const sky = skyAt(height);
  const visitorClock = live && new Date(live.scene.time).toTimeString().slice(0, 5);
  // At night the words say why the field is dark. The hour then has no stage of the day to share.
  const night = live?.phase === "now" && down;
  const darkAllDay = live !== undefined && isDarkAllDay(live.today);
  const where = t(!night ? "hero.yourTime" : darkAllDay ? "hero.downAllDay" : "hero.down", {
    time: visitorClock,
  });
  const noteText = t(`hero.${kind}${arrived && !down ? "Stage" : "Note"}`, { time: measuredAt });

  // The plot starts as the whole recorded day and moves under the visitor's curve.
  const edge = (recordedHour: number) => {
    const even = recordedHour / END;
    if (!live) return even;
    return even + (placeOnCurve(live.today, recordedHour) - even) * live.scene.spread;
  };
  const [plotFrom, plotTo] = [edge(0), edge(END)];
  const onPlot = (recordedHour: number) => plotFrom + ((plotTo - plotFrom) * recordedHour) / END;
  const position = {
    ...fixed,
    "--dot": onPlot(hour),
    "--dot-yield": blend(heights, hour) / 100,
    "--at": at,
    "--mask": live && `url("${live.mask}")`,
    "--height": height,
    "--low": sky.low,
    "--day": sky.day,
    "--light": sky.light,
    "--warmth": sky.warmth,
  } as CSSProperties;

  const wordsAt = arrived ? onPlot(hour) : NOON / END;
  const [wordsFrom, wordsTo] = arrived ? [plotFrom, plotTo] : [0, 1];
  // The curve bends upward, so it is highest at one end of the words. Raise them past that end.
  const lift = (from: number, to: number) => {
    const ends = [from, to].map((x) =>
      blend(heights, Math.max(0, Math.min(END, ((x - wordsFrom) / (wordsTo - wordsFrom)) * END))),
    );
    return `${Math.max(0, blend(heights, wordsHour) - Math.min(...ends))}%`;
  };
  // A low sun has its handle at the height of the words, and near its rise or set a bright glow as
  // well, so they keep more distance.
  const besideHandle = 50 * Math.max(0, Math.min(1, (0.65 - height) / 0.2));
  const besideGlow = 130 * sky.warmth * Math.abs(2 * at - 1);
  const beside = arrived ? 14 + besideHandle + besideGlow : 14;
  const wordsPosition = {
    "--time": `${wordsAt * 100}%`,
    "--yield": `${blend(heights, wordsHour)}%`,
    "--lift": wordsAt > 0.5 ? lift(wordsAt - 0.52, wordsAt) : lift(wordsAt, wordsAt + 0.52),
    "--lift-narrow": lift(wordsAt * 0.25, wordsAt * 0.25 + 0.75),
    "--beside": `${beside}px`,
  } as CSSProperties;

  function moveToPlace(place: number) {
    if (!live) return;
    const { from, to } = live.today;
    move(from + Math.max(0, Math.min(1, place)) * (to - from));
  }

  function follow(event: PointerEvent<HTMLElement>, gesture: NonNullable<typeof drag.current>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - gesture.offset - rect.left) / rect.width;
    if (!gesture.sun) return moveToPlace(x);
    // Pulling the sun up brings it toward the middle of the day as well.
    const up = Math.max(0, gesture.y - event.clientY) / rect.width;
    const toNoon = 0.5 - gesture.at;
    moveToPlace(x + Math.sign(toNoon) * Math.min(up, Math.abs(toNoon)));
  }

  return (
    <section
      ref={root}
      data-public-opening=""
      data-live={live ? "" : undefined}
      data-movable={arrived ? "" : undefined}
      data-down={live && down ? "" : undefined}
      className={`public-teal relative isolate min-h-svh overflow-hidden ${styles.hero}`}
      style={position}
      onPointerDown={(event) => {
        if (
          !arrived ||
          !event.isPrimary ||
          event.button !== 0 ||
          (event.target as Element).closest("a")
        )
          return;
        const onHandle = (event.target as Element).closest("[data-handle]");
        const sun = onHandle?.hasAttribute("data-sun") ?? false;
        const rect = event.currentTarget.getBoundingClientRect();
        // The handle stays on the screen when the sun is at its edge, so measure from the sun.
        const offset = onHandle ? event.clientX - rect.left - at * rect.width : 0;
        const active = event.pointerType !== "touch";
        const gesture = {
          id: event.pointerId,
          sun,
          at,
          active,
          x: event.clientX,
          y: event.clientY,
          offset,
        };
        drag.current = gesture;
        event.currentTarget.setPointerCapture(event.pointerId);
        if (active && !onHandle) follow(event, gesture);
      }}
      onPointerMove={(event) => {
        const gesture = drag.current;
        if (gesture?.id !== event.pointerId) return;
        if (!gesture.active) {
          const dx = Math.abs(event.clientX - gesture.x);
          const dy = Math.abs(event.clientY - gesture.y);
          if (Math.max(dx, dy) < 5 || (!gesture.sun && dx < dy)) return;
          gesture.active = true;
        }
        follow(event, gesture);
      }}
      onPointerUp={(event) => {
        const gesture = drag.current;
        if (gesture?.id !== event.pointerId) return;
        drag.current = null;
        if (!gesture.active) {
          if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 10) return;
          if (!gesture.sun) follow(event, gesture);
        }
        settle();
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        if (drag.current.active) settle();
        drag.current = null;
      }}
    >
      <div className={styles.picture}>
        <div className={styles.crop}>
          <picture>
            <source
              type={`image/${renderSet.format}`}
              media={PHONE}
              srcSet={stillSources(NOON_INDEX, true)}
              sizes={PHONE_SIZES}
            />
            <source media={PHONE} srcSet={fallbackUrl(true)} />
            <source
              type={`image/${renderSet.format}`}
              srcSet={stillSources(NOON_INDEX, false)}
              sizes="max(100vw, 160svh)"
            />
            <Image
              ref={poster}
              fill
              unoptimized
              loading="eager"
              fetchPriority="high"
              src={fallbackUrl(false)}
              alt={t("hero.field")}
              draggable={false}
            />
          </picture>
          <canvas hidden ref={surface} aria-hidden />
          <div ref={detail} className={styles.detail} aria-hidden />
          <div className={styles.haze} aria-hidden />
        </div>

        {live ? (
          <LiveSky curve={live.scene.view.curve} />
        ) : (
          <>
            <svg
              aria-hidden
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              className={styles.arc}
              fill="none"
            >
              <polyline points={wideArc} vectorEffect="non-scaling-stroke" />
              <polyline points={phoneArc} vectorEffect="non-scaling-stroke" />
            </svg>
            <div className={styles.noon} />
          </>
        )}
      </div>
      {dissolve}
      <div className={styles.shade} />
      <div className={`public-wrap ${styles.copy}`}>{children}</div>
      {arrived && (
        <>
          <input
            type="range"
            min={0.5}
            max={END}
            step={0.5}
            value={Math.round(hour * 2) / 2}
            aria-label={t("hero.move")}
            aria-valuetext={[
              night ? where : where + ".",
              night && !darkAllDay && t("hero.raise"),
              readingText,
              noteText,
            ]
              .filter(Boolean)
              .join(" ")}
            onChange={(event) => {
              moveToHour(event.currentTarget.valueAsNumber);
              settle();
            }}
            className={styles.slider}
          />
          <div data-handle data-sun data-empty={darkAllDay || undefined} className={styles.sun}>
            <Grips />
          </div>
          {!night && (
            <p className={styles.clock} data-low={height < 0.5 || undefined}>
              {where}
            </p>
          )}
        </>
      )}
      <div className={styles.plot}>
        <div
          key={arrived ? "visitor" : "picture"}
          className={styles.reading}
          style={wordsPosition}
          data-arrived={arrived || undefined}
          data-leaving={live && !arrived && live.scene.spread > 0 ? "" : undefined}
        >
          <p data-flip={wordsAt > 0.5 || undefined} data-night={night || undefined}>
            {night && (
              <span className={styles.raise}>
                <strong>{where}</strong>
                {!darkAllDay && (
                  <>
                    {" "}
                    <span className={styles.keys}>{t("hero.raise")}</span>
                    <span className={styles.touch}>{t("hero.raiseTouch")}</span>
                  </>
                )}
              </span>
            )}
            {readingText} <span className={styles.note}>{noteText}</span>
          </p>
        </div>
        <svg aria-hidden viewBox="0 0 1000 100" preserveAspectRatio="none" className={styles.line}>
          <polyline
            points={heights.map((y, i) => `${onPlot(i) * 1000},${y}`).join(" ")}
            fill="none"
            stroke="#fff381"
            strokeWidth={2}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div aria-hidden data-handle className={styles.dot}></div>
      </div>
      <div className={styles.notes}>
        {intro && <p>{intro}</p>}
        <p className={styles.credit}>
          {note} {t("hero.drawn")}
        </p>
      </div>
    </section>
  );
}
