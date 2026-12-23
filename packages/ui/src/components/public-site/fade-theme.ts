import { flushSync } from "react-dom";

import "../../styles/fade-theme.css";

let running: ViewTransition | undefined;

/** Runs a change of theme as one short crossfade of the page, where the browser can and may. */
export function fadeTheme(change: () => void) {
  const mayMove = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!mayMove || !("startViewTransition" in document)) {
    change();
    return;
  }
  const root = document.documentElement;
  root.dataset.publicThemeFade = "";
  const transition = document.startViewTransition(() => flushSync(change));
  // A hidden tab or a second click ends it early, and the new theme is there all the same.
  running = transition;
  transition.ready.catch(() => undefined);
  void transition.finished.finally(() => {
    if (running === transition) delete root.dataset.publicThemeFade;
  });
}
