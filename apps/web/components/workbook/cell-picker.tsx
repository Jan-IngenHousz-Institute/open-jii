import { PersonByline } from "@/components/people/person-byline";
import type { PickerSearch } from "@/hooks/usePickerSearch";
import { getMacroLanguageLabel } from "@/util/macro-language";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Code, Loader2, Microscope, Plus, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import type { MacroListEntry } from "@repo/api/domains/macro/macro.schema";
import type { ProtocolListItem } from "@repo/api/domains/protocol/protocol.schema";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

interface CellPickerProps<T> {
  children: ReactNode;
  kind: "macro" | "protocol";
  picker: PickerSearch<T>;
  filter?: ReactNode;
  createOptions: ReactNode;
  onCreate: (name: string) => Promise<void>;
  onSelect: (row: T) => void;
  onReset: () => void;
}

export function CellPicker<T extends MacroListEntry | ProtocolListItem>({
  children,
  kind,
  picker,
  filter,
  createOptions,
  onCreate,
  onSelect,
  onReset,
}: CellPickerProps<T>) {
  const { open, setOpen, search, setSearch, data = [], isPending, error, refetch } = picker;
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  function close() {
    setOpen(false);
    setSearch("");
    setShowCreate(false);
    setNewName("");
    onReset();
  }

  async function create() {
    if (!newName.trim() || isCreating) return;
    setIsCreating(true);
    try {
      await onCreate(newName.trim());
      close();
    } catch {
      // The mutation reports errors. Leave the form open for correction.
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-80 space-y-3 p-3" align="start" side="bottom">
        {showCreate ? (
          <>
            <p className="text-sm font-medium">Create new {kind}</p>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={kind === "macro" ? "Macro name" : "Protocol name"}
              className="h-8 text-sm"
              onKeyDown={(e) => {
                if (e.key === "Enter") void create();
              }}
              autoFocus
            />
            {createOptions}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                Back
              </Button>
              <Button
                size="sm"
                onClick={() => void create()}
                disabled={!newName.trim() || isCreating}
              >
                {isCreating ? (
                  <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                ) : (
                  <Plus className="size-3.5" aria-hidden />
                )}
                Create
              </Button>
            </div>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              className="w-full justify-start gap-2 text-sm"
              onClick={() => setShowCreate(true)}
            >
              <Plus
                className={
                  kind === "macro" ? "text-node-analysis h-4 w-4" : "text-node-measurement h-4 w-4"
                }
              />
              Create new {kind}
            </Button>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="text-muted-foreground absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Search ${kind}s...`}
                  className="h-8 pl-8 text-sm"
                />
              </div>
              {filter}
            </div>
            <div className="max-h-[240px] space-y-0.5 overflow-y-auto">
              {isPending ? (
                <div
                  role="status"
                  className="text-muted-foreground flex items-center justify-center gap-2 py-3 text-xs"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading {kind}s...
                </div>
              ) : error ? (
                <div role="alert" className="space-y-2 py-3 text-center text-xs">
                  <p className="text-muted-foreground">Unable to load {kind}s.</p>
                  <Button variant="outline" size="sm" onClick={() => void refetch()}>
                    Try again
                  </Button>
                </div>
              ) : data.length ? (
                data.map((row) => (
                  <Button
                    type="button"
                    key={row.id}
                    variant="ghost"
                    className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left font-normal"
                    onClick={() => {
                      onSelect(row);
                      close();
                    }}
                  >
                    {"language" in row ? (
                      <Code className="text-node-analysis h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Microscope className="text-node-measurement h-3.5 w-3.5 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{row.name}</p>
                      <PersonByline displayName={row.createdByName} />
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {"family" in row && row.sortOrder !== null && (
                        <Badge className="bg-secondary/30 text-primary text-[10px]">
                          Preferred
                        </Badge>
                      )}
                      <Badge variant="outline" className="text-[10px]">
                        {"language" in row
                          ? getMacroLanguageLabel(row.language)
                          : getSensorFamilyLabel(row.family)}
                      </Badge>
                    </div>
                  </Button>
                ))
              ) : (
                <p className="text-muted-foreground py-3 text-center text-xs">
                  No {kind}s {search.trim() ? "found" : "available"}
                </p>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
