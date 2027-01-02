import React, { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useMotionLevel } from "~/shared/ui/hooks/use-motion-level";

const TICK_MS = 1000;

interface TimeLineProps {
  /** Advances once a second. */
  elapsedMs: number;
  totalMs: number;
  accessibilityLabel: string;
}

/** Fills over the scheduled time, so a person sees how long to hold still. */
export function TimeLine({ elapsedMs, totalMs, accessibilityLabel }: TimeLineProps) {
  const isStill = useMotionLevel() === "none";
  const filled = useSharedValue(Math.min(1, elapsedMs / totalMs));

  useEffect(() => {
    const target = Math.min(totalMs, elapsedMs + TICK_MS);
    filled.value = isStill
      ? Math.min(1, elapsedMs / totalMs)
      : withTiming(target / totalMs, {
          duration: Math.max(0, target - elapsedMs),
          easing: Easing.linear,
        });
  }, [elapsedMs, filled, isStill, totalMs]);

  const style = useAnimatedStyle(() => ({ width: `${100 * filled.value}%` }));

  return (
    <View
      testID="time-line"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      className="bg-border h-[6px] overflow-hidden rounded-full"
    >
      <Animated.View className="bg-primary h-[6px] rounded-full" style={style} />
    </View>
  );
}
