"use client";

import { useRorOrganization } from "@/hooks/organization/useRorOrganization/useRorOrganization";
import { useRorSearch } from "@/hooks/organization/useRorSearch/useRorSearch";
import { useUnlinkOrganizationRor } from "@/hooks/organization/useUnlinkOrganizationRor/useUnlinkOrganizationRor";
import { ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type {
  OrganizationProfile,
  OrganizationRorFillField,
  RorSearchItem,
} from "@repo/api/domains/organization/organization.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card } from "@repo/ui/components/card";

import { PeoplePicker } from "../people/picking/people-picker";
import type { PickerRow } from "../people/picking/picking-rule";
import { rorRecordUrl } from "./organization-ror-chip";
import { OrganizationRorFillDialog } from "./organization-ror-fill-dialog";

/**
 * The organization's link to its Research Organization Registry record: a search while
 * unlinked, the record while linked. The record's name is read from ROR, never stored.
 */
export function OrganizationRorCard({
  organization,
  onLinked,
  disabled,
  hasUnsavedChanges,
}: {
  organization: OrganizationProfile;
  onLinked: (profile: OrganizationProfile, fill: OrganizationRorFillField[]) => void;
  /** While the profile form saves: its answer would put back what a link fills in. */
  disabled: boolean;
  /** A fill would write over them, so the search waits; removing a link writes no field. */
  hasUnsavedChanges: boolean;
}) {
  const { t } = useTranslation();
  // Held here rather than in the search, which unmounts as soon as the link lands.
  const [picked, setPicked] = useState<RorSearchItem | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLAnchorElement>(null);
  const saveFirstRef = useRef<HTMLParagraphElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [isFocusAfterUnlink, setIsFocusAfterUnlink] = useState(false);
  const isLinked = organization.rorId !== null;

  // After Remove link, which replaced the focused button with the search.
  useEffect(() => {
    if (isFocusAfterUnlink && !isLinked) focusSearchState(searchRef, saveFirstRef, titleRef);
  }, [isFocusAfterUnlink, isLinked]);

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="space-y-0.5">
        <h3 ref={titleRef} tabIndex={-1} className="text-sm font-semibold">
          {t("organizations.ror.title")}
        </h3>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {t("organizations.ror.description")}
        </p>
        {!isLinked && hasUnsavedChanges && !disabled ? (
          <p
            ref={saveFirstRef}
            tabIndex={-1}
            className="text-muted-foreground text-xs leading-relaxed"
          >
            {t("organizations.ror.saveFirst")}
          </p>
        ) : null}
      </div>

      {organization.rorId ? (
        <LinkedRecord
          organizationId={organization.id}
          rorId={organization.rorId}
          addressRef={addressRef}
          onRemove={() => setIsFocusAfterUnlink(true)}
          disabled={disabled}
        />
      ) : (
        <RorSearch
          onPick={setPicked}
          inputRef={searchRef}
          disabled={disabled || hasUnsavedChanges}
        />
      )}

      {picked ? (
        <OrganizationRorFillDialog
          key={picked.rorId}
          organization={organization}
          record={picked}
          onClose={() => setPicked(null)}
          onLinked={onLinked}
          disabled={disabled}
          // The address after a link, the search otherwise.
          returnFocus={() =>
            addressRef.current
              ? addressRef.current.focus()
              : focusSearchState(searchRef, saveFirstRef, titleRef)
          }
        />
      ) : null}
    </Card>
  );
}

function LinkedRecord({
  organizationId,
  rorId,
  addressRef,
  onRemove,
  disabled,
}: {
  organizationId: string;
  rorId: string;
  addressRef: RefObject<HTMLAnchorElement | null>;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const { data: record, isError } = useRorOrganization(rorId);
  const { mutate: unlink, isPending: isUnlinking } = useUnlinkOrganizationRor();
  const url = rorRecordUrl(rorId);

  return (
    <>
      <div className="flex flex-col gap-0.5">
        {record ? (
          <>
            <span className="text-sm font-medium">{record.name}</span>
            {record.location ? (
              <span className="text-muted-foreground text-xs">{record.location}</span>
            ) : null}
          </>
        ) : null}
        {isError ? (
          <p className="text-muted-foreground text-xs">{t("organizations.ror.nameUnavailable")}</p>
        ) : null}
        <Link
          ref={addressRef}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary flex w-fit items-center gap-1.5 break-all text-sm hover:underline"
        >
          {url}
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </Link>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={disabled || isUnlinking}
        onClick={() => {
          onRemove();
          unlink({ id: organizationId });
        }}
      >
        <X aria-hidden />
        {t("organizations.ror.removeLink")}
      </Button>
    </>
  );
}

/**
 * The search box when it can be used; otherwise the line saying why it cannot, or, while a
 * Save runs and no line shows, the card's title, so focus stays in the card.
 */
function focusSearchState(
  searchRef: RefObject<HTMLInputElement | null>,
  saveFirstRef: RefObject<HTMLParagraphElement | null>,
  titleRef: RefObject<HTMLHeadingElement | null>,
) {
  const search = searchRef.current;
  (search && !search.disabled ? search : (saveFirstRef.current ?? titleRef.current))?.focus();
}

/** A ROR search result as a picker row: its name, then its city and country. */
export function rorPickerRow(
  record: RorSearchItem,
  unavailableReason: string | null = null,
): PickerRow<RorSearchItem> {
  return {
    key: record.rorId,
    kind: "organization",
    label: record.name,
    person: null,
    identityLine: record.location,
    badges: [],
    unavailableReason,
    value: record,
  };
}

function RorSearch({
  onPick,
  inputRef,
  disabled,
}: {
  onPick: (record: RorSearchItem) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState("");
  const search = useRorSearch(term);

  const rows =
    search.status === "results" ? search.organizations.map((record) => rorPickerRow(record)) : [];

  return (
    <PeoplePicker
      term={term}
      onTermChange={setTerm}
      selectionLabel={null}
      onClear={() => setTerm("")}
      placeholder={t("organizations.ror.searchLabel")}
      ariaLabel={t("organizations.ror.searchLabel")}
      status={{
        isLoading: search.status === "loading",
        isError: search.status === "unreachable" || search.status === "error",
        onRetry: search.retry,
      }}
      errorMessage={
        search.status === "unreachable" ? t("organizations.ror.unreachable") : undefined
      }
      rows={rows}
      onPick={onPick}
      emptyMessage={t("organizations.ror.noMatch")}
      inputRef={inputRef}
      disabled={disabled}
    />
  );
}
