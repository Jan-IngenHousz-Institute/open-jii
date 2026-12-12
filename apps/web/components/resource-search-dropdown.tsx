"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { personName } from "@/components/people/person-name";
import { useLocale } from "@/hooks/useLocale";
import type { PickerSearch } from "@/hooks/usePickerSearch";
import { useMacroPicker, useProtocolPicker } from "@/hooks/usePickerSearch";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { ChevronsUpDown, ExternalLink, SearchX } from "lucide-react";
import { useEffect, useRef } from "react";

import type { MacroListEntry } from "@repo/api/domains/macro/macro.schema";
import type { ProtocolListItem } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "@repo/ui/lib/utils";

type Row = MacroListEntry | ProtocolListItem;

interface DropdownProps<T extends Row> {
  value?: string;
  placeholder?: string;
  excludeIds?: string[];
  onSelect: (item: T) => void | Promise<void>;
  isAdding?: boolean;
  disabled?: boolean;
}

interface Recommendations {
  recommendedIds?: Set<string>;
  recommendedReason?: string;
}

export function MacroSearchDropdown(props: DropdownProps<MacroListEntry> & Recommendations) {
  const picker = useMacroPicker({ value: props.value });
  return <SearchDropdown {...props} picker={picker} kind="macro" />;
}

export function ProtocolSearchDropdown(props: DropdownProps<ProtocolListItem>) {
  const picker = useProtocolPicker(props.value);
  return <SearchDropdown {...props} picker={picker} kind="protocol" />;
}

function detail(row: Row) {
  return "language" in row ? row.language : getSensorFamilyLabel(row.family);
}

function SearchDropdown<T extends Row>({
  picker,
  kind,
  value,
  placeholder,
  excludeIds,
  onSelect,
  isAdding,
  disabled,
  recommendedIds,
  recommendedReason,
}: DropdownProps<T> &
  Recommendations & {
    kind: "macro" | "protocol";
    picker: PickerSearch<T>;
  }) {
  const { open, setOpen, search, setSearch, data = [], isSearching } = picker;
  const { t } = useTranslation("common");
  const locale = useLocale();
  const protocol = kind === "protocol";
  const label = t(protocol ? "experiments.searchProtocols" : "experiments.searchMacros");
  const linkLabel = t(protocol ? "experiments.seeProtocolDetails" : "experiments.seeMacroDetails");

  // A filtered list can omit the selected row while the trigger still needs its byline.
  const snapshot = useRef<T | undefined>(undefined);
  const match = data.find((row) => row.id === value);
  useEffect(() => {
    if (match || !value) snapshot.current = match;
  }, [match, value]);
  const selected = match ?? (snapshot.current?.id === value ? snapshot.current : undefined);
  const author = (row: Row) =>
    personName({ displayName: row.createdByName }, t, { placement: "byline" });
  const selectedAuthor = selected && author(selected);

  const excluded = new Set(excludeIds);
  const rows = data.filter((row) => row.id !== value && !excluded.has(row.id));
  // Stable sorting preserves relevance within each group.
  if (recommendedIds?.size) {
    rows.sort((a, b) => Number(recommendedIds.has(b.id)) - Number(recommendedIds.has(a.id)));
  }

  async function select(row: T) {
    if (disabled || isAdding) return;
    await onSelect(row);
    setOpen(false);
    setSearch("");
  }

  const detailsLink = (row: Row) => (
    <IntentLink
      href={`/${locale}/platform/${kind}s/${row.id}`}
      target="_blank"
      rel="noopener noreferrer"
      title={linkLabel}
      aria-label={linkLabel}
      className="group shrink-0 p-1"
      onClick={(event) => event.stopPropagation()}
    >
      <ExternalLink className="group-hover:text-muted-foreground text-primary h-4 w-4 transition-colors" />
    </IntentLink>
  );

  function renderOption(row: T) {
    const byline = author(row);
    const recommended = recommendedIds?.has(row.id);
    const featured = recommendedIds?.size ? recommended : row.sortOrder != null;
    return (
      <CommandItem
        key={row.id}
        value={row.id}
        className={cn(
          "relative mb-1 flex items-center justify-between gap-2 rounded border p-2.5",
          featured
            ? "border-secondary/30 from-status-featured to-card shadow-xs data-[selected=true]:from-status-featured/80 data-[selected=true]:to-muted bg-gradient-to-br"
            : "border-border bg-card",
        )}
        onSelect={() => select(row)}
        disabled={isAdding}
      >
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
          <div className="mb-1 flex items-center gap-1">
            <h4 className="text-foreground truncate text-sm font-medium">{row.name}</h4>
            {detailsLink(row)}
            {featured && (
              <div className="ml-auto">
                <Badge className="bg-secondary/30 text-primary">
                  {recommended
                    ? (recommendedReason ?? t("common.recommended"))
                    : t("common.preferred")}
                </Badge>
              </div>
            )}
          </div>
          <div className="text-muted-foreground truncate text-xs">
            <span className="opacity-75">
              {t(protocol ? "experiments.family" : "common.language")}
            </span>{" "}
            <span className="font-medium">{detail(row)}</span>
          </div>
          {byline && (
            <div className="text-muted-foreground truncate text-xs">
              <span className="opacity-75">{t("experiments.createdBy")}</span>{" "}
              <span className="font-medium">{byline}</span>
            </div>
          )}
        </div>
      </CommandItem>
    );
  }

  function renderOptions() {
    if (isSearching && (protocol || !rows.length))
      return (
        <div className="text-muted-foreground flex items-center justify-center py-4 text-sm">
          <div className="border-border border-t-primary mr-2 h-4 w-4 animate-spin rounded-full border-2" />
          {t(protocol ? "experiments.searchingProtocols" : "experiments.searchingMacros")}
        </div>
      );
    if (rows.length) return rows.map(renderOption);

    const hasTerm = search.trim().length > 0;
    const message = hasTerm
      ? t(protocol ? "experiments.noProtocolsFound" : "experiments.noMacrosFound")
      : t(protocol ? "experiments.noProtocolsAvailable" : "experiments.noMacrosAvailable");
    const hint = hasTerm
      ? t(
          protocol
            ? "experiments.tryDifferentSearchProtocols"
            : "experiments.tryDifferentSearchMacros",
          { searchValue: search },
        )
      : t(protocol ? "experiments.createFirstProtocol" : "experiments.createFirstMacro");

    return (
      <div className="text-muted-foreground flex flex-col items-center justify-center py-6 text-sm">
        {hasTerm && <SearchX className="mb-2 h-8 w-8" />}
        <span className="mb-1 font-medium">{message}</span>
        <span className="text-xs">{hint}</span>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-label={placeholder ?? label}
          aria-expanded={open}
          disabled={disabled}
          className="hover:bg-muted w-full justify-between py-6 text-left font-normal"
        >
          <div className="min-w-0 flex-1">
            {selected ? (
              <div className="flex min-w-0 flex-col">
                <div className="flex min-w-0 items-center gap-1">
                  <span className="truncate text-sm font-medium">{selected.name}</span>
                  {detailsLink(selected)}
                </div>
                <span className="text-muted-foreground truncate text-xs">
                  {detail(selected)}
                  {selectedAuthor && <> • {t("common.byPerson", { name: selectedAuthor })}</>}
                </span>
              </div>
            ) : (
              <div className="text-muted-foreground italic">{placeholder ?? label}</div>
            )}
          </div>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        side="bottom"
      >
        <Command shouldFilter={false}>
          <div className="relative w-full">
            <CommandInput
              placeholder={label}
              value={search}
              onValueChange={setSearch}
              disabled={protocol && isAdding}
              style={protocol ? { paddingRight: 36 } : undefined}
            />
            {protocol && search && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("protocols.clearSearch")}
                onClick={() => setSearch("")}
                className="text-muted-foreground hover:text-foreground absolute right-3 top-1/2 z-10 -translate-y-1/2"
              >
                <SearchX />
              </Button>
            )}
          </div>
          <CommandList>
            <CommandGroup>{renderOptions()}</CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
