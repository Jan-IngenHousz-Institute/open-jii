"use client";

import { Plus, X } from "lucide-react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import {
  PROFILE_INTEREST_MAX_LENGTH,
  PROFILE_INTERESTS_MAX,
  zProfileInterests,
} from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

interface ResearchInterestsFieldProps {
  interests: string[];
  onSave: (interests: string[]) => Promise<void>;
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
  const atLimit = interests.length >= PROFILE_INTERESTS_MAX;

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
    const next = [...interests, draft];
    const parsed = zProfileInterests.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues.find((candidate) => candidate.path[0] === interests.length);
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
      await onSave(parsed.data);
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

  const remove = async (index: number) => {
    const next = interests.filter((_, position) => position !== index);
    try {
      await onSave(next);
    } catch {
      return;
    }
    setFocusTarget(index < next.length ? { kind: "chip", index } : { kind: "add" });
  };

  const handleDraftChange = (event: ChangeEvent<HTMLInputElement>) => {
    setDraft(event.target.value);
    setError(null);
  };

  const handleDraftKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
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
      <ul className="flex flex-wrap items-center gap-2">
        {interests.map((interest, index) => (
          <li key={interest}>
            <Badge variant="secondary">
              {interest}
              {readOnly ? null : (
                <Button
                  ref={(element) => {
                    removeRefs.current[index] = element;
                  }}
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void remove(index)}
                  disabled={isPending}
                  aria-label={t("settings.ProfileInformationCard.removeInterest", { interest })}
                >
                  <X aria-hidden />
                </Button>
              )}
            </Badge>
          </li>
        ))}
        {!atLimit && !readOnly ? (
          <li>
            {isAdding ? (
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
                disabled={isPending}
              >
                <Plus aria-hidden />
                {t("settings.ProfileInformationCard.addInterest")}
              </Button>
            )}
          </li>
        ) : null}
      </ul>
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
