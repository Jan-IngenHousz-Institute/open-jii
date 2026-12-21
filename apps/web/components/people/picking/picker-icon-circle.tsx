import type { LucideIcon } from "lucide-react";

/** The round icon at the start of a picker's row that shows no person. */
export function PickerIconCircle({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <div className="bg-muted flex h-9 w-9 shrink-0 items-center justify-center rounded-full border">
      <Icon className="text-muted-foreground h-4 w-4" />
    </div>
  );
}
