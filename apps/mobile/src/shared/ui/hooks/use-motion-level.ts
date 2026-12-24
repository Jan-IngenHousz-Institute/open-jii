import * as Device from "expo-device";
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

export type MotionLevel = "full" | "simple" | "none";

const GIB = 1024 ** 3;
const SLOW_PHONE_MEMORY = 4 * GIB;

/** Unknown memory counts as slow: a plain effect on a fast phone does no harm. */
export function isSlowPhone(totalMemory: number | null): boolean {
  return totalMemory === null || totalMemory <= SLOW_PHONE_MEMORY;
}

const slow = isSlowPhone(Device.totalMemory);

/**
 * How much may move. `none`: the person turned motion off, show the final
 * state at once. `simple`: opacity and transforms only, one light layer.
 */
export function useMotionLevel(): MotionLevel {
  // Known at once, so nothing moves before the answer below arrives.
  const [reduced, setReduced] = useState(useReducedMotion());

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => active && setReduced(value));
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  if (reduced) return "none";
  return slow ? "simple" : "full";
}
