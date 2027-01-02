import React, { useMemo } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import { CURVE_STEPS } from "@repo/sun";
import type { SunView } from "@repo/sun";

import { SKY_END } from "../../../../assets/day/day-pictures";
import type { DaySun } from "./day-picture";

interface DayCurveProps {
  view: SunView;
  sun: SharedValue<DaySun>;
  width: number;
  height: number;
  horizon: number;
  rise: number;
  /** Goes away while the sun moves to another curve. */
  leaving?: boolean;
}

/**
 * The line the sun follows. During a move the old line and the new line are stretched to the same
 * height and fade into each other, so the path itself is drawn only once.
 */
export function DayCurve({ view, sun, width, height, horizon, rise, leaving }: DayCurveProps) {
  const { brandChromeForeground } = useThemeColors();
  const { path, top } = useMemo(
    () => ({
      path: view.curve
        .map((h, n) => {
          const x = ((n / CURVE_STEPS) * width).toFixed(1);
          return `${n ? "L" : "M"}${x} ${(horizon - h * rise).toFixed(1)}`;
        })
        .join(""),
      top: Math.max(...view.curve),
    }),
    [view.curve, width, horizon, rise],
  );
  const style = useAnimatedStyle(() => {
    const { peak, done } = sun.value;
    return {
      opacity: leaving ? 1 - done : done,
      transform: [{ scaleY: top > 0.05 ? Math.max(0, peak / top) : 1 }],
    };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { transformOrigin: [0, horizon, 0] }, style]}>
      <Svg width={width} height={height * SKY_END}>
        <Path
          d={path}
          stroke={brandChromeForeground}
          strokeWidth={1.6}
          strokeDasharray="2 5"
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}
