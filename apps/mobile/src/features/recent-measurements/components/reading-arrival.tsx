import { useIsFocused } from "expo-router";
import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useLastSavedStore } from "~/shared/stores/last-saved-store";
import { useMotionLevel } from "~/shared/ui/hooks/use-motion-level";

const DURATION = 260;
const TOP = 40;
const EMPTY: readonly string[] = [];

interface ScrollableList {
  scrollToOffset: (params: { offset: number; animated?: boolean }) => unknown;
}

// Claim a save only when it belongs to the focused list. The id window closes
// after the entrance so recycling a cell cannot play the animation again.
export function useReadingArrival(
  rows: readonly { id: string }[],
  list: RefObject<ScrollableList | null>,
) {
  const focused = useIsFocused();
  const motion = useMotionLevel();
  const { ids, savedAt, clear } = useLastSavedStore();
  const listed = savedAt !== null && rows.some((row) => ids.includes(row.id));
  const visible = focused && listed;
  const arriving = visible && motion !== "none" ? ids : EMPTY;
  const [atTop, setAtTop] = useState(true);
  useLayoutEffect(() => {
    if (listed) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [list, listed, savedAt, focused]);
  useEffect(() => {
    if (!visible) return;
    if (motion === "none") {
      clear();
      return;
    }
    const timeout = setTimeout(clear, DURATION);
    return () => clearTimeout(timeout);
  }, [visible, savedAt, motion, clear]);

  // The list keeps its place when rows change above it. That is right for somebody reading further
  // down, but at the top it would push a new or failed reading out of sight.
  const holdPlace = !atTop && !listed;
  const listProps = useMemo(
    () => ({
      maintainVisibleContentPosition: { disabled: !holdPlace },
      onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) =>
        setAtTop(nativeEvent.contentOffset.y < TOP),
    }),
    [holdPlace],
  );
  return { arriving, motion, listProps };
}

export function ReadingArrival({ children }: { children: React.ReactNode }) {
  return <Animated.View entering={FadeInDown.duration(DURATION)}>{children}</Animated.View>;
}
