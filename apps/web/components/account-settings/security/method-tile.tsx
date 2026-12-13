import type { ReactNode } from "react";

export function MethodTile({
  icon,
  iconTone = "muted",
  title,
  status,
  action,
  note,
}: {
  icon: ReactNode;
  iconTone?: "muted" | "secondary";
  title: string;
  status: ReactNode;
  action?: ReactNode;
  note?: string;
}) {
  return (
    <div className="@container rounded-lg border p-3.5">
      <div className="flex items-center gap-3">
        <div
          className={
            iconTone === "secondary"
              ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground"
              : "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
          }
        >
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs wrap-anywhere text-muted-foreground">{status}</p>
        </div>
        {action}
      </div>
      {note && <p className="mt-2.5 pl-13 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
