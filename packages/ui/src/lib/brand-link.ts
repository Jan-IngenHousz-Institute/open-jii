import { cn } from "@repo/ui/lib/utils";

// The gold outline contrasts with both the brand chrome and the hero scrim.
export function brandLinkClass(styles?: string) {
  return cn(
    "rounded-sm",
    styles,
    "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-accent",
  );
}
