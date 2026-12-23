import { useEffect } from "react";

/**
 * A named part of the page takes no input while it moves, so a press ends the change at once. A tap
 * then reaches what it is on, because its click comes after the finger lifts. A mouse click in the
 * same moment is lost: passing it on by script would click what the visitor did not.
 */
export function usePressEndsTransition() {
  useEffect(() => {
    const endTransition = () => {
      const running = "activeViewTransition" in document ? document.activeViewTransition : null;
      // React reports an error for a transition that is ended before it is ready.
      running?.ready.then(
        () => running.skipTransition(),
        () => undefined,
      );
    };
    document.addEventListener("pointerdown", endTransition, true);
    return () => document.removeEventListener("pointerdown", endTransition, true);
  }, []);
}
