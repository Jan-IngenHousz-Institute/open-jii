"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import { CodeViewerFrame } from "~/components/shared/code-viewer-frame";
import { JsonFormatToggle } from "~/components/shared/json-format-toggle";
import { useDebounce } from "~/hooks/useDebounce";
import { useJsonFormatStyle } from "~/hooks/useJsonFormatStyle";
import type { ProtocolDraftRef } from "~/hooks/useProtocolDraft";
import { useStrictValidationRequired } from "~/hooks/useProtocolDraft";
import { formatJson, reformatJsonString } from "~/lib/json-format";
import { readDraft } from "~/lib/protocol-draft";
import { formatFileSize } from "~/util/format-file-size";

import type { JsonValue } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { CopyButton } from "@repo/ui/components/copy-button";
import { cn } from "@repo/ui/lib/utils";

import { useInspector } from "./protocol-inspector";

interface ProtocolCodeEditorProps {
  family?: string;
  raw?: ProtocolDraftRef;
  value: unknown;
  onChange: (value: JsonValue | undefined) => void;
  onValidationChange?: (isValid: boolean) => void;
  label: string;
  placeholder?: string;
  title?: React.ReactNode;
  headerActions?: React.ReactNode;
  height?: string;
  borderless?: boolean;
}

export default function ProtocolCodeEditor({
  family = "multispeq",
  raw,
  value,
  onChange,
  onValidationChange,
  label,
  placeholder,
  title,
  headerActions,
  height = "700px",
  borderless,
}: ProtocolCodeEditorProps) {
  const { t } = useTranslation("common");
  const { t: tIot } = useTranslation("iot");
  const { style, setStyle } = useJsonFormatStyle();
  const required = useStrictValidationRequired();
  const [extraChecks, setExtraChecks] = useState(raw?.strict ?? false);
  const strict = required || extraChecks;

  // The parent feeds parsed edits back as value, including undefined while typing.
  // Only format the original document until the user supplies their own text.
  const [initial] = useState(() => value);
  const [edited, setEdited] = useState(raw?.current);
  const text = useMemo(() => edited ?? formatJson(initial, { style }), [edited, initial, style]);
  const [debounced] = useDebounce(text, 200);
  const draft = useMemo(
    () => (text === debounced ? readDraft(text, family, strict) : undefined),
    [debounced, text, family, strict],
  );
  const { editorProps, inspector } = useInspector(draft, family, false, {
    strict,
    setStrict: required
      ? undefined
      : (next) => {
          if (raw) raw.strict = next;
          setExtraChecks(next);
        },
  });
  const report = useEffectEvent((code: JsonValue | undefined) => {
    onValidationChange?.(code !== undefined);
    onChange(code);
  });
  useEffect(() => {
    if (draft) report(draft.value);
  }, [draft]);

  function updateText(next: string) {
    if (raw) raw.current = next;
    setEdited(next);
  }
  function change(next: string) {
    onValidationChange?.(false);
    onChange(undefined);
    updateText(next);
  }
  function toggleFormat() {
    if (!draft?.index) return;
    const next = style === "compact" ? "expanded" : "compact";
    setStyle(next);
    updateText(reformatJsonString(text, { style: next }));
  }

  return (
    <CodeViewerFrame
      className={cn(
        "w-full min-w-0 [&>div:first-child]:flex-wrap",
        borderless && "flex h-full flex-col rounded-none border-0 shadow-none",
      )}
      title={title}
      label={label || "JSON"}
      stats={`${text.split("\n").length} ${t("common.lines")} - ${formatFileSize(new Blob([text]).size)}`}
      actions={
        <>
          {headerActions}
          <JsonFormatToggle
            style={style}
            onToggle={toggleFormat}
            disabled={!draft?.index}
            disabledLabel={tIot(draft ? "iot.preview.syntax" : "iot.preview.checking")}
          />
          <CopyButton value={text} label={t("common.copy")} copiedLabel={t("common.copied")} />
        </>
      }
    >
      <div className={cn("relative", borderless && "min-h-32 flex-1 overflow-hidden")}>
        {!text && placeholder && (
          <div className="text-muted-foreground pointer-events-none absolute left-12 top-4 z-10 text-sm">
            {placeholder}
          </div>
        )}
        <CodeEditor
          value={text}
          onChange={change}
          language="json"
          height={height}
          {...editorProps}
          lintDelay={300}
        />
      </div>
      {inspector}
    </CodeViewerFrame>
  );
}
