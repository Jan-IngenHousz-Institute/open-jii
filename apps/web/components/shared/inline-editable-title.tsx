"use client";

import { Check, Pencil, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { CardTitle } from "@repo/ui/components/card";
import { Input } from "@repo/ui/components/input";
import { cva } from "@repo/ui/lib/utils";

interface InlineEditableTitleProps {
  name: string;
  hasAccess?: boolean;
  onSave: (newName: string) => Promise<void>;
  isPending?: boolean;
  /** Section icon rendered before the title (replaces the page breadcrumb). */
  icon?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  /** When true, actions render right after the title instead of pushed to the row's far end. */
  actionsInline?: boolean;
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
}

const titleVariants = cva(
  "min-w-0 break-words text-2xl leading-tight transition-all duration-300",
  {
    variants: {
      editable: {
        true: "hover:bg-muted -ml-2 cursor-pointer rounded-md px-2 group",
        false: "",
      },
    },
    defaultVariants: {
      editable: false,
    },
  },
);

export function InlineEditableTitle({
  name,
  hasAccess = false,
  onSave,
  isPending = false,
  icon,
  badges,
  actions,
  actionsInline = false,
  headingLevel,
}: InlineEditableTitleProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editedTitle, setEditedTitle] = useState("");

  const handleClick = () => {
    if (hasAccess) {
      setEditedTitle(name);
      setIsEditing(true);
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    setEditedTitle("");
  };

  const handleSave = async () => {
    if (!editedTitle.trim() || editedTitle === name) {
      setIsEditing(false);
      return;
    }

    try {
      await onSave(editedTitle);
    } catch {
      // The page's own toast says why; the editor stays open with what was typed.
      return;
    }
    setIsEditing(false);
  };

  const handleBlur = (e: React.FocusEvent) => {
    const next = e.relatedTarget as HTMLElement | null;
    if (next?.dataset.role === "edit-action") return;
    handleCancel();
  };

  return (
    <div
      className={
        actionsInline
          ? "flex flex-wrap items-center gap-2"
          : "flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      }
    >
      {/* The basis is what breaks the row: below it the badges and actions wrap underneath,
          above it a long title wraps inside itself, as it always has. */}
      <div
        className={
          actionsInline
            ? "flex min-w-0 items-center gap-2"
            : "flex min-w-0 flex-1 basis-80 items-center gap-2"
        }
      >
        {icon ? <span className="text-muted-foreground shrink-0">{icon}</span> : null}
        {isEditing ? (
          <div className="flex flex-1 items-center gap-2">
            <Input
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSave();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  handleCancel();
                }
              }}
              className="min-w-0 flex-1 text-2xl font-semibold sm:min-w-[300px]"
              disabled={isPending}
              autoFocus
              onBlur={handleBlur}
            />
            <Button
              variant="secondary"
              onClick={handleCancel}
              disabled={isPending}
              data-role="edit-action"
              aria-label="Cancel"
            >
              <X className="h-6 w-6" />
            </Button>
            <Button
              onClick={handleSave}
              disabled={isPending}
              data-role="edit-action"
              aria-label="Save"
            >
              <Check className="h-6 w-6" />
            </Button>
          </div>
        ) : (
          <CardTitle
            role={headingLevel ? "heading" : undefined}
            aria-level={headingLevel}
            className={titleVariants({ editable: hasAccess })}
            onClick={handleClick}
          >
            {name}
            {hasAccess && (
              <Pencil className="text-muted-foreground ml-2 inline h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
            )}
          </CardTitle>
        )}
      </div>

      {(badges ?? actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {badges}
          {actions}
        </div>
      )}
    </div>
  );
}
