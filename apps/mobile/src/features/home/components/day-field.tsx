import { ChevronLeft, ChevronRight } from "lucide-react-native";
import React, { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  ZoomIn,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import {
  MINUTE,
  clock,
  dayWindow,
  localNoon,
  positionReadings,
  toMinute,
} from "~/features/home/day";
import type { readingTimes } from "~/features/home/day";
import { useSunMove } from "~/features/home/hooks/use-sun-move";
import { useTranslation } from "~/shared/i18n";
import { HEADER_MAX_FONT_SCALE } from "~/shared/ui/header-font-scale";
import { useMotionLevel } from "~/shared/ui/hooks/use-motion-level";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { dayStage, heightAt, skyAt, sunDay, sunView } from "@repo/sun";
import type { Place } from "@repo/sun";

import { DayCurve } from "./day-curve";
import { DayPicture } from "./day-picture";
import type { DaySun } from "./day-picture";

/** The horizon in the pictures. */
const HORIZON = 0.505;
const RISE = 122 / 356;
/** The clock label sits this far above the sun and is this tall at normal text size. */
const LABEL_GAP = 27;
const LABEL = 28;
/** Keeps the handle and the dots inside the picture. */
const HANDLE_EDGE = 46;
const DOT_EDGE = 6;
/** The numbers below the picture follow the finger at this pace. The picture itself has no limit. */
const PICK_MS = 100;

interface ReadingDotsProps {
  dots: { id: string; x: number; y: number; uploaded: boolean }[];
  /** The first ones, up to the chosen time, stand out. */
  passed: number;
}

const ReadingDots = React.memo(function ReadingDots({ dots, passed }: ReadingDotsProps) {
  const { brandChrome: ink, brandAccent: gold } = useThemeColors();
  return dots.map(({ id, x, y, uploaded }, index) => (
    <Circle
      key={id}
      cx={x}
      cy={y}
      r={3.35}
      fill={uploaded ? gold : ink}
      stroke={uploaded ? ink : gold}
      strokeWidth={uploaded ? 0.8 : 1.75}
      opacity={index < passed ? 1 : 0.2}
    />
  ));
});

interface DayFieldProps {
  compact: boolean;
  place: Place;
  rows: ReturnType<typeof readingTimes>;
  /** This minute, and the chosen minute before it, in epoch milliseconds. */
  now: number;
  selected: number | null;
  onSelect: (time: number | null) => void;
  spokenSummary: string;
  arrival?: { id: string; at: number };
}

export function DayField({
  compact,
  place,
  rows,
  now,
  selected,
  onSelect,
  spokenSummary,
  arrival,
}: DayFieldProps) {
  const { width, height: screenHeight, fontScale } = useWindowDimensions();
  const { brandChromeForeground: light } = useThemeColors();
  const motion = useMotionLevel();
  const { t } = useTranslation("home");
  const height = Math.max(254, Math.min(screenHeight * (compact ? 0.335 : 0.39), width * 0.9, 410));
  const horizon = height * HORIZON;
  const label = LABEL * Math.min(fontScale, HEADER_MAX_FONT_SCALE);
  const rise = Math.min(height * RISE, horizon - LABEL_GAP - label - 3);

  const noon = localNoon(now);
  const day = useMemo(() => sunDay(noon, place), [noon, place]);
  const { from, to } = dayWindow(day, rows, now);
  const view = useMemo(() => sunView(place, from, to, now), [place, from, to, now]);
  const scene = [noon, place.latitude, place.longitude].join();
  const move = useSunMove(view, scene, motion === "none");
  const { shown, progress } = move;

  const shownTime = selected ?? now;
  const time = useSharedValue(shownTime);
  const held = useRef(false);
  useEffect(() => {
    if (!held.current) time.value = shownTime;
  }, [shownTime, time]);

  const sun = useDerivedValue<DaySun>(() => {
    const at = Math.max(0, Math.min(1, (time.value - from) / (to - from)));
    const now = shown(at, progress.value);
    const h = heightAt(now.curve, now.at);
    return {
      ...skyAt(h),
      x: now.at * width,
      y: horizon - h * rise,
      at: now.at,
      peak: Math.max(...now.curve),
      stage: dayStage(day, time.value),
      done: now.done,
    };
  });
  const handle = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.max(HANDLE_EDGE, Math.min(width - HANDLE_EDGE, sun.value.x)) - 52 },
      { translateY: Math.min(sun.value.y, horizon - 4) - 76 },
    ],
  }));
  const isDown = (y: number) => {
    "worklet";
    return y > horizon + 0.02 * rise;
  };
  const upRing = useAnimatedStyle(() => ({ opacity: isDown(sun.value.y) ? 0 : 1 }));
  const downRing = useAnimatedStyle(() => ({ opacity: isDown(sun.value.y) ? 0.8 : 0 }));
  const arrived = useAnimatedStyle(() => ({ opacity: Math.max(0, 2 * sun.value.done - 1) }));

  const dots = useMemo(
    () =>
      positionReadings(rows, from, to, width - 2 * DOT_EDGE).map((point) => {
        const x = DOT_EDGE + point.x * (width - 2 * DOT_EDGE);
        // Night readings stay at the horizon, above the page.
        const y = Math.min(horizon - heightAt(view.curve, x / width) * rise, horizon - 4);
        return { ...point, id: point.ids[0], x, y: y + LABEL_GAP + point.level * 9 };
      }),
    [rows, from, to, width, view.curve, horizon, rise],
  );
  const dotsTop = Math.min(horizon, ...dots.map(({ y }) => y)) - DOT_EDGE;
  const dotsHeight = Math.max(horizon, ...dots.map(({ y }) => y)) + DOT_EDGE - dotsTop;
  const passed = selected === null ? dots.length : dots.filter((d) => d.time <= selected).length;
  const target = arrival && dots.find((dot) => dot.ids.includes(arrival.id));

  const pick = (value: number) => {
    const minute = toMinute(value);
    onSelect(minute >= now ? null : Math.max(from, minute));
  };
  const hold = (holding: boolean) => {
    held.current = holding;
    if (holding) move.settle();
  };
  const active = useSharedValue(false);
  const picked = useSharedValue(0);
  const pan = Gesture.Pan()
    .activeOffsetX([-8, 8])
    .failOffsetY([-10, 10])
    .onStart(() => {
      active.value = true;
      scheduleOnRN(hold, true);
    })
    .onUpdate(({ x }) => {
      const value = Math.min(now, Math.max(from, from + (x / width) * (to - from)));
      if (time.value === value) return;
      time.value = value;
      if (Date.now() - picked.value < PICK_MS) return;
      picked.value = Date.now();
      scheduleOnRN(pick, value);
    })
    .onFinalize(() => {
      if (!active.value) return;
      active.value = false;
      scheduleOnRN(hold, false);
      scheduleOnRN(pick, time.value);
    });

  const curveBox = { sun, width, height, horizon, rise };
  return (
    <View className="bg-brand-chrome overflow-hidden" style={{ height }}>
      <DayPicture
        height={height}
        sun={sun}
        curve={
          <>
            {move.from && <DayCurve view={move.from} leaving {...curveBox} />}
            <DayCurve view={view} {...curveBox} />
          </>
        }
        stage={dayStage(day, shownTime)}
        ahead={selected !== null}
        opening={move.from !== null}
        drift={motion === "full"}
      />
      <Animated.View pointerEvents="none" className="absolute" style={[{ top: dotsTop }, arrived]}>
        <Svg
          width={width}
          height={dotsHeight}
          viewBox={`0 ${dotsTop} ${width} ${dotsHeight}`}
          accessible={false}
        >
          <ReadingDots dots={dots} passed={passed} />
        </Svg>
      </Animated.View>
      {target && motion !== "none" && (
        <Animated.View
          key={arrival.at}
          pointerEvents="none"
          entering={ZoomIn.duration(260)}
          className="border-brand-accent absolute h-[16px] w-[16px] rounded-full border-2"
          style={{ left: target.x - 8, top: target.y - 8 }}
        />
      )}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", width: 104, height: 100 }, handle]}
      >
        <Animated.View style={[{ position: "absolute", left: 30, top: 54 }, upRing]}>
          <Svg width={44} height={44}>
            <Circle cx={22} cy={22} r={21} stroke={light} strokeWidth={1.3} fill="none" />
          </Svg>
        </Animated.View>
        <Animated.View style={[{ position: "absolute", left: 30, top: 54 }, downRing]}>
          <Svg width={44} height={44}>
            <Circle
              cx={22}
              cy={22}
              r={21}
              stroke={light}
              strokeWidth={1.3}
              strokeDasharray="4 4"
              fill="none"
            />
          </Svg>
        </Animated.View>
        <View className="absolute flex-row justify-between" style={{ left: 8, right: 8, top: 65 }}>
          <ChevronLeft size={22} color={light} />
          <ChevronRight size={22} color={light} />
        </View>
        <View className="absolute inset-x-0 items-center" style={{ bottom: 24 + LABEL_GAP }}>
          <Text
            className="bg-brand-chrome text-brand-chrome-foreground rounded-lg px-2 py-0.5 font-mono text-base tabular-nums"
            maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          >
            {clock(shownTime)}
          </Text>
        </View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          style={StyleSheet.absoluteFill}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t("day.explore")}
          accessibilityValue={{ text: clock(shownTime) + ". " + spokenSummary }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) =>
            pick(shownTime + (e.nativeEvent.actionName === "increment" ? 10 : -10) * MINUTE)
          }
        />
      </GestureDetector>
    </View>
  );
}
