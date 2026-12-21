"use client";

import { rorPickerRow } from "@/components/organizations/organization-ror-card";
import { PickerDropdown, pickerOptionId } from "@/components/people/picking/picker-dropdown";
import { PickerExtraRow } from "@/components/people/picking/picker-extra-row";
import {
  isAffiliationChanged,
  isRorRecordChanged,
  isRorRecordNotActive,
} from "@/hooks/organization/ror-error";
import { useRorSearch } from "@/hooks/organization/useRorSearch/useRorSearch";
import { Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";
import type { SetAffiliationFromRorBody } from "@repo/api/domains/user/user.schema";
import { PROFILE_AFFILIATION_MAX_LENGTH } from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";

import type { FieldSuggestions } from "./inline-editable-profile-field";

// Longer than the organization card's pause: an affiliation that ROR does not list is typed
// to the end, and every pause is a search against a per-person limit.
const SEARCH_PAUSE_MS = 500;

type ProfileAffiliationSuggestionsProps = FieldSuggestions & {
  /** The affiliation as saved, which the typed row is not offered for. */
  stored: string | null;
  /** The ROR identifier saved with it. */
  storedRor: string | null;
  /** Saves a ROR record, with the name the list showed for it and what the editor opened on. */
  onPick: (pick: SetAffiliationFromRorBody) => Promise<void>;
};

/** ROR's organizations for what is typed into the affiliation, and a row to keep the text. */
export function ProfileAffiliationSuggestions({
  text,
  hasTyped,
  anchorRef,
  onEscapeKeyDown,
  save,
  finish,
  isPending,
  setBox,
  stored,
  storedRor,
  onPick,
}: ProfileAffiliationSuggestionsProps) {
  const { t } = useTranslation("account");
  const { t: tCommon } = useTranslation("common");
  const typed = text.trim();
  // Text longer than an affiliation holds cannot be saved, so nothing is offered for it.
  const tooLong = typed.length > PROFILE_AFFILIATION_MAX_LENGTH;
  // Opening the editor on the stored text asks ROR nothing until the person types.
  const search = useRorSearch(hasTyped && !tooLong ? text : "", SEARCH_PAUSE_MS);
  const saved = stored?.trim() ? stored : null;
  // Mounted with the editor, so a pick is refused if the affiliation was saved elsewhere since.
  const [startedFrom, setStartedFrom] = useState({
    expectedAffiliation: stored,
    expectedAffiliationRor: storedRor,
  });
  // Only a pick refused for that, which the person was told about, moves it to what the
  // profile reads after; any other refetch leaves it.
  const [refusedAsChanged, setRefusedAsChanged] = useState(false);
  if (
    refusedAsChanged &&
    (startedFrom.expectedAffiliation !== stored || startedFrom.expectedAffiliationRor !== storedRor)
  ) {
    setStartedFrom({ expectedAffiliation: stored, expectedAffiliationRor: storedRor });
    setRefusedAsChanged(false);
  }

  const pick = async (record: RorSearchItem) => {
    if (isPending) return;
    setRefusedAsChanged(false);
    try {
      await onPick({ rorId: record.rorId, shownName: record.name, ...startedFrom });
    } catch (error) {
      // The pick's own toast says why; the editor stays open with what was typed.
      setRefusedAsChanged(isAffiliationChanged(error));
      // The list showed a name ROR no longer holds, or a record it no longer lists.
      if (isRorRecordChanged(error) || isRorRecordNotActive(error)) search.askAfresh();
      return;
    }
    finish();
  };

  const tooLongReason = t("settings.ProfileInformationCard.affiliationTooLongForOpenJii", {
    max: PROFILE_AFFILIATION_MAX_LENGTH,
  });
  const rows =
    search.status === "results"
      ? search.organizations.map((record) =>
          rorPickerRow(
            record,
            record.name.length > PROFILE_AFFILIATION_MAX_LENGTH ? tooLongReason : null,
          ),
        )
      : [];

  // The row Enter picks. Typing moves it off, and rows it is not among have none.
  const listboxId = useId();
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const [highlightText, setHighlightText] = useState(text);
  if (highlightText !== text) {
    setHighlightText(text);
    setHighlightKey(null);
  }
  const pickable = rows.filter((row) => row.unavailableReason === null);
  const highlighted = pickable.find((row) => row.key === highlightKey) ?? null;
  const highlightRow = (index: number | null) =>
    setHighlightKey(index === null ? null : pickable[index].key);

  // A request in flight turns the box off, so no key reaches this while one runs.
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const at = highlighted ? pickable.indexOf(highlighted) : -1;
    if (event.key === "ArrowDown" && pickable.length > 0) {
      event.preventDefault();
      highlightRow(Math.min(at + 1, pickable.length - 1));
    } else if (event.key === "ArrowUp" && highlighted) {
      event.preventDefault();
      highlightRow(at > 0 ? at - 1 : null);
    } else if (event.key === "Enter" && highlighted) {
      event.preventDefault();
      void pick(highlighted.value);
    } else if (event.key === "Escape") {
      highlightRow(null);
    }
  };
  // Read by the box at the time of a key, so the box itself changes only with what it shows.
  const keys = useRef(handleKeyDown);
  useEffect(() => {
    keys.current = handleKeyDown;
  });
  const controls = rows.length > 0 ? listboxId : undefined;
  const activeDescendant = highlighted ? pickerOptionId(listboxId, highlighted.key) : undefined;
  useEffect(() => {
    setBox({ onKeyDown: (event) => keys.current(event), controls, activeDescendant });
  }, [setBox, controls, activeDescendant]);
  useEffect(() => () => setBox(null), [setBox]);

  const typedRow =
    typed.length > 0 && typed !== saved ? (
      <PickerExtraRow
        icon={Pencil}
        title={t("settings.ProfileInformationCard.affiliationUseTyped", { text: typed })}
        detail={t("settings.ProfileInformationCard.affiliationNotLinked")}
        onClick={save}
        disabled={isPending}
      />
    ) : undefined;

  return (
    <>
      <PickerDropdown
        anchorRef={anchorRef}
        footer={typedRow}
        // Portalled out of the card, so it carries the card's analytics exclusion itself.
        className="ph-no-capture"
        // A press on its text or a greyed row would otherwise take the box's focus.
        onMouseDown={(event) => event.preventDefault()}
        onEscapeKeyDown={onEscapeKeyDown}
        aria-label={t("settings.ProfileInformationCard.affiliationSuggestions")}
        term={text}
        status={{
          isLoading: search.status === "loading",
          isError: search.status === "unreachable" || search.status === "error",
          onRetry: search.retry,
        }}
        errorMessage={t("settings.ProfileInformationCard.affiliationUnreachable")}
        rows={rows}
        onPick={(record) => void pick(record)}
        disabled={isPending}
        emptyMessage={tCommon("organizations.ror.noMatch")}
        listbox={{
          id: listboxId,
          label: t("settings.ProfileInformationCard.affiliationSuggestions"),
        }}
        highlightedKey={highlighted?.key ?? null}
      />
      {tooLong ? null : (
        <p className="text-muted-foreground text-xs">
          {t("settings.ProfileInformationCard.affiliationHelp")}
        </p>
      )}
    </>
  );
}
