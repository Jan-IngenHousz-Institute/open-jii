"use client";

import { DocsHelpLink } from "@/components/docs-help-link";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { AutosaveIndicator } from "@/components/shared/autosave/autosave-indicator";
import { useMacro } from "@/hooks/macro/useMacro/useMacro";
import { useMacroCreate } from "@/hooks/macro/useMacroCreate/useMacroCreate";
import { useMacroUpdate } from "@/hooks/macro/useMacroUpdate/useMacroUpdate";
import { useAutosave } from "@/hooks/useAutosave";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { encodeBase64 } from "@/util/base64";
import { Check, Code, Copy, ExternalLink, GitFork, Loader2 } from "lucide-react";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseApiError } from "~/util/apiError";

import type { MacroLanguage } from "@repo/api/domains/macro/macro.schema";
import type { MacroCell as MacroCellType } from "@repo/api/domains/workbook/workbook-cells.schema";
import { decodeBase64Text } from "@repo/api/transforms/base64-text";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/ui/components/tooltip";
import { toast } from "@repo/ui/hooks/use-toast";

import { CellTitle } from "../cell-title";
import { CellWrapper } from "../cell-wrapper";
import { DraftMacroContext } from "../draft-macro-context";
import { WorkbookCodeEditor } from "../workbook-code-editor";
import { useWorkbookEntitySaved } from "../workbook-entity-saved-context";

interface MacroCellProps {
  cell: MacroCellType;
  onUpdate: (cell: MacroCellType) => void;
  onDelete: () => void;
  onRun?: () => void;
  executionStatus?: "idle" | "running" | "completed" | "error";
  executionError?: string;
  readOnly?: boolean;
  // Immutable code pinned at publish time. When present the cell renders
  // exclusively from it and never fetches the live macro row.
  snapshot?: { code: string; language?: MacroLanguage };
}

const languageLabels: Record<MacroLanguage, string> = {
  python: "Python",
  r: "R",
  javascript: "JavaScript",
};

export function MacroCellComponent({
  cell,
  onUpdate,
  onDelete,
  onRun,
  executionStatus,
  executionError,
  readOnly,
  snapshot,
}: MacroCellProps) {
  const macroId = cell.payload.macroId;
  const language = cell.payload.language;
  const { copy, copied } = useCopyToClipboard();
  const { t } = useTranslation("workbook");

  const useSnapshot = snapshot != null;
  const { data: macroData, isLoading: liveLoading } = useMacro(macroId, !useSnapshot);
  const macroLoading = !useSnapshot && liveLoading;
  const macroName = macroData?.name;
  const rawCode = useSnapshot ? snapshot.code : (macroData?.code ?? null);
  const macroCode = useMemo(() => {
    if (rawCode == null) return null;
    try {
      return decodeBase64Text(rawCode);
    } catch {
      return null;
    }
  }, [rawCode]);
  // Live row in edit mode, pinned language in snapshot mode; the cell payload
  // copy is only a fallback because it can go stale.
  const macroLanguage = useSnapshot ? snapshot.language : macroData?.language;
  const displayLanguage = macroLanguage ?? language;
  // Capability, not ownership: the detail payload already carries the
  // caller's `can(update)`, so an `admin`/"Can edit" grantee edits the macro
  // here exactly as they can on its own page.
  const canUpdateMacro = macroData?.capabilities.canUpdate ?? false;
  const isEditable = canUpdateMacro && !readOnly;
  const unreadable = rawCode != null && macroCode == null;
  // Read-only purely because the viewer may not update this macro (not because
  // the cell is rendered from a pinned snapshot or in a read-only host).
  const isReadOnlyWithoutUpdate = !useSnapshot && !readOnly && !!macroData && !canUpdateMacro;
  // Lineage: this macro is itself a fork of another one.
  const forkedFrom = useSnapshot ? undefined : macroData?.forkedFrom;

  // Separate mutation state keeps code saves and renames from disabling the
  // language selector; only its own request should lock it.
  const { mutateAsync: saveMacro } = useMacroUpdate(macroId);
  const { mutate: saveLanguage, isPending: isSavingLanguage } = useMacroUpdate(macroId);
  const { mutateAsync: forkMacro, isPending: isForking } = useMacroCreate();
  const onEntitySaved = useWorkbookEntitySaved();

  const [localCode, setLocalCode] = useState(macroCode);
  const [revision, setRevision] = useState({ code: macroCode, adopted: false });

  const registerDraftMacro = useContext(DraftMacroContext);
  const displayedCode = localCode ?? macroCode;
  useLayoutEffect(() => {
    if (!registerDraftMacro || useSnapshot || displayedCode == null) return;
    return registerDraftMacro(cell.id, { macroId, language: displayLanguage, code: displayedCode });
  }, [registerDraftMacro, useSnapshot, cell.id, macroId, displayLanguage, displayedCode]);

  // Mirror the protocol cell: persist via the shared `useAutosave` hook so a
  // failed save surfaces a toast and the indicator flips to "error" instead of
  // silently dropping the edit.
  const save = useCallback(
    async (code: string) => {
      try {
        await saveMacro({ id: macroId, code: encodeBase64(code) });
        onEntitySaved();
      } catch (err) {
        toast({ description: parseApiError(err)?.message, variant: "destructive" });
        throw err;
      }
    },
    [macroId, saveMacro, onEntitySaved],
  );

  const autosave = useAutosave<string>({
    value: localCode ?? "",
    toKey: (code) => code,
    save,
    enabled: isEditable && (localCode != null || unreadable),
  });

  // Another cell can save this same macro. Only replace a clean editor, and
  // rebase its autosave so the refetch doesn't cause a second write.
  const { rebase } = autosave;
  if (!autosave.isSaving && revision.code !== macroCode) {
    const adopted = !autosave.hasError && (localCode == null || localCode === autosave.savedKey);
    setRevision({ code: macroCode, adopted });
    if (adopted) setLocalCode(macroCode);
  }
  useLayoutEffect(() => {
    if (revision.adopted) rebase();
  }, [revision, rebase]);

  const handleCopy = () => {
    void copy(displayedCode ?? "");
  };

  // Fork a macro the viewer does not own into an editable copy they do, then
  // point this cell at the copy so it becomes editable in place.
  const handleFork = useCallback(async () => {
    if (!macroData) return;
    try {
      const suffix = crypto.randomUUID().slice(0, 8);
      const res = await forkMacro({
        name: `Copy of ${macroData.name}`.slice(0, 246) + ` ${suffix}`,
        description: macroData.description ?? undefined,
        language: macroData.language,
        code: macroData.code,
        forkedFrom: macroData.id,
      });
      onUpdate({
        ...cell,
        payload: {
          ...cell.payload,
          macroId: res.id,
          language: res.language,
          name: res.name,
        },
      });
    } catch {
      // useMacroCreate already surfaces the error toast.
    }
  }, [macroData, forkMacro, onUpdate, cell]);

  const handleLanguageChange = useCallback(
    (lang: MacroLanguage) => {
      saveLanguage(
        { id: macroId, language: lang },
        {
          onSuccess: (saved) => {
            const { cell: latest, onUpdate: updateLatest } = cellRef.current;
            if (latest.payload.macroId !== macroId) return;
            updateLatest({ ...latest, payload: { ...latest.payload, language: saved.language } });
          },
          onError: (err) => {
            toast({
              description: parseApiError(err)?.message ?? t("cells.languageSaveFailed"),
              variant: "destructive",
            });
          },
        },
      );
    },
    [macroId, saveLanguage, t],
  );

  const [langSelectOpen, setLangSelectOpen] = useState(false);

  // Track the latest cell so async saves merge into current state, not a
  // stale snapshot from when the save began. Sync in a layout effect (not during
  // render) so a speculative render never leaks into the ref.
  const cellRef = useRef({ cell, onUpdate });
  useLayoutEffect(() => {
    cellRef.current = { cell, onUpdate };
  }, [cell, onUpdate]);

  // Rename the shared macro row and repoint the cell label at the new name.
  // Renaming a fork resolves the auto-generated "Copy of ..." name in place.
  const [isRenaming, setIsRenaming] = useState(false);
  const handleRename = useCallback(
    async (next: string) => {
      setIsRenaming(true);
      try {
        const res = await saveMacro({ id: macroId, name: next });
        const { cell: latest, onUpdate: updateLatest } = cellRef.current;
        if (latest.payload.macroId !== macroId) return;
        updateLatest({ ...latest, payload: { ...latest.payload, name: res.name } });
      } catch (err) {
        const parsed = parseApiError(err);
        toast({
          description:
            parsed?.code === "REPOSITORY_DUPLICATE"
              ? t("cells.renameConflict")
              : (parsed?.message ?? t("cells.renameFailed")),
          variant: "destructive",
        });
        throw err;
      } finally {
        setIsRenaming(false);
      }
    },
    [macroId, saveMacro, t],
  );

  const displayName = cell.payload.name ?? macroName ?? "Macro";

  return (
    <CellWrapper
      icon={<Code className="h-3.5 w-3.5" />}
      label={
        <CellTitle
          name={displayName}
          canRename={isEditable}
          onRename={handleRename}
          isPending={isRenaming}
          labels={{
            rename: t("cells.rename"),
            save: t("cells.renameSave"),
            cancel: t("cells.renameCancel"),
          }}
        />
      }
      labelText={displayName}
      accentColor="var(--node-analysis)"
      isCollapsed={cell.isCollapsed}
      onToggleCollapse={(collapsed) => onUpdate({ ...cell, isCollapsed: collapsed })}
      onDelete={onDelete}
      executionStatus={executionStatus}
      executionError={executionError}
      readOnly={readOnly}
      forceActionsVisible={langSelectOpen}
      onRun={onRun}
      headerBadges={
        isReadOnlyWithoutUpdate || (isEditable && localCode != null) || forkedFrom ? (
          <div className="flex items-center gap-2">
            {forkedFrom ? (
              <IntentLink
                href={`/platform/macros/${forkedFrom}`}
                className="text-primary hover:text-primary text-xs underline underline-offset-2"
              >
                {t("cells.forkedFrom")}
              </IntentLink>
            ) : null}
            {isReadOnlyWithoutUpdate ? (
              <>
                <span className="text-muted-foreground text-xs">{t("cells.macroReadOnly")}</span>
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-primary h-6 w-6 shrink-0 p-0"
                        aria-label={t("cells.fork")}
                        onClick={() => void handleFork()}
                        disabled={isForking}
                      >
                        {isForking ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <GitFork className="h-3 w-3" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("cells.fork")}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </>
            ) : null}
            {isEditable && localCode != null ? (
              <AutosaveIndicator status={autosave.status} variant="compact" />
            ) : null}
          </div>
        ) : undefined
      }
      headerActions={
        <div className="flex items-center gap-1">
          <DocsHelpLink
            iconOnly
            path="/guide/devices-protocols/writing-macros"
            className="h-7 w-7 justify-center"
          />
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-primary h-7 w-7 p-0"
            title="Open macro in new tab"
          >
            <IntentLink
              href={`/platform/macros/${macroId}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open macro in new tab"
            >
              <ExternalLink className="h-3 w-3" />
            </IntentLink>
          </Button>
          {canUpdateMacro ? (
            <Select
              value={displayLanguage}
              disabled={isSavingLanguage}
              onValueChange={(v) => handleLanguageChange(v as MacroLanguage)}
              open={langSelectOpen}
              onOpenChange={setLangSelectOpen}
            >
              <SelectTrigger className="h-7 w-auto gap-1 border-none bg-transparent px-2 text-xs shadow-none">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.entries(languageLabels) as [MacroLanguage, string][]).map(
                  ([val, label]) => (
                    <SelectItem key={val} value={val} className="text-xs">
                      {label}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-muted-foreground px-2 text-xs">
              {languageLabels[displayLanguage]}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground h-7 w-7 p-0"
            onClick={handleCopy}
          >
            {copied ? (
              <Check className="text-status-active-foreground h-3 w-3" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </Button>
        </div>
      }
    >
      {macroLoading ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
        </div>
      ) : (
        <>
          {macroCode == null && (
            <p role="alert" className="text-muted-foreground px-3 py-4 text-xs">
              Could not load macro code
            </p>
          )}
          {(displayedCode != null || (isEditable && unreadable)) && (
            <WorkbookCodeEditor
              value={displayedCode ?? ""}
              onChange={isEditable ? setLocalCode : undefined}
              language={displayLanguage}
              minHeight={isEditable ? "120px" : "80px"}
              maxHeight={isEditable ? "500px" : "400px"}
              readOnly={!isEditable}
              syntaxLinting={isEditable}
            />
          )}
        </>
      )}
    </CellWrapper>
  );
}
