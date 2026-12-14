"use client";

import { useLocale } from "@/hooks/useLocale";
import { Check, ChevronsUpDown, MapPin, Pencil } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { COUNTRY_CODES } from "@repo/api/domains/user/country-codes";
import type { CountryCode } from "@repo/api/domains/user/country-codes";
import { zProfileCountry } from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@repo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "@repo/ui/lib/utils";

const NONE_VALUE = "__none__";

interface ProfileCountryFieldProps {
  value: string | null;
  onSave: (country: CountryCode | null) => Promise<void>;
  isPending?: boolean;
  readOnly?: boolean;
}

export function ProfileCountryField({
  value,
  onSave,
  isPending = false,
  readOnly = false,
}: ProfileCountryFieldProps) {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLButtonElement>(null);
  const closedOutside = useRef(false);

  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
      a.name.localeCompare(b.name, locale),
    );
  }, [locale]);

  const label = t("settings.ProfileInformationCard.countryLabel");
  const emptyValue = t("settings.ProfileInformationCard.countryEmpty");
  const selectedName = countries.find((country) => country.code === value)?.name ?? null;
  const query = search.trim().toLocaleLowerCase(locale);
  // Sorted here rather than by cmdk, so replacing the whole search re-sorts the list too.
  const shown = query ? matching(countries, query, locale) : countries;

  // The line stays focusable through a save, so focus can return to it; the save refuses instead.
  const handleOpenChange = (next: boolean) => {
    if (next && isPending) return;
    if (next) closedOutside.current = false;
    setOpen(next);
    if (!next) setSearch("");
  };

  const pick = async (code: string | null) => {
    handleOpenChange(false);
    const parsed = zProfileCountry.safeParse(code);
    if (isPending || !parsed.success || parsed.data === value) return;
    try {
      await onSave(parsed.data);
    } catch {
      // The page's own toast says why; the stored country stays as it was.
    }
  };

  const handleInteractOutside = () => {
    closedOutside.current = true;
  };

  const handleCloseAutoFocus = (event: Event) => {
    // The open trigger is gone by now; a pick or Escape returns focus to the line.
    event.preventDefault();
    if (!closedOutside.current) lineRef.current?.focus();
  };

  const handleSearchChange = (next: string) => {
    setSearch(next);
    // The list keeps its scroll from the previous match unless it is reset.
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = 0;
    });
  };

  const line = (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <MapPin className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words text-sm">
        <span className="sr-only">{label}: </span>
        <span className={selectedName ? "text-foreground" : "text-muted-foreground"}>
          {selectedName ?? emptyValue}
        </span>
      </span>
    </span>
  );

  if (readOnly) {
    return (
      <div className="flex w-full items-start gap-4 rounded-md border border-transparent px-3 py-2 text-left">
        {line}
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {open ? (
        <div className="flex items-start gap-3 px-3 py-2">
          <MapPin className="text-muted-foreground mt-2.5 size-4 shrink-0" aria-hidden />
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              role="combobox"
              aria-expanded
              aria-label={label}
              className="w-full max-w-xs justify-between font-normal"
            >
              <span className={cn("truncate", !selectedName && "text-muted-foreground")}>
                {selectedName ?? emptyValue}
              </span>
              <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
        </div>
      ) : (
        <PopoverTrigger asChild>
          <Button
            ref={lineRef}
            type="button"
            variant="ghost"
            className="group flex h-auto w-full items-start justify-between gap-3 whitespace-normal px-3 py-2 text-left font-normal"
          >
            {line}
            <Pencil className="text-muted-foreground mt-0.5 size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          </Button>
        </PopoverTrigger>
      )}
      {/* Portalled out of the card, so it carries the card's analytics exclusion itself. */}
      <PopoverContent
        className="ph-no-capture w-72 p-0"
        align="start"
        onInteractOutside={handleInteractOutside}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        <Command shouldFilter={false} defaultValue={value ?? undefined}>
          <CommandInput
            placeholder={t("settings.ProfileInformationCard.countrySearch")}
            value={search}
            onValueChange={handleSearchChange}
          />
          <CommandList ref={listRef}>
            <CommandGroup>
              {shown.map((country) => (
                <CommandItem
                  key={country.code}
                  value={country.code}
                  onSelect={() => void pick(country.code)}
                >
                  <span className="flex-1 truncate">{country.name}</span>
                  <Check
                    className={cn("h-4 w-4", value === country.code ? "opacity-100" : "opacity-0")}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value={NONE_VALUE} onSelect={() => void pick(null)}>
                <span className="text-muted-foreground flex-1 truncate">
                  {t("settings.ProfileInformationCard.countryNone")}
                </span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Names that start with the search come first, then names that contain it elsewhere. */
function matching(countries: { code: string; name: string }[], query: string, locale: string) {
  const starts: typeof countries = [];
  const contains: typeof countries = [];
  for (const country of countries) {
    const name = country.name.toLocaleLowerCase(locale);
    if (name.startsWith(query)) starts.push(country);
    else if (name.includes(query)) contains.push(country);
  }
  return [...starts, ...contains];
}
