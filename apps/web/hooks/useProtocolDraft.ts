"use client";

import { useProtocolUpdate } from "@/hooks/protocol/useProtocolUpdate/useProtocolUpdate";
import { useAutosave } from "@/hooks/useAutosave";
import { readDraft } from "@/lib/protocol-draft";
import { hashKey } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";
import { parseApiError } from "~/util/apiError";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics";
import type { JsonValue, ProtocolDetail } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

// The detail layout stays mounted when switching between Overview and Run.
export const ProtocolDraftContext = createContext<React.RefObject<string | undefined> | null>(null);

// The server can return object keys in JSONB order. Array order still matters.
function codeKey(value: JsonValue | undefined) {
  return value === undefined ? "" : hashKey([value]);
}

export function useProtocolDraft(id: string, protocol: ProtocolDetail | undefined) {
  const local = useRef<string | undefined>(undefined);
  const raw = useContext(ProtocolDraftContext) ?? local;
  const [recovered] = useState(() => raw.current);
  const [editing, setEditing] = useState(recovered !== undefined);
  const isEditing = editing && !!protocol?.capabilities.canUpdate;
  const { mutateAsync: updateProtocol, isPending: isUpdating } = useProtocolUpdate(id);
  const { t } = useTranslation("common");
  const { t: tIot } = useTranslation("iot");
  const strict = !(
    useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING) ??
    FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING]
  );
  const family = protocol?.family;
  const initial = useMemo(
    () =>
      recovered !== undefined && family ? readDraft(recovered, family, strict).value : undefined,
    [recovered, family, strict],
  );
  // Once typing starts, undefined is the current pending or invalid revision.
  const [edit, setEdit] = useState<{ value: JsonValue | undefined }>();
  const editedCode = edit ? edit.value : initial;
  const autosave = useAutosave({
    value: editedCode,
    initialSavedKey: codeKey(protocol?.code),
    toKey: codeKey,
    isValid: (value) => value !== undefined,
    enabled: isEditing,
    save: async (code) => {
      const revision = raw.current;
      try {
        await updateProtocol({ id, code });
        if (raw.current === revision) raw.current = undefined;
      } catch (err) {
        toast({
          description: parseApiError(err)?.message ?? t("autosave.failed"),
          variant: "destructive",
        });
        throw err;
      }
    },
  });
  const closeEditing = async () => {
    const revision = raw.current;
    if (editedCode === undefined) {
      const problem =
        revision !== undefined && family
          ? readDraft(revision, family, strict).issues.find((i) => i.severity === "error")
          : undefined;
      toast({
        description: problem?.message ?? tIot("iot.preview." + (problem?.key ?? "checking")),
        variant: "destructive",
      });
      return;
    }
    const saved = await autosave.flushVerified();
    if (!saved || (raw.current !== undefined && raw.current !== revision)) return;
    raw.current = undefined;
    setEditing(false);
  };
  return {
    updateProtocol,
    isUpdating,
    editor: {
      raw,
      isEditing,
      editedCode,
      handleChange: (value: JsonValue | undefined) => setEdit({ value }),
      status: autosave.status,
      closeEditing,
      startEditing: () => {
        setEdit({ value: protocol?.code });
        setEditing(true);
      },
    },
  };
}
