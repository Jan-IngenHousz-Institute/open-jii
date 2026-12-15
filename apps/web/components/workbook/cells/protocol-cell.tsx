"use client";

import { DocsHelpLink } from "@/components/docs-help-link";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { AutosaveIndicator } from "@/components/shared/autosave/autosave-indicator";
import { JsonFormatToggle } from "@/components/shared/json-format-toggle";
import { useProtocol } from "@/hooks/protocol/useProtocol/useProtocol";
import { useProtocolCreate } from "@/hooks/protocol/useProtocolCreate/useProtocolCreate";
import { useProtocolUpdate } from "@/hooks/protocol/useProtocolUpdate/useProtocolUpdate";
import { useAutosave } from "@/hooks/useAutosave";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useJsonFormatStyle } from "@/hooks/useJsonFormatStyle";
import type { JsonFormatStyle } from "@/lib/json-format";
import { formatJson, jsonDocKey, reformatJsonString } from "@/lib/json-format";
import {
  registerProtocolCodeSource,
  useProtocolText,
  draftKey,
  WorkbookScope,
  persistDraft,
  markPersisted,
} from "@/lib/protocol-code-registry";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Check, Copy, ExternalLink, GitFork, Hand, Loader2, Microscope } from "lucide-react";
import {
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInspector } from "~/components/protocol-inspector";
import { readDraft } from "~/lib/protocol-draft";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";
import { parseApiError } from "~/util/apiError";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics";
import type { JsonValue, SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import type { ProtocolCell as ProtocolCellType } from "@repo/api/domains/workbook/workbook-cells.schema";
import { useTranslation } from "@repo/i18n";
import { protocolRequiresInteraction } from "@repo/iot";
import { runnable } from "@repo/multispeq-protocol/schedule";
import { Button } from "@repo/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/ui/components/tooltip";
import { toast } from "@repo/ui/hooks/use-toast";

import { CellTitle } from "../cell-title";
import { CellWrapper } from "../cell-wrapper";
import { WorkbookCodeEditor } from "../workbook-code-editor";
import { useWorkbookEntitySaved } from "../workbook-entity-saved-context";

interface ProtocolCellProps {
  cell: ProtocolCellType;
  onUpdate: (cell: ProtocolCellType) => void;
  onDelete: () => void;
  onRun?: () => void;
  executionStatus?: "idle" | "running" | "completed" | "error";
  executionError?: string;
  readOnly?: boolean;
  // Immutable code/family pinned at publish time. When present the cell renders
  // exclusively from it and never fetches the live protocol row. `code` is
  // optional because the snapshot schema types it as `unknown`.
  snapshot?: { code?: unknown; family?: SensorFamily };
}

export function ProtocolCellComponent({
  cell,
  onUpdate,
  onDelete,
  onRun,
  executionStatus,
  executionError,
  readOnly,
  snapshot,
}: ProtocolCellProps) {
  const protocolId = cell.payload.protocolId;
  const { copy, copied } = useCopyToClipboard();
  const { style, isHydrated, setStyle } = useJsonFormatStyle();
  const appliedStyleRef = useRef<JsonFormatStyle | null>(null);
  const { t } = useTranslation("iot");
  const { t: tWorkbook } = useTranslation("workbook");

  const useSnapshot = snapshot != null;
  const { data: protocolData, isLoading: liveLoading } = useProtocol(protocolId, !useSnapshot);
  const protocolLoading = !useSnapshot && liveLoading;
  const protocolName = protocolData?.name;
  // Newly-created protocols have an empty code array; render that as "[]" so owners can fill it in
  // rather than treating it as a load failure. Presence, not truthiness: 0 and
  // false are valid stored JSON documents under the widened contract (OJD-1711).
  const protocolCode = useSnapshot
    ? formatJson(snapshot.code ?? [], { style })
    : protocolData?.code === null || protocolData?.code === undefined
      ? null
      : formatJson(protocolData.code, { style });

  const protocolFamily = useSnapshot ? snapshot.family : protocolData?.family;
  // Capability, not ownership: see the macro cell, the detail payload
  // carries the caller's `can(update)`, so a "Can edit" grantee edits here too.
  const canUpdateProtocol = protocolData?.capabilities.canUpdate ?? false;
  const isEditable = !useSnapshot && canUpdateProtocol && !readOnly;
  // Read-only purely because the viewer may not update this protocol (not
  // because the cell is rendered from a pinned snapshot or in a read-only host).
  const isReadOnlyWithoutUpdate = !useSnapshot && !readOnly && !!protocolData && !canUpdateProtocol;
  // Lineage: this protocol is itself a fork of another one.
  const forkedFrom = useSnapshot ? undefined : protocolData?.forkedFrom;

  const { mutateAsync: saveProtocol } = useProtocolUpdate(protocolId);
  const { mutateAsync: forkProtocol, isPending: isForking } = useProtocolCreate();
  const onEntitySaved = useWorkbookEntitySaved();

  const scope = useContext(WorkbookScope);
  const key = draftKey(useSnapshot ? "snapshot/" + scope : scope, protocolId);
  const { text, change } = useProtocolText(key);
  const sharedCode = useSnapshot ? protocolCode : (text ?? protocolCode);
  const [repair, setRepair] = useState<{ key: string; text: string }>();
  const repairing = isReadOnlyWithoutUpdate && repair?.key === key;
  const localCode = repairing ? repair.text : sharedCode;
  const strict = !(
    useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING) ??
    FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING]
  );
  const family = protocolFamily ?? "generic";
  const sharedDraft = useMemo(
    () => (sharedCode == null ? undefined : readDraft(sharedCode, family, strict)),
    [sharedCode, family, strict],
  );
  // A prospective fork belongs solely to this cell. The workbook still points at the original.
  const draft = useMemo(
    () => (repairing ? readDraft(repair.text, family, strict) : sharedDraft),
    [repairing, repair, family, strict, sharedDraft],
  );
  const { inspector, editorProps } = useInspector(
    draft,
    family,
    !isEditable && (!repairing || isForking),
  );
  useEffect(() => {
    if (repairing || !isHydrated || !sharedDraft?.index || appliedStyleRef.current === style)
      return;
    appliedStyleRef.current = style;
    if (!useSnapshot && text !== undefined) change(reformatJsonString(text, { style }), false);
  }, [style, sharedDraft, repairing, isHydrated, text, change, useSnapshot]);
  // Mirror the standalone protocol/macro editors: persist via the shared
  // `useAutosave` hook so debounce, status and flush behave identically across
  // all three editors. Protocol code is a JSON document; `isValid` skips saves
  // while the editor is mid-keystroke with text that does not yet parse.
  const save = useCallback(
    async (code: string) => {
      try {
        await persistDraft(key, code, async () => {
          await saveProtocol({
            id: protocolId,
            code: JSON.parse(code) as JsonValue,
          });
          onEntitySaved();
        });
      } catch (err) {
        toast({ description: parseApiError(err)?.message, variant: "destructive" });
        throw err;
      }
    },
    [protocolId, saveProtocol, onEntitySaved, key],
  );

  // Rewrites the document, so it only ever runs on an explicit click. Autosave
  // keys off the parsed value, so a pure reflow is not persisted.
  const handleToggleFormat = useCallback(() => {
    const next: JsonFormatStyle = style === "compact" ? "expanded" : "compact";
    setStyle(next);
    appliedStyleRef.current = next;
    if (!useSnapshot && localCode != null) {
      const formatted = reformatJsonString(localCode, { style: next });
      if (repairing) setRepair({ key, text: formatted });
      else change(formatted, false);
    }
  }, [localCode, change, style, setStyle, useSnapshot, repairing, key]);
  const isValidCode = (code: string) => draft?.text === code && draft.value !== undefined;
  const autosave = useAutosave<string>({
    value: sharedCode ?? "",
    initialSavedKey: protocolCode == null ? undefined : jsonDocKey(protocolCode),
    // Identity is the parsed protocol, not the text: reformatting must not save.
    toKey: jsonDocKey,
    isValid: (code) => sharedDraft?.text === code && sharedDraft.value !== undefined,
    save,
    enabled: isEditable && sharedCode != null,
  });

  const current = useRef({ draft: sharedDraft, autosave });
  useLayoutEffect(() => {
    current.current = { draft: sharedDraft, autosave };
    if (
      isEditable &&
      sharedDraft?.value !== undefined &&
      jsonDocKey(sharedDraft.text) === autosave.savedKey &&
      !autosave.isSaving
    ) {
      markPersisted(key, sharedDraft.text);
    }
  });
  useLayoutEffect(() => {
    if (useSnapshot || !protocolFamily) return;
    return registerProtocolCodeSource(
      key,
      (raw) => {
        if (raw !== undefined && raw !== current.current.draft?.text) return null;
        const value = current.current.draft?.value;
        return Array.isArray(value) ? (value as Record<string, unknown>[]) : null;
      },
      protocolFamily,
      () => current.current.autosave.flushVerified(),
    );
  }, [key, protocolFamily, useSnapshot]);
  // Protocols with a physical open/close clamp gate (par_led_start_on_*) pause
  // with the device silent until the user acts. Surface a prompt while the cell
  // runs so it does not look hung. See OJD-1643.
  const requiresInteraction = useMemo(() => {
    const raw = localCode ?? protocolCode;
    if (raw == null) return false;
    try {
      return protocolRequiresInteraction(JSON.parse(raw));
    } catch {
      return false;
    }
  }, [localCode, protocolCode]);

  const handleCopy = () => {
    void copy(localCode ?? protocolCode ?? "");
  };

  // Fork a protocol the viewer does not own into an editable copy they do, then
  // point this cell at the copy so it becomes editable in place.
  const handleFork = useCallback(async () => {
    const src = protocolData;
    if (!src || !draft) return;
    if (draft.value === undefined) {
      setRepair({ key, text: draft.text });
      return;
    }
    try {
      const suffix = crypto.randomUUID().slice(0, 8);
      const res = await forkProtocol({
        name: `Copy of ${src.name}`.slice(0, 246) + ` ${suffix}`,
        description: src.description ?? undefined,
        code: draft.value,
        family: src.family,
        forkedFrom: src.id,
      });
      setRepair(undefined);
      onUpdate({
        ...cell,
        payload: { ...cell.payload, protocolId: res.id, name: res.name },
      });
    } catch {
      // useProtocolCreate already surfaces the error toast.
    }
  }, [protocolData, forkProtocol, onUpdate, cell, draft, key]);

  // Track the latest cell so the async rename merges into current state, not a
  // stale snapshot from when the save began. Sync in a layout effect (not during
  // render) so a speculative render never leaks into the ref.
  const cellRef = useRef(cell);
  useLayoutEffect(() => {
    cellRef.current = cell;
  }, [cell]);

  // Rename the shared protocol row and repoint the cell label at the new name.
  // Renaming a fork resolves the auto-generated "Copy of ..." name in place.
  const [isRenaming, setIsRenaming] = useState(false);
  const handleRename = useCallback(
    async (next: string) => {
      setIsRenaming(true);
      try {
        const res = await saveProtocol({ id: protocolId, name: next });
        const latest = cellRef.current;
        onUpdate({ ...latest, payload: { ...latest.payload, name: res.name } });
      } catch (err) {
        const parsed = parseApiError(err);
        toast({
          description:
            parsed?.code === "REPOSITORY_DUPLICATE"
              ? tWorkbook("cells.renameConflict")
              : (parsed?.message ?? tWorkbook("cells.renameFailed")),
          variant: "destructive",
        });
        throw err;
      } finally {
        setIsRenaming(false);
      }
    },
    [protocolId, saveProtocol, onUpdate, tWorkbook],
  );

  const displayName = cell.payload.name ?? protocolName ?? "Protocol";

  return (
    <CellWrapper
      icon={<Microscope className="h-3.5 w-3.5" />}
      label={
        <CellTitle
          name={displayName}
          canRename={isEditable}
          onRename={handleRename}
          isPending={isRenaming}
          labels={{
            rename: tWorkbook("cells.rename"),
            save: tWorkbook("cells.renameSave"),
            cancel: tWorkbook("cells.renameCancel"),
          }}
        />
      }
      labelText={displayName}
      accentColor="var(--node-measurement)"
      isCollapsed={cell.isCollapsed}
      onToggleCollapse={(collapsed) => onUpdate({ ...cell, isCollapsed: collapsed })}
      onDelete={onDelete}
      onRun={onRun}
      runDisabledReason={
        !repairing && runnable(sharedDraft?.value, family) ? undefined : t("iot.preview.paused")
      }
      executionStatus={executionStatus}
      executionError={executionError}
      readOnly={readOnly}
      headerBadges={
        protocolFamily ||
        (isEditable && localCode != null) ||
        isReadOnlyWithoutUpdate ||
        forkedFrom ? (
          <div className="flex items-center gap-2">
            {protocolFamily ? (
              <span className="text-muted-foreground text-xs capitalize">
                {getSensorFamilyLabel(protocolFamily)}
              </span>
            ) : null}
            {forkedFrom ? (
              <IntentLink
                href={`/platform/protocols/${forkedFrom}`}
                className="text-primary hover:text-primary text-xs underline underline-offset-2"
              >
                {tWorkbook("cells.forkedFrom")}
              </IntentLink>
            ) : null}
            {isReadOnlyWithoutUpdate ? (
              <>
                {!repairing && (
                  <span className="text-muted-foreground hidden text-xs md:inline">
                    {tWorkbook("cells.protocolReadOnly")}
                  </span>
                )}
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-primary h-6 w-6 shrink-0 p-0"
                        aria-label={tWorkbook("cells.fork")}
                        onClick={() => void handleFork()}
                        disabled={isForking || (repairing && draft?.value === undefined)}
                      >
                        {isForking ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <GitFork className="h-3 w-3" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{tWorkbook("cells.fork")}</TooltipContent>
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
            path="/guide/devices-protocols/writing-protocols"
            className="h-7 w-7 justify-center"
          />
          <JsonFormatToggle
            style={style}
            onToggle={handleToggleFormat}
            disabled={localCode == null || !isValidCode(localCode)}
            disabledLabel="Fix the JSON syntax to reformat"
          />
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-primary h-7 w-7 p-0"
            title="Open protocol in new tab"
          >
            <IntentLink
              href={`/platform/protocols/${protocolId}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open protocol in new tab"
            >
              <ExternalLink className="h-3 w-3" />
            </IntentLink>
          </Button>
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
      {executionStatus === "running" && requiresInteraction ? (
        <div className="bg-muted text-foreground mx-3 mb-2 flex items-start gap-2 rounded-lg p-3">
          <Hand className="text-primary mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("iot.protocolRunner.interactionTitle")}</p>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {t("iot.protocolRunner.interactionHint")}
            </p>
          </div>
        </div>
      ) : null}
      {protocolLoading ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />
        </div>
      ) : localCode != null || protocolCode != null ? (
        <>
          {repairing && (
            <div className="bg-muted mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md p-2 text-xs">
              <span>{tWorkbook("cells.repairFork")}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setRepair(undefined)}
                disabled={isForking}
              >
                {tWorkbook("cells.cancelRepair")}
              </Button>
            </div>
          )}
          <WorkbookCodeEditor
            key={repairing ? "repair" : "source"}
            {...editorProps}
            value={localCode ?? protocolCode ?? ""}
            onChange={
              isEditable
                ? (v) => change(v)
                : repairing && !isForking
                  ? (v) => setRepair({ key, text: v })
                  : undefined
            }
            language="json"
            minHeight={isEditable ? "120px" : "80px"}
            maxHeight={isEditable ? "500px" : "400px"}
            readOnly={!isEditable && (!repairing || isForking)}
          />
          {inspector}
        </>
      ) : (
        <p className="text-muted-foreground px-3 py-4 text-xs">Could not load protocol code</p>
      )}
    </CellWrapper>
  );
}
