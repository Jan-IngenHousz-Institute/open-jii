"use client";

import { Building2, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { useCallback } from "react";

import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { PopoverContent } from "@repo/ui/components/popover";
import { cn, cva } from "@repo/ui/lib/utils";

import { NameLine, PersonIdentity } from "../person-identity";
import type { PickerRow } from "./picking-rule";
import type { SearchStatus } from "./use-people-search";

type PickerDropdownProps<V> = Omit<ComponentProps<typeof PopoverContent>, "children"> & {
  /** The box the dropdown hangs from; a click in it is not a click outside. */
  anchorRef: RefObject<HTMLElement | null>;
  /** Stays under the list, in view while the list scrolls. */
  footer?: ReactNode;
  term: string;
  /** Teams and organizations list on focus; people wait for 2 characters. */
  browsable?: boolean;
  status: SearchStatus;
  /** Replaces the stock failed-search line, for a caller that knows why it failed. */
  errorMessage?: string;
  rows: PickerRow<V>[];
  onPick: (value: V) => void;
  disabled?: boolean;
  emptyMessage: string;
  /** Under the rows and scrolling with them; with no rows it stands alone. */
  extraRow?: ReactNode;
  /** Said under the rows, or in place of nothing found, when there is no extra row. */
  note?: string;
  /** Makes the rows a list a box points into, as a combobox's suggestions are. */
  listbox?: { id: string; label: string };
  /** The row the box's keys are on: drawn as hovered and scrolled into view. */
  highlightedKey?: string | null;
};

/** The id of a row of a `listbox` dropdown, which the box names as its active one. */
export function pickerOptionId(listboxId: string, key: string): string {
  return `${listboxId}-option-${key}`;
}

const dropdownVariants = cva(
  "max-h-[300px] w-[var(--radix-popover-trigger-width)] min-w-[min(18rem,calc(100vw_-_2rem))] max-w-[calc(100vw_-_2rem)]",
  {
    variants: {
      // A footer stays in view, so only the list above it scrolls.
      withFooter: {
        true: "flex flex-col overflow-hidden",
        false: "overflow-y-auto",
      },
    },
    defaultVariants: { withFooter: false },
  },
);

// The Button base is nowrap, and a row's badges and reasons have to wrap.
const rowVariants = cva(
  "hover:bg-muted flex h-auto w-full items-start gap-3 whitespace-normal px-3 py-2.5 text-left disabled:opacity-60",
  {
    variants: {
      // As the row looks under the pointer, the ghost button's dark hover included.
      highlighted: {
        true: "bg-muted text-accent-foreground dark:bg-accent/50",
        false: "",
      },
    },
    defaultVariants: { highlighted: false },
  },
);

/** A picker's dropdown: the popover sized to its box, and the list for what was typed. */
export function PickerDropdown<V>({
  anchorRef,
  footer,
  className,
  term,
  browsable = false,
  status,
  errorMessage,
  rows,
  onPick,
  disabled = false,
  emptyMessage,
  extraRow,
  note,
  listbox,
  highlightedKey,
  ...props
}: PickerDropdownProps<V>) {
  const { t } = useTranslation();
  const scrollIntoView = useCallback((row: HTMLButtonElement | null) => {
    row?.scrollIntoView({ block: "nearest" });
  }, []);

  const list = () => {
    if (!browsable && term.trim().length < 2) {
      return <ListMessage>{t("common.searchMinCharacters")}</ListMessage>;
    }
    if (status.isLoading) return <ListMessage>{t("common.loading")}</ListMessage>;
    // A failed search has no rows either, and "nothing found" would be a claim nobody made.
    if (status.isError) {
      return (
        <div className="flex flex-col items-center gap-2 p-4 text-center">
          <p className="text-destructive break-words text-sm">
            {errorMessage ?? t("common.searchFailed")}
          </p>
          <Button
            type="button"
            variant="outline"
            onMouseDown={(e) => e.preventDefault()}
            onClick={status.onRetry}
          >
            {t("errors.tryAgain")}
          </Button>
        </div>
      );
    }
    if (rows.length === 0) {
      return extraRow ? (
        <div className="py-1">{extraRow}</div>
      ) : (
        <ListMessage>
          {status.isOwnAddress ? t("common.ownEmail") : (note ?? emptyMessage)}
        </ListMessage>
      );
    }
    return (
      <div
        className="py-2"
        {...(listbox ? { role: "listbox", id: listbox.id, "aria-label": listbox.label } : {})}
      >
        {rows.map((row) => {
          const highlighted = highlightedKey != null && row.key === highlightedKey;
          return (
            <Button
              key={row.key}
              ref={highlighted ? scrollIntoView : undefined}
              type="button"
              variant="ghost"
              disabled={disabled || row.unavailableReason !== null}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(row.value)}
              className={rowVariants({ highlighted })}
              {...(listbox
                ? {
                    role: "option",
                    id: pickerOptionId(listbox.id, row.key),
                    "aria-selected": highlighted,
                  }
                : {})}
            >
              <RowBody row={row} />
            </Button>
          );
        })}
        {extraRow ? (
          <div className="border-border border-t">{extraRow}</div>
        ) : note ? (
          <p className="border-border text-muted-foreground border-t px-3 py-2.5 text-xs">{note}</p>
        ) : null}
      </div>
    );
  };

  return (
    <PopoverContent
      align="start"
      className={cn(dropdownVariants({ withFooter: !!footer }), "p-0", className)}
      onOpenAutoFocus={(e) => e.preventDefault()}
      // The opening focus reaches the outside listener, and an anchor has no trigger exemption.
      onInteractOutside={(event) => {
        if (event.target instanceof Node && anchorRef.current?.contains(event.target)) {
          event.preventDefault();
        }
      }}
      {...props}
    >
      {footer ? (
        <>
          <div data-picker-list="" className="min-h-0 overflow-y-auto">
            {list()}
          </div>
          <div className="border-border shrink-0 border-t pb-2">{footer}</div>
        </>
      ) : (
        list()
      )}
    </PopoverContent>
  );
}

/** A row for something other than a search result, such as what was typed. */
export function PickerExtraRow({
  icon,
  title,
  detail,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="hover:bg-muted flex h-auto w-full items-start gap-3 whitespace-normal px-3 py-2.5 text-left"
    >
      <IconCircle icon={icon} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        <div className="text-muted-foreground text-xs">{detail}</div>
      </div>
    </Button>
  );
}

function RowBody<V>({ row }: { row: PickerRow<V> }) {
  const badges =
    row.badges.length > 0 &&
    row.badges.map((badge) => (
      <Badge key={badge} variant="outline" className="text-xs font-normal">
        {badge}
      </Badge>
    ));
  const reason = row.unavailableReason && (
    <div className="text-muted-foreground text-xs">{row.unavailableReason}</div>
  );

  if (row.person) {
    return (
      <PersonIdentity person={row.person} identityLine={row.identityLine} badges={badges}>
        {reason}
      </PersonIdentity>
    );
  }

  return (
    <>
      <IconCircle icon={row.kind === "team" ? Users : Building2} />
      <div className="flex min-h-9 min-w-0 flex-1 flex-col justify-center">
        <NameLine badges={badges}>
          <span className="min-w-0 break-words text-sm font-medium">{row.label}</span>
        </NameLine>
        {row.identityLine && (
          <div className="text-muted-foreground text-xs">{row.identityLine}</div>
        )}
        {reason}
      </div>
    </>
  );
}

function IconCircle({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <div className="bg-muted flex h-9 w-9 shrink-0 items-center justify-center rounded-full border">
      <Icon className="text-muted-foreground h-4 w-4" />
    </div>
  );
}

function ListMessage({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground break-words p-4 text-center text-sm">{children}</div>
  );
}
