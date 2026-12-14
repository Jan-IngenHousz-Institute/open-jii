"use client";

import { useUnlinkOrganizationRor } from "@/hooks/organization/useUnlinkOrganizationRor/useUnlinkOrganizationRor";
import { useRorOrganization } from "@/hooks/ror/useRorOrganization/useRorOrganization";
import { useRorSearch } from "@/hooks/ror/useRorSearch/useRorSearch";
import { ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type {
  OrganizationProfile,
  OrganizationRorFillField,
} from "@repo/api/domains/organization/organization.schema";
import type { RorSearchItem } from "@repo/api/domains/ror/ror.schema";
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
  const [focusSearchOnMount, setFocusSearchOnMount] = useState(false);
  const isLinked = organization.rorId !== null;

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="space-y-0.5">
        <h3 className="text-sm font-semibold">{t("organizations.ror.title")}</h3>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {t("organizations.ror.description")}
        </p>
        {!isLinked && hasUnsavedChanges && !disabled ? (
          <p className="text-muted-foreground text-xs leading-relaxed">
            {t("organizations.ror.saveFirst")}
          </p>
        ) : null}
      </div>

      {organization.rorId ? (
        <LinkedRecord
          organizationId={organization.id}
          rorId={organization.rorId}
          addressRef={addressRef}
          onRemove={() => setFocusSearchOnMount(true)}
          disabled={disabled}
        />
      ) : (
        <RorSearch
          onPick={setPicked}
          inputRef={searchRef}
          focusOnMount={focusSearchOnMount}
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
          // Whichever is mounted: the address after a link, the search box otherwise.
          returnFocus={() => (addressRef.current ?? searchRef.current)?.focus()}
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

function RorSearch({
  onPick,
  inputRef,
  focusOnMount,
  disabled,
}: {
  onPick: (record: RorSearchItem) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** After Remove link, which replaced the focused button with this search. */
  focusOnMount: boolean;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState("");
  const search = useRorSearch(term);

  useEffect(() => {
    if (focusOnMount) inputRef.current?.focus();
  }, [focusOnMount, inputRef]);

  const rows: PickerRow<RorSearchItem>[] =
    search.status === "results"
      ? search.organizations.map((record) => ({
          key: record.rorId,
          kind: "organization",
          label: record.name,
          person: null,
          identityLine: record.location,
          badges: [],
          unavailableReason: null,
          value: record,
        }))
      : [];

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
