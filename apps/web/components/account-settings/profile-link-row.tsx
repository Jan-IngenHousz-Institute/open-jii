"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Trash2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { cn } from "@repo/ui/lib/utils";

export interface Row {
  key: number;
  label: string;
  url: string;
}

export interface RowErrors {
  label?: string;
  url?: string;
}

// A string id: dnd-kit treats a row keyed 0 as no item at all.
export const sortableId = (key: number) => `link-${key}`;

interface ProfileLinkRowProps {
  row: Row;
  position: number;
  fieldId: string;
  rowErrors: RowErrors;
  canReorder: boolean;
  isPending: boolean;
  onChange: (key: number, field: "label" | "url", value: string) => void;
  onRemove: (key: number) => void;
}

export function ProfileLinkRow({
  row,
  position,
  fieldId,
  rowErrors,
  canReorder,
  isPending,
  onChange,
  onRemove,
}: ProfileLinkRowProps) {
  const { t } = useTranslation("account");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId(row.key),
    disabled: !canReorder || isPending,
  });
  const labelId = `${fieldId}-label-${row.key}`;
  const urlId = `${fieldId}-url-${row.key}`;
  const label = row.label.trim();

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex items-start gap-2", isDragging && "opacity-40")}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="text-muted-foreground hover:text-foreground cursor-grab touch-none active:cursor-grabbing"
        disabled={!canReorder || isPending}
        aria-label={
          label
            ? t("settings.ProfileInformationCard.reorderLinkNamed", { label })
            : t("settings.ProfileInformationCard.reorderLinkNumbered", { number: position + 1 })
        }
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
      </Button>
      <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        <div className="space-y-1">
          <label htmlFor={labelId} className="sr-only">
            {`${t("settings.ProfileInformationCard.linkLabel")} ${position + 1}`}
          </label>
          <Input
            id={labelId}
            autoFocus={position === 0}
            value={row.label}
            placeholder={t("settings.ProfileInformationCard.linkLabel")}
            onChange={(event) => onChange(row.key, "label", event.target.value)}
            disabled={isPending}
            aria-invalid={rowErrors.label ? true : undefined}
            aria-describedby={rowErrors.label ? `${labelId}-error` : undefined}
          />
          {rowErrors.label ? (
            <p id={`${labelId}-error`} className="text-destructive text-xs">
              {rowErrors.label}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <label htmlFor={urlId} className="sr-only">
            {`${t("settings.ProfileInformationCard.linkAddress")} ${position + 1}`}
          </label>
          <Input
            id={urlId}
            type="url"
            value={row.url}
            placeholder={t("settings.ProfileInformationCard.linkAddress")}
            onChange={(event) => onChange(row.key, "url", event.target.value)}
            disabled={isPending}
            aria-invalid={rowErrors.url ? true : undefined}
            aria-describedby={rowErrors.url ? `${urlId}-error` : undefined}
          />
          {rowErrors.url ? (
            <p id={`${urlId}-error`} className="text-destructive text-xs">
              {rowErrors.url}
            </p>
          ) : null}
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onRemove(row.key)}
        disabled={isPending}
        aria-label={
          label
            ? t("settings.ProfileInformationCard.removeLinkNamed", { label })
            : t("settings.ProfileInformationCard.removeLinkNumbered", { number: position + 1 })
        }
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </li>
  );
}
