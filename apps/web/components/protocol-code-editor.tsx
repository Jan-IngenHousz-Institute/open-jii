"use client";

import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { Check, Copy } from "lucide-react";
import { useCallback, useMemo, useEffect, useRef, useState } from "react";
import type { FC } from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import { JsonFormatToggle } from "~/components/shared/json-format-toggle";
import { useDebounce } from "~/hooks/useDebounce";
import { useJsonFormatStyle } from "~/hooks/useJsonFormatStyle";
import type { JsonFormatStyle } from "~/lib/json-format";
import { formatJson, reformatJsonString } from "~/lib/json-format";
import { readDraft } from "~/lib/protocol-draft";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics";
import type { JsonValue } from "@repo/api/domains/protocol/protocol.schema";
import { Button } from "@repo/ui/components/button";
import { Label } from "@repo/ui/components/label";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";

import { useInspector } from "./protocol-inspector";

interface ProtocolCodeEditorProps {
  // Anything JSON-serializable: a protocol's shape is device-defined. Parsed
  // documents leave through `onChange`; unparseable text arrives as undefined.
  family?: string;
  raw?: React.RefObject<string | undefined>;
  value: unknown;
  onChange: (value: JsonValue | undefined) => void;
  onValidationChange?: (isValid: boolean) => void;
  label: string;
  placeholder?: string;
  error?: string;
  title?: React.ReactNode;
  headerActions?: React.ReactNode;
  height?: number | string;
  borderless?: boolean;
  readOnly?: boolean;
}

const ProtocolCodeEditor: FC<ProtocolCodeEditorProps> = ({
  family = "multispeq",
  raw,
  value,
  onChange,
  onValidationChange,
  label,
  placeholder,
  error,
  title,
  headerActions,
  height = 700,
  borderless = false,
  readOnly = false,
}) => {
  const { copy: copyToClipboard, copied } = useCopyToClipboard();
  const [editorCode, setEditorCode] = useState<string | undefined>(raw?.current);
  const [debouncedEditorCode] = useDebounce(editorCode, 200);
  const isUserEditingRef = useRef(raw?.current !== undefined);
  const { style, isHydrated, setStyle } = useJsonFormatStyle();
  const appliedStyleRef = useRef<JsonFormatStyle | null>(null);

  // Stable refs for callbacks to avoid infinite effect re-runs
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onValidationChangeRef = useRef(onValidationChange);
  onValidationChangeRef.current = onValidationChange;

  const validationAsWarning =
    useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING) ??
    FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING];

  // Props are stored JSON values, so even a string document is serialized with
  // quotes. Raw mid-typing text lives in editorCode and is never re-serialized.
  const initialEditorValue = formatJson(value, { style });

  // Initialize editor code from props only once. This must happen on the very
  // first effect flush: `onChange` feeds back into `value`, so a deferred seed
  // reads a `value` that has already collapsed to the caller's empty fallback.
  useEffect(() => {
    if (editorCode === undefined && !isUserEditingRef.current) {
      setEditorCode(initialEditorValue);
      appliedStyleRef.current = style;
    }
  }, [initialEditorValue, editorCode, style]);

  // The stored preference resolves an effect later than the seed above. Relay
  // out the document that is already in the editor rather than re-deriving it
  // from props, which keeps this independent of the `value` feedback loop.
  useEffect(() => {
    if (!isHydrated || editorCode === undefined || isUserEditingRef.current) return;
    if (appliedStyleRef.current === style) return;
    appliedStyleRef.current = style;
    setEditorCode((current) =>
      current === undefined ? current : reformatJsonString(current, { style }),
    );
  }, [isHydrated, style, editorCode]);

  // Use editor code for display, or fall back to prop value
  const editorValue = editorCode ?? initialEditorValue;

  const handleCopy = async () => {
    await copyToClipboard(editorValue);
  };

  const getJsonStats = () => {
    const lines = editorValue.split("\n").length;
    const size = new Blob([editorValue]).size;
    const formatSize = (bytes: number) => {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };
    return { lines, size: formatSize(size) };
  };

  const stats = getJsonStats();

  const draft = useMemo(
    () =>
      debouncedEditorCode === undefined || debouncedEditorCode !== editorValue
        ? undefined
        : readDraft(editorValue, family, !validationAsWarning),
    [debouncedEditorCode, editorValue, family, validationAsWarning],
  );
  const isValidJson = !!draft?.index;
  const { editorProps, inspector } = useInspector(draft, family, readOnly);
  useEffect(() => {
    if (!draft) return;
    onValidationChangeRef.current?.(draft.value !== undefined);
    onChangeRef.current(draft.value);
  }, [draft]);
  const handleChange = useCallback(
    (val: string) => {
      isUserEditingRef.current = true;
      if (raw) raw.current = val;
      onValidationChangeRef.current?.(false);
      onChangeRef.current(undefined);
      setEditorCode(val);
    },
    [raw],
  );
  const handleToggleFormat = useCallback(() => {
    if (!draft?.index) return;
    const next: JsonFormatStyle = style === "compact" ? "expanded" : "compact";
    setStyle(next);
    appliedStyleRef.current = next;
    const formatted = reformatJsonString(draft.text, { style: next });
    if (raw) raw.current = formatted;
    setEditorCode(formatted);
  }, [draft, style, setStyle, raw]);
  const heightStr = typeof height === "number" ? `${height}px` : height;

  return (
    <div className={cn("flex w-full min-w-0 flex-col", borderless ? "h-full" : "gap-1.5")}>
      {label && <Label>{label}</Label>}
      <div
        className={cn(
          "overflow-hidden",
          borderless
            ? "flex h-full flex-col"
            : "shadow-xs border-border rounded-md border transition-shadow duration-200 hover:shadow-md",
          error && !borderless && "border-destructive",
        )}
      >
        {/* Header */}
        <div className="border-border bg-muted flex flex-wrap items-center justify-between border-b px-4 py-2">
          <div className="flex items-center gap-3">
            {title && <span className="text-foreground text-sm font-medium">{title}</span>}
            {title && <span className="text-muted-foreground/50">|</span>}
            <span className="text-muted-foreground text-xs font-medium">JSON</span>
            <span className="text-muted-foreground text-xs">
              {stats.lines} lines - {stats.size}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {headerActions}
            <JsonFormatToggle
              style={style}
              onToggle={handleToggleFormat}
              disabled={!isValidJson || readOnly}
              disabledLabel={isValidJson ? "Read-only" : "Fix the JSON syntax to reformat"}
            />
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleCopy}
                    className="hover:bg-muted h-7 w-7 p-0"
                  >
                    {copied ? (
                      <Check className="text-status-active-foreground h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{copied ? "Copied!" : "Copy code"}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>

        {/* CodeMirror Editor */}
        <div className={cn("relative", borderless && "min-h-32 flex-1 overflow-hidden")}>
          {/* Placeholder overlay */}
          {!editorValue && placeholder && (
            <div className="text-muted-foreground pointer-events-none absolute left-12 top-4 z-10 text-sm">
              {placeholder}
            </div>
          )}
          <CodeEditor
            value={editorValue}
            onChange={handleChange}
            language="json"
            height={heightStr}
            readOnly={readOnly}
            {...editorProps}
            lintDelay={300}
          />
        </div>
        {inspector}
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  );
};

export default ProtocolCodeEditor;
