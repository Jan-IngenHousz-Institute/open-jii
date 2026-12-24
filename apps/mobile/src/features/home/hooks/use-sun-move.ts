import { useCallback, useEffect, useState } from "react";
import { Easing, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { blendViews, firstView } from "@repo/sun";
import type { SunView } from "@repo/sun";

const WAIT_MS = 350;
const MOVE_MS = 1900;

/**
 * Moves the sun to where it is now: from the first view when the screen opens, and from the view
 * before when `scene` (the place and the day) changes. A new minute only updates the view.
 */
export function useSunMove(view: SunView, scene: string, still: boolean) {
  const [move, setMove] = useState<{
    run: number;
    scene: string;
    from: SunView | null;
    to: SunView;
  }>({ run: 1, scene, from: still ? null : firstView, to: view });
  // Each run counts on from the one before, so a new start needs no reset of the shared value.
  const progress = useSharedValue(0);

  if (still && move.from) setMove({ ...move, scene, from: null, to: view });
  else if (move.scene !== scene && !still && !move.from)
    setMove({ run: move.run + 1, scene, from: move.to, to: view });
  else if (move.scene !== scene || move.to !== view) setMove({ ...move, scene, to: view });

  const { run, from } = move;
  const finish = useCallback(
    (ended: number) => setMove((old) => (old.run === ended ? { ...old, from: null } : old)),
    [],
  );

  useEffect(() => {
    progress.value = withDelay(
      WAIT_MS,
      withTiming(run, { duration: MOVE_MS, easing: Easing.linear }, (finished) => {
        "worklet";
        if (finished) scheduleOnRN(finish, run);
      }),
    );
  }, [run, progress, finish]);

  /**
   * What to draw for a sun at `at` on the real curve. `done` is 1 when the move is over. The caller
   * reads `progress`, because Reanimated does not look for shared values inside another worklet.
   */
  const shown = (at: number, reached: number) => {
    "worklet";
    const real = { curve: view.curve, at };
    if (!from) return { ...real, done: 1 };
    const done = Math.max(0, Math.min(1, reached - run + 1));
    return { ...blendViews(from, real, done), done };
  };

  return { from, progress, shown, settle: () => finish(run) };
}
