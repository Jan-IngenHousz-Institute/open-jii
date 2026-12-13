import { HotkeysProvider, useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Boxes, ClipboardList, MapPin, UserRound } from "lucide-react";
import { useEffect, useId, useState } from "react";

import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@repo/ui/components/command";
import { DialogDescription, DialogTitle } from "@repo/ui/components/dialog";

import { captureAnalytics } from "../../modules/analytics/presentation/analytics-client.ts";
import { getGlobalSearch } from "../../modules/equipment/presentation/search.functions.ts";
import { useDialogFocus } from "../dialog-focus.tsx";
import { COMMAND_PALETTE_OPEN_EVENT } from "./command-events.ts";
import { navigationForRole } from "./navigation-config.ts";

export function CommandPalette({ userId, role }: { userId: string; role?: string | null }) {
  const [open, setOpen] = useState(false);
  const dialogFocus = useDialogFocus();
  const [query, setQuery] = useState("");
  const scope = useId();
  const navigate = useNavigate();
  const { main, admin, utility } = navigationForRole(role);
  const trimmed = query.trim();
  const [debounced] = useDebouncedValue(trimmed, { wait: 150 });
  const enabled = open && debounced.length >= 2;
  const search = useQuery({
    queryKey: ["global-search", userId, debounced],
    queryFn: async () => {
      const result = await getGlobalSearch({ data: { query: debounced } });
      captureAnalytics("search_used", {
        surface: "global",
        result_count: Object.values(result).reduce((sum, group) => sum + group.length, 0),
      });
      return result;
    },
    enabled,
    retry: false,
  });
  const searching = trimmed.length >= 2 && (debounced !== trimmed || search.isFetching);
  const results = !searching && enabled && !search.isError ? search.data : undefined;
  const hasResults = results && Object.values(results).some((group) => group.length > 0);
  const pages = [...main, ...admin, ...utility].filter(
    (item) =>
      item.title.toLowerCase().includes(trimmed.toLowerCase()) ||
      item.link.to.includes(trimmed.toLowerCase()),
  );
  function close() {
    setOpen(false);
    setQuery("");
  }
  useHotkey(
    "Mod+K",
    () => {
      setOpen(true);
    },
    { requireReset: true, meta: { name: "Search equipment" } },
  );
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen);
  }, []);
  return (
    <CommandDialog
      dialogContentProps={dialogFocus}
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else setOpen(true);
      }}
      commandProps={{ shouldFilter: false }}
    >
      <HotkeysProvider scope={scope} exclusive>
        <DialogTitle className="sr-only">Search equipment</DialogTitle>
        <DialogDescription className="sr-only">
          Find assets, people, locations, requests and pages.
        </DialogDescription>
        <CommandInput
          aria-label="Search equipment"
          placeholder="Search…"
          value={query}
          maxLength={100}
          onValueChange={setQuery}
        />
        <CommandList className="min-h-75">
          {pages.length > 0 && (
            <CommandGroup heading="Pages">
              {pages.map(({ title, icon: Icon, link }) => (
                <CommandItem
                  key={title}
                  value={`page-${title}`}
                  onSelect={() => {
                    close();
                    void navigate(link);
                  }}
                >
                  <Icon />
                  <span>{title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {hasResults && (
            <>
              {pages.length > 0 && <CommandSeparator />}
              {!!results.assets.length && (
                <CommandGroup heading="Assets">
                  {results.assets.map((asset) => (
                    <CommandItem
                      key={asset.assetTag}
                      value={`asset-${asset.assetTag}`}
                      onSelect={() => {
                        close();
                        void navigate({
                          to: "/assets/$tag",
                          params: { tag: asset.assetTag },
                        });
                      }}
                    >
                      <Boxes />
                      <span className="min-w-0">
                        <span className="block truncate">{asset.assetTag}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {asset.serialNumber}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {!!results.people.length && (
                <CommandGroup heading="People">
                  {results.people.map((person) => (
                    <CommandItem
                      key={person.id}
                      value={`person-${person.id}`}
                      onSelect={() => {
                        close();
                        void navigate({
                          to: "/allocations",
                          search: { group: "holder", q: person.name },
                        });
                      }}
                    >
                      <UserRound />
                      <span className="min-w-0">
                        <span className="block truncate">{person.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {person.email}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {!!results.locations.length && (
                <CommandGroup heading="Locations">
                  {results.locations.map((location) => (
                    <CommandItem
                      key={location.id}
                      value={`location-${location.id}`}
                      onSelect={() => {
                        close();
                        void navigate({
                          to: "/locations",
                          search: { q: location.name },
                        });
                      }}
                    >
                      <MapPin />
                      <span className="min-w-0">
                        <span className="block truncate">{location.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {location.address}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {!!results.requests.length && (
                <CommandGroup heading="Requests">
                  {results.requests.map((request) => (
                    <CommandItem
                      key={request.id}
                      value={`request-${request.id}`}
                      onSelect={() => {
                        close();
                        void navigate({
                          to: "/requests",
                          search: { tab: "all", view: "board", q: "" },
                          hash: `request-${request.id}`,
                        });
                      }}
                    >
                      <ClipboardList />
                      <span className="min-w-0">
                        <span className="block truncate">
                          {request.quantity} × {request.typeName} · {request.requesterName}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {request.status} · {request.startsAt.toISOString().slice(0, 10)}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </>
          )}
          {searching && (
            <output className="px-6 py-8 text-center text-sm text-muted-foreground">
              Searching…
            </output>
          )}
          {enabled && !searching && search.isError && (
            <p role="alert" className="px-6 py-8 text-center text-sm">
              Search is unavailable. Try again.
            </p>
          )}
          {trimmed.length >= 2 &&
            enabled &&
            !searching &&
            !search.isError &&
            !hasResults &&
            !pages.length && (
              <output className="px-6 py-8 text-center text-sm text-muted-foreground">
                No matches found.
              </output>
            )}
          {trimmed.length < 2 && (
            <p className="px-6 py-4 text-center text-xs text-muted-foreground">
              Type at least 2 characters to search equipment.
            </p>
          )}
        </CommandList>
      </HotkeysProvider>
    </CommandDialog>
  );
}
