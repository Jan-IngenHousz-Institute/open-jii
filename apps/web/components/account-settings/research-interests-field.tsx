"use client";

import { SortableChipList } from "@/components/shared/sortable-chips/sortable-chip-list";
import { Plus, X } from "lucide-react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import {
  PROFILE_INTEREST_MAX_LENGTH,
  PROFILE_INTERESTS_MAX,
  zProfileInterests,
} from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

interface ResearchInterestsFieldProps {
  interests: string[];
  /** The new list, and the list it was computed from. */
  onSave: (interests: string[], startedFrom: string[]) => Promise<void>;
  isPending?: boolean;
  readOnly?: boolean;
}

/** Where focus goes once the list has re-rendered after a change. */
type FocusTarget = { kind: "chip"; index: number } | { kind: "add" } | null;

export function ResearchInterestsField({
  interests,
  onSave,
  isPending = false,
  readOnly = false,
}: ResearchInterestsFieldProps) {
  const { t } = useTranslation("account");
  const headingId = useId();
  const inputId = useId();
  const errorId = useId();
  const [isAdding, setIsAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const removeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const handledFocus = useRef<FocusTarget>(null);
  // A dropped order shows at once and stays until the saved list arrives, or a failure undoes it.
  const [movedOrder, setMovedOrder] = useState<string[] | null>(null);
  const [storedInterests, setStoredInterests] = useState(interests);
  if (storedInterests !== interests) {
    setStoredInterests(interests);
    setMovedOrder(null);
  }
  const shown = movedOrder ?? interests;
  const atLimit = shown.length >= PROFILE_INTERESTS_MAX;
  useEffect(() => {
    if (!focusTarget || handledFocus.current === focusTarget) return;
    handledFocus.current = focusTarget;
    if (focusTarget.kind === "add") addRef.current?.focus();
    else removeRefs.current[focusTarget.index]?.focus();
  }, [focusTarget, interests, isAdding]);

  const closeInput = (focusAdd: boolean) => {
    setDraft("");
    setError(null);
    setIsAdding(false);
    if (focusAdd) setFocusTarget({ kind: "add" });
  };

  const add = async () => {
    const next = [...shown, draft];
    const parsed = zProfileInterests.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues.find((candidate) => candidate.path[0] === shown.length);
      if (issue?.code === "custom") {
        const duplicate = (issue.params as { duplicate?: string } | undefined)?.duplicate;
        setError(
          t("settings.ProfileInformationCard.interestDuplicate", {
            interest: duplicate ?? draft.trim(),
          }),
        );
      } else if (issue?.code === "too_big") {
        setError(
          t("settings.ProfileInformationCard.tooLong", {
            max: PROFILE_INTEREST_MAX_LENGTH,
            count: draft.trim().length,
          }),
        );
      } else {
        setError(t("settings.ProfileInformationCard.interestEmpty"));
      }
      return;
    }

    try {
      await onSave(parsed.data, shown);
    } catch {
      // The page's own toast says why; what was typed stays in the box.
      return;
    }

    setDraft("");
    setError(null);
    if (parsed.data.length >= PROFILE_INTERESTS_MAX) {
      // Add interest is gone at the limit, so focus lands on the last chip.
      setIsAdding(false);
      setFocusTarget({ kind: "chip", index: parsed.data.length - 1 });
    }
  };

  const remove = async (interest: string) => {
    const index = shown.indexOf(interest);
    const next = shown.filter((item) => item !== interest);
    try {
      await onSave(next, shown);
    } catch {
      return;
    }
    setFocusTarget(index < next.length ? { kind: "chip", index } : { kind: "add" });
  };

  // A drop that changed the order saves at once; a failure puts the stored order back.
  const saveOrder = async (order: string[], from: string[]) => {
    setMovedOrder(order);
    try {
      await onSave(order, from);
    } catch {
      // The page's own toast says why.
      setMovedOrder(null);
    }
  };

  const handleDraftChange = (event: ChangeEvent<HTMLInputElement>) => {
    setDraft(event.target.value);
    setError(null);
  };

  const handleDraftKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter and Escape while an input method is composing belong to it, not to the editor.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      // The box stays focused through a save, so a second Enter must not send it again.
      if (!isPending) void add();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeInput(true);
    }
  };

  return (
    <section aria-labelledby={headingId} className="space-y-2 px-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={headingId} className="text-muted-foreground text-xs font-medium uppercase">
          {t("settings.ProfileInformationCard.interestsHeading")}
        </h3>
        <span className="text-muted-foreground text-xs">
          {t("settings.ProfileInformationCard.countOfMax", {
            count: interests.length,
            max: PROFILE_INTERESTS_MAX,
          })}
        </span>
      </div>
      <SortableChipList
        ids={shown}
        onReorder={(order, from) => void saveOrder(order, from)}
        reorderable={!readOnly}
        waiting={isPending}
        label={(interest) => interest}
        handleLabel={(interest) =>
          t("settings.ProfileInformationCard.reorderInterest", { interest })
        }
        trailing={
          readOnly
            ? undefined
            : (interest, { index, copy, reordering }) =>
                copy ? (
                  <Button type="button" variant="ghost" size="icon-xs" tabIndex={-1}>
                    <X aria-hidden />
                  </Button>
                ) : (
                  // While a chip is lifted the remove buttons wait, so none acts on an order mid-move.
                  <Button
                    ref={(element) => {
                      removeRefs.current[index] = element;
                    }}
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void remove(interest)}
                    disabled={isPending || reordering}
                    aria-label={t("settings.ProfileInformationCard.removeInterest", { interest })}
                  >
                    <X aria-hidden />
                  </Button>
                )
        }
        after={(reordering) =>
          !atLimit && !readOnly ? (
            <li>
              {/* Hidden while a chip is lifted, so nothing is added to an order mid-move. */}
              {isAdding && !reordering ? (
                <>
                  <label htmlFor={inputId} className="sr-only">
                    {t("settings.ProfileInformationCard.addInterest")}
                  </label>
                  <Input
                    id={inputId}
                    value={draft}
                    onChange={handleDraftChange}
                    onBlur={() => closeInput(false)}
                    // Read-only rather than disabled, so focus stays here through each save.
                    readOnly={isPending}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errorId : undefined}
                    className="h-7 w-48"
                    autoFocus
                    onKeyDown={handleDraftKeyDown}
                  />
                </>
              ) : (
                <Button
                  ref={addRef}
                  type="button"
                  variant="dashed"
                  size="chip"
                  onClick={() => setIsAdding(true)}
                  disabled={isPending || reordering}
                >
                  <Plus aria-hidden />
                  {t("settings.ProfileInformationCard.addInterest")}
                </Button>
              )}
            </li>
          ) : null
        }
      />
      {error ? (
        <p id={errorId} className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {atLimit && !readOnly ? (
        <p className="text-muted-foreground text-xs">
          {t("settings.ProfileInformationCard.interestsLimit")}
        </p>
      ) : null}
    </section>
  );
}
