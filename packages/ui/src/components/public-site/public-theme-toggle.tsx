"use client";

import { useRef, useSyncExternalStore } from "react";

import { cn } from "../../lib/utils";
import { ThemeToggle, useTheme } from "../theme";
import { fadeTheme } from "./fade-theme";

const subscribeToNothing = () => () => undefined;

interface PublicThemeToggleProps {
  labels: { switchToLight: string; switchToDark: string };
  className?: string;
  showLabel?: boolean;
}

/** The light and dark button of the public pages. Absent without scripts, since it needs them. */
export function PublicThemeToggle({ labels, className, showLabel }: PublicThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  // The page follows a moment later, so a second press goes by the first one, not by the page.
  const lastPress = useRef<{ wanted: string }>(null);
  const isHydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  if (!isHydrated) return null;

  return (
    // The button is the platform's own and switches at once. This takes the click before it does.
    <span
      className="contents"
      onClickCapture={(event) => {
        event.stopPropagation();
        const from = lastPress.current?.wanted ?? resolvedTheme;
        const press = { wanted: from === "dark" ? "light" : "dark" };
        lastPress.current = press;
        fadeTheme(() => {
          if (lastPress.current !== press) return;
          setTheme(press.wanted);
          lastPress.current = null;
        });
      }}
    >
      <ThemeToggle
        showLabel={showLabel}
        className={cn(
          "hover:bg-transparent focus-visible:border-transparent focus-visible:ring-0 dark:hover:bg-transparent",
          "focus-visible:outline-ring focus-visible:outline-solid focus-visible:outline-[3px] focus-visible:outline-offset-[3px]",
          className,
        )}
        labels={{
          // The words beside the icon say what a screen reader says.
          toggle: resolvedTheme === "dark" ? labels.switchToLight : labels.switchToDark,
          ...labels,
        }}
      />
    </span>
  );
}
