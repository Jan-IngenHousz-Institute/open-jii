"use client";

import { rorPickerRow } from "@/components/organizations/organization-ror-card";
import { PickerDropdown, PickerExtraRow } from "@/components/people/picking/picker-dropdown";
import { isAffiliationChanged } from "@/hooks/organization/ror-error";
import { useRorSearch } from "@/hooks/organization/useRorSearch/useRorSearch";
import { Pencil } from "lucide-react";
import { useState } from "react";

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
  stored,
  storedRor,
  onPick,
}: ProfileAffiliationSuggestionsProps) {
  const { t } = useTranslation("account");
  const { t: tCommon } = useTranslation("common");
  // Opening the editor on the stored text asks ROR nothing until the person types.
  const search = useRorSearch(hasTyped ? text : "", SEARCH_PAUSE_MS);
  const typed = text.trim();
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
      />
      <p className="text-muted-foreground text-xs">
        {t("settings.ProfileInformationCard.affiliationHelp")}
      </p>
    </>
  );
}
