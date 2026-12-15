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
export type ProtocolDraftRef = React.RefObject<string | undefined> & { strict?: boolean };
export const ProtocolDraftContext = createContext<ProtocolDraftRef | null>(null);

// The server can return object keys in JSONB order. Array order still matters.
function codeKey(value: JsonValue | undefined) {
  return value === undefined ? "" : hashKey([value]);
}

export function useStrictValidationRequired() {
  return !(
    useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING) ??
    FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING]
  );
}

export function useProtocolDraft(id: string, protocol: ProtocolDetail | undefined) {
  const local = useRef<string | undefined>(undefined);
  const raw: ProtocolDraftRef = useContext(ProtocolDraftContext) ?? local;
  // A raw revision can arrive before the query has loaded the protocol family.
  const [edit, setEdit] = useState<string | { value: JsonValue | undefined } | undefined>(
    () => raw.current,
  );
  const isEditing = edit !== undefined && !!protocol?.capabilities.canUpdate;
  const { mutateAsync: updateProtocol, isPending: isUpdating } = useProtocolUpdate(id);
  const { t } = useTranslation("common");
  const { t: tIot } = useTranslation("iot");
  const strict = useStrictValidationRequired() || raw.strict;
  const family = protocol?.family;
  const editedCode = useMemo(() => {
    if (typeof edit !== "string") return edit?.value;
    return family ? readDraft(edit, family, strict).value : undefined;
  }, [edit, family, strict]);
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
      // Older records may predate strict validation. Never discard an actual edit,
      // including duplicate keys that JSON.parse alone would silently collapse.
      const draft =
        revision !== undefined && family ? readDraft(revision, family, strict) : undefined;
      if (
        protocol &&
        (revision === undefined ||
          (draft?.index && codeKey(JSON.parse(draft.text) as JsonValue) === codeKey(protocol.code)))
      ) {
        raw.current = undefined;
        setEdit(undefined);
        return;
      }
      const problem = draft?.issues.find((i) => i.severity === "error");
      toast({
        description: problem?.message ?? tIot("iot.preview." + (problem?.key ?? "checking")),
        variant: "destructive",
      });
      return;
    }
    const saved = await autosave.flushVerified();
    if (!saved || (raw.current !== undefined && raw.current !== revision)) return;
    raw.current = undefined;
    setEdit(undefined);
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
      startEditing: () => setEdit({ value: protocol?.code }),
    },
  };
}
