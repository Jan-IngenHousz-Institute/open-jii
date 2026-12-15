"use client";

import { JsonCodeViewer } from "@/components/json-code-viewer";
import ProtocolCodeEditor from "@/components/protocol-code-editor";
import { CodeEditorHeaderActions } from "@/components/shared/code-editor-header-actions";
import type { AutosaveStatus } from "@/hooks/useAutosave";
import { useContext, useMemo } from "react";
import { createPortal } from "react-dom";

import type { JsonValue } from "@repo/api/domains/protocol/protocol.schema";
import { schedule } from "@repo/multispeq-protocol/schedule";

import { InspectorSlot } from "../protocol-inspector";
import { Timeline } from "../protocol-timeline";

// `string` covers the editor's mid-keystroke raw text; otherwise any JSON
// document, since a protocol's shape is device-defined.
export type ProtocolCode = JsonValue | undefined;

interface ProtocolCodePanelProps {
  family?: string;
  raw?: React.RefObject<string | undefined>;
  code: JsonValue;
  /** `can(update)`: gating here moved from creator-identity to capability. */
  canEdit: boolean;
  isEditing: boolean;
  editedCode: ProtocolCode;
  handleChange: (value: ProtocolCode) => void;
  status: AutosaveStatus;
  closeEditing: () => void;
  startEditing: () => void;
  title?: React.ReactNode;
  placeholder?: string;
  height?: string;
  borderless?: boolean;
}

export function ProtocolCodePanel({
  family,
  raw,
  code,
  canEdit,
  isEditing,
  editedCode,
  handleChange,
  status,
  closeEditing,
  startEditing,
  title,
  placeholder,
  height = "700px",
  borderless = false,
}: ProtocolCodePanelProps) {
  const slot = useContext(InspectorSlot);
  const plan = useMemo(
    () => (!isEditing && family === "multispeq" ? schedule(code) : undefined),
    [code, family, isEditing],
  );
  if (isEditing) {
    return (
      <ProtocolCodeEditor
        raw={raw}
        family={family}
        value={editedCode ?? []}
        onChange={handleChange}
        label=""
        placeholder={placeholder}
        title={title}
        headerActions={<CodeEditorHeaderActions status={status} onClose={closeEditing} />}
        height={height}
        borderless={borderless}
      />
    );
  }

  return (
    <div className="flex h-full flex-col overflow-auto">
      <JsonCodeViewer
        value={code}
        height={height}
        title={title}
        onEditStart={canEdit ? startEditing : undefined}
        className={borderless ? "h-full rounded-none border-0 shadow-none" : undefined}
      />
      {plan && (slot ? createPortal(<Timeline plan={plan} />, slot) : <Timeline plan={plan} />)}
    </div>
  );
}
