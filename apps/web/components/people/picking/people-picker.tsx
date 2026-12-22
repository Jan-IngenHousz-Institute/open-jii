"use client";

import { Mail, Search, X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { useRef, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverAnchor } from "@repo/ui/components/popover";
import { cn } from "@repo/ui/lib/utils";

import { PickerDropdown } from "./picker-dropdown";
import { PickerExtraRow } from "./picker-extra-row";
import type { EmailInviteReason, PickerRow } from "./picking-rule";
import type { SearchStatus } from "./use-people-search";

interface PeoplePickerProps<V> {
  term: string;
  onTermChange: (term: string) => void;
  /** What the box shows once something is picked; the box is read-only while set. */
  selectionLabel: string | null;
  onClear: () => void;
  placeholder: string;
  ariaLabel: string;
  clearLabel?: string;
  disabled?: boolean;
  /** Teams and organizations list on focus; people wait for 2 characters. */
  browsable?: boolean;
  status: SearchStatus;
  rows: PickerRow<V>[];
  onPick: (value: V) => void;
  emptyMessage: string;
  /** An `emailInviteFor` answer for the typed term, and what to say when it is no. */
  emailInvite?: {
    offer: boolean;
    reason: EmailInviteReason;
    label: string;
    onPick: (email: string) => void;
    messages: { invited?: string; member?: string };
  };
  /** Sits before the search box, inside the row the list anchors to. */
  leading?: ReactNode;
  className?: string;
  /** Replaces the stock failed-search line, for a caller that knows why it failed. */
  errorMessage?: string;
  /** The search box, for a caller that moves focus to it. */
  inputRef?: Ref<HTMLInputElement>;
}

export function PeoplePicker<V>({
  term,
  onTermChange,
  selectionLabel,
  onClear,
  placeholder,
  ariaLabel,
  clearLabel,
  disabled = false,
  browsable = false,
  status,
  rows,
  onPick,
  emptyMessage,
  emailInvite,
  leading,
  className,
  errorMessage,
  inputRef,
}: PeoplePickerProps<V>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const hasSelection = selectionLabel !== null;
  const email = term.trim();

  const close = () => {
    onTermChange("");
    setOpen(false);
  };

  const inviteRow = emailInvite?.offer && (
    <PickerExtraRow
      icon={Mail}
      title={email}
      detail={emailInvite.label}
      onClick={() => {
        emailInvite.onPick(email);
        close();
      }}
    />
  );
  const note =
    emailInvite?.reason === "invited"
      ? emailInvite.messages.invited
      : emailInvite?.reason === "member"
        ? emailInvite.messages.member
        : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          data-shortcuts-blocked={open ? "" : undefined}
          className={cn("flex flex-col gap-2 sm:flex-row sm:items-center", className)}
        >
          {leading}
          <div ref={searchRef} className="relative min-w-0 flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
            <Input
              ref={inputRef}
              type="text"
              data-inline-search=""
              value={selectionLabel ?? term}
              readOnly={hasSelection}
              disabled={disabled}
              placeholder={placeholder}
              aria-label={ariaLabel}
              className="pl-9 pr-9"
              onFocus={() => {
                if (!hasSelection && browsable) setOpen(true);
              }}
              onChange={(e) => {
                if (hasSelection) return;
                onTermChange(e.target.value);
                setOpen(browsable || e.target.value.length > 0);
              }}
            />
            {(hasSelection || term.length > 0) && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  onClear();
                  close();
                }}
                disabled={disabled}
                aria-label={clearLabel ?? t("common.clear")}
                className="text-muted-foreground hover:text-foreground absolute right-2 top-1/2 -translate-y-1/2 p-0 hover:bg-transparent"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </PopoverAnchor>
      <PickerDropdown
        anchorRef={searchRef}
        term={term}
        browsable={browsable}
        status={status}
        errorMessage={errorMessage}
        rows={rows}
        onPick={(value) => {
          onPick(value);
          close();
        }}
        disabled={disabled}
        emptyMessage={emptyMessage}
        extraRow={inviteRow}
        note={note}
      />
    </Popover>
  );
}
