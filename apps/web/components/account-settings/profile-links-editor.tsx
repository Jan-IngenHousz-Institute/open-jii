"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Check, Plus, X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useId, useRef, useState } from "react";
import { parseApiError } from "~/util/apiError";

import type { ProfileLink } from "@repo/api/domains/user/user.schema";
import {
  PROFILE_LINK_LABEL_MAX_LENGTH,
  PROFILE_LINK_URL_MAX_LENGTH,
  PROFILE_LINKS_MAX,
  zProfileLinks,
} from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card } from "@repo/ui/components/card";

import type { Row, RowErrors } from "./profile-link-row";
import { ProfileLinkRow, sortableId } from "./profile-link-row";

interface ProfileLinksEditorProps {
  links: ProfileLink[];
  onSave: (links: ProfileLink[], startedFrom: ProfileLink[]) => Promise<void>;
  /** Ends the edit by the tick, the cross or Escape; the field returns focus to its opener. */
  onClose: () => void;
  isPending: boolean;
}

const isBlank = (row: Row) => !row.label.trim() && !row.url.trim();

// With no links yet, the editor opens on one blank row to type into.
const rowsFor = (links: ProfileLink[]): Row[] =>
  links.length > 0
    ? links.map((link, index) => ({ key: index, label: link.label, url: link.url }))
    : [{ key: 0, label: "", url: "" }];

export function ProfileLinksEditor({ links, onSave, onClose, isPending }: ProfileLinksEditorProps) {
  const { t } = useTranslation("account");
  const headingId = useId();
  const fieldId = useId();
  const [rows, setRows] = useState(() => rowsFor(links));
  // What the rows were copied from, sent with each save; a refetch while open leaves it.
  const [startedFrom] = useState(links);
  const [nextKey, setNextKey] = useState(Math.max(links.length, 1));
  const [errors, setErrors] = useState<Record<number, RowErrors>>({});
  const isDragging = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const updateRow = (key: number, field: "label" | "url", value: string) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
    setErrors((current) => ({ ...current, [key]: { ...current[key], [field]: undefined } }));
  };

  const addRow = () => {
    setRows((current) => [...current, { key: nextKey, label: "", url: "" }]);
    setNextKey((key) => key + 1);
  };

  const removeRow = (key: number) => {
    setRows((current) => current.filter((row) => row.key !== key));
    setErrors((current) => ({ ...current, [key]: {} }));
  };

  const handleDragStart = () => {
    isDragging.current = true;
  };

  const handleDragCancel = () => {
    isDragging.current = false;
  };

  // The order is part of the unsaved edit: the tick saves it, the cross drops it.
  const handleDragEnd = (event: DragEndEvent) => {
    isDragging.current = false;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setRows((current) => {
      const from = current.findIndex((row) => sortableId(row.key) === active.id);
      const to = current.findIndex((row) => sortableId(row.key) === over.id);
      return from < 0 || to < 0 ? current : arrayMove(current, from, to);
    });
  };

  const tooLong = (max: number, value: string) =>
    t("settings.ProfileInformationCard.tooLong", { max, count: value.trim().length });

  const saveLinks = async () => {
    const kept = rows.filter((row) => !isBlank(row));
    const parsed = zProfileLinks.safeParse(
      kept.map((row) => ({ label: row.label, url: row.url.trim() })),
    );

    if (!parsed.success) {
      const next: Record<number, RowErrors> = {};
      for (const issue of parsed.error.issues) {
        const [index, field] = issue.path;
        const row = typeof index === "number" ? kept[index] : undefined;
        if (!row || (field !== "label" && field !== "url")) continue;
        const rowErrors = (next[row.key] ??= {});
        if (rowErrors[field]) continue;
        if (field === "label") {
          rowErrors.label =
            issue.code === "too_big"
              ? tooLong(PROFILE_LINK_LABEL_MAX_LENGTH, row.label)
              : t("settings.ProfileInformationCard.linkLabelMissing");
        } else {
          rowErrors.url =
            issue.code === "too_big"
              ? tooLong(PROFILE_LINK_URL_MAX_LENGTH, row.url)
              : t("settings.ProfileInformationCard.linkAddressInvalid");
        }
      }
      setErrors(next);
      return;
    }

    try {
      await onSave(parsed.data, startedFrom);
    } catch (error) {
      // The page's own toast says why. A list changed elsewhere closes the editor onto the list
      // now stored; any other failure keeps the rows as typed.
      if (parseApiError(error)?.code === "CONFLICT") onClose();
      return;
    }
    onClose();
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Escape while an input method is composing belongs to it, not to the editor.
    if (event.nativeEvent.isComposing) return;
    // Escape during a drag belongs to dnd-kit, which cancels the drag and keeps the editor open.
    if (event.key === "Escape" && !isDragging.current) {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <Card
      className="gap-3 p-3"
      role="group"
      aria-labelledby={headingId}
      onKeyDown={handleEditorKeyDown}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={headingId} className="text-muted-foreground text-xs font-medium uppercase">
          {t("settings.ProfileInformationCard.linksHeading")}
        </h3>
        <span className="text-muted-foreground text-xs">
          {t("settings.ProfileInformationCard.countOfMax", {
            count: rows.length,
            max: PROFILE_LINKS_MAX,
          })}
        </span>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext
          items={rows.map((row) => sortableId(row.key))}
          strategy={verticalListSortingStrategy}
        >
          <ul className="space-y-3">
            {rows.map((row, position) => (
              <ProfileLinkRow
                key={row.key}
                row={row}
                position={position}
                fieldId={fieldId}
                rowErrors={errors[row.key] ?? {}}
                canReorder={rows.length > 1}
                isPending={isPending}
                onChange={updateRow}
                onRemove={removeRow}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {rows.length < PROFILE_LINKS_MAX ? (
          <Button type="button" variant="outline" size="sm" onClick={addRow} disabled={isPending}>
            <Plus aria-hidden />
            {t("settings.ProfileInformationCard.addLink")}
          </Button>
        ) : (
          <p className="text-muted-foreground text-xs">
            {t("settings.ProfileInformationCard.linksLimit")}
          </p>
        )}
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={() => onClose()}
            disabled={isPending}
            aria-label={t("settings.cancel")}
          >
            <X className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            onClick={() => void saveLinks()}
            disabled={isPending}
            aria-label={t("settings.save")}
          >
            <Check className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
