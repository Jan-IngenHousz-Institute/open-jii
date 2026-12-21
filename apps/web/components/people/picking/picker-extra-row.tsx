"use client";

import type { LucideIcon } from "lucide-react";

import { Button } from "@repo/ui/components/button";

import { PickerIconCircle } from "./picker-icon-circle";

/** A row for something other than a search result, such as what was typed. */
export function PickerExtraRow({
  icon,
  title,
  detail,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="hover:bg-muted flex h-auto w-full items-start gap-3 whitespace-normal px-3 py-2.5 text-left"
    >
      <PickerIconCircle icon={icon} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        <div className="text-muted-foreground text-xs">{detail}</div>
      </div>
    </Button>
  );
}
