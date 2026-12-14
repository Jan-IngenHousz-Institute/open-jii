import { PersonByline } from "@/components/people/person-byline";
import type { PickerSearch } from "@/hooks/usePickerSearch";
import { getMacroLanguageLabel } from "@/util/macro-language";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Code, Loader2, Microscope, Plus, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import type { MacroListEntry } from "@repo/api/domains/macro/macro.schema";
import type { ProtocolListItem, SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

type PickerRow = MacroListEntry | ProtocolListItem;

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

export function CellPicker<T extends PickerRow>({
  children,
  kind,
  picker,
  filter,
  createOptions,
  onCreate,
  onSelect,
  onReset,
}: CellPickerProps<T>) {
  const { t } = useTranslation(["workbook", "common"]);
  const { open, setOpen, search, setSearch } = picker;
  const createLabel = t(`cellPicker.${kind}.create`);
  const nameLabel = t(`cellPicker.${kind}.name`);
  const searchLabel = t(`cellPicker.${kind}.search`);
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
            <p className="text-sm font-medium">{createLabel}</p>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={nameLabel}
              aria-label={nameLabel}
              className="h-8 text-sm"
              onKeyDown={(e) => {
                if (e.key === "Enter") void create();
              }}
              autoFocus
            />
            {createOptions}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                {t("common.back", { ns: "common" })}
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
                {t("common.create", { ns: "common" })}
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
              {createLabel}
            </Button>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="text-muted-foreground absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={searchLabel}
                  aria-label={searchLabel}
                  className="h-8 pl-8 text-sm"
                />
              </div>
              {filter}
            </div>
            <div className="max-h-[240px] space-y-0.5 overflow-y-auto">
              <PickerResults
                kind={kind}
                picker={picker}
                onSelect={(row) => {
                  onSelect(row);
                  close();
                }}
              />
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function PickerResults<T extends PickerRow>({
  kind,
  picker,
  onSelect,
}: Pick<CellPickerProps<T>, "kind" | "picker" | "onSelect">) {
  const { t } = useTranslation(["workbook", "common"]);
  const { data = [], isPending, error, refetch, search } = picker;
  if (isPending) {
    return (
      <div
        role="status"
        className="text-muted-foreground flex items-center justify-center gap-2 py-3 text-xs"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {t(`cellPicker.${kind}.loading`)}
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="space-y-2 py-3 text-center text-xs">
        <p className="text-muted-foreground">{t(`cellPicker.${kind}.error`)}</p>
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t("errors.tryAgain", { ns: "common" })}
        </Button>
      </div>
    );
  }
  if (!data.length) {
    return (
      <p className="text-muted-foreground py-3 text-center text-xs">
        {search.trim() ? t(`cellPicker.${kind}.noMatches`) : t(`cellPicker.${kind}.empty`)}
      </p>
    );
  }
  return data.map((row) => <PickerOption key={row.id} row={row} onSelect={() => onSelect(row)} />);
}

function PickerOption({ row, onSelect }: { row: PickerRow; onSelect: () => void }) {
  const { t } = useTranslation("common");
  return (
    <Button
      type="button"
      variant="ghost"
      className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left font-normal"
      onClick={onSelect}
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
            {t("common.preferred")}
          </Badge>
        )}
        <Badge variant="outline" className="text-[10px]">
          {"language" in row ? (
            getMacroLanguageLabel(row.language)
          ) : (
            <PickerFamilyLabel family={row.family} />
          )}
        </Badge>
      </div>
    </Button>
  );
}

export function PickerFamilyLabel({ family }: { family: SensorFamily }) {
  const { t } = useTranslation("workbook");
  return family === "generic" || family === "mobile"
    ? t(`cellPicker.protocol.${family}`)
    : getSensorFamilyLabel(family);
}
