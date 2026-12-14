"use client";

import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FC } from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import type { Diagnostic } from "~/components/shared/code-editor";
import { JsonFormatToggle } from "~/components/shared/json-format-toggle";
import { useDebounce } from "~/hooks/useDebounce";
import { useJsonFormatStyle } from "~/hooks/useJsonFormatStyle";
import type { JsonFormatStyle } from "~/lib/json-format";
import { formatJson, reformatJsonString } from "~/lib/json-format";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics/feature-flags";
import {
  findProtocolErrorLine,
  getErrorMessage,
  validateProtocolJson,
} from "@repo/api/domains/protocol/protocol-validator";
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

interface ProtocolCodeEditorProps {
  // Anything JSON-serializable: a protocol's shape is device-defined. Parsed
  // documents leave through `onChange`; unparseable text arrives as undefined.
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

function computeProtocolDiagnostics(doc: string, asWarning: boolean): Diagnostic[] {
  if (!doc.trim()) return [];
  const diagnostics: Diagnostic[] = [];
  try {
    const parsed = JSON.parse(doc) as unknown;
    const result = validateProtocolJson(parsed);
    if (!result.success && result.error) {
      for (const issue of result.error) {
        const { line, message } = findProtocolErrorLine(doc, issue);
        const docLines = doc.split("\n");
        let from = 0;
        for (let i = 0; i < Math.min(line - 1, docLines.length); i++) {
          from += docLines[i].length + 1;
        }
        const to = from + (docLines[line - 1]?.length ?? 0);
        diagnostics.push({ from, to, severity: asWarning ? "warning" : "error", message });
      }
    }
  } catch (e) {
    let errorPos = 0;
    if (e instanceof SyntaxError && e.message) {
      const posMatch = /position (\d+)/.exec(e.message);
      if (posMatch) errorPos = parseInt(posMatch[1], 10);
    }
    diagnostics.push({
      from: Math.min(errorPos, doc.length),
      to: Math.min(errorPos + 1, doc.length),
      severity: "error",
      message: "Invalid JSON syntax",
    });
  }
  return diagnostics;
}

const ProtocolCodeEditor: FC<ProtocolCodeEditorProps> = ({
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
  const [isValidJson, setIsValidJson] = useState(true);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [editorCode, setEditorCode] = useState<string | undefined>(undefined);
  const [debouncedEditorCode] = useDebounce(editorCode, 200);
  const isUserEditingRef = useRef(false);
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

  useEffect(() => {
    // Not seeded yet (debounce window after mount): nothing to report — an
    // "invalid" verdict here would flash red on every open before text exists.
    if (debouncedEditorCode === undefined) return;

    // Seeded but empty: the user cleared the editor. Report no value and
    // invalid, so a cleared editor can never silently persist "".
    if (!debouncedEditorCode) {
      onChangeRef.current(undefined);
      // oxlint-disable-next-line react/set-state-in-effect -- Keep the validity indicator and parent callbacks on the same debounced revision.
      setIsValidJson(false);
      onValidationChangeRef.current?.(false);
      return;
    }

    try {
      const parsedValue = JSON.parse(debouncedEditorCode) as unknown;
      setIsValidJson(true);

      // Validate protocol schema
      const result = validateProtocolJson(parsedValue);

      if (!result.success && result.error) {
        setValidationWarnings(result.error.map((e) => getErrorMessage(e)));

        // Block save only in strict mode
        if (!validationAsWarning) {
          onChangeRef.current(undefined);
          onValidationChangeRef.current?.(false);
          return;
        }
      } else {
        setValidationWarnings([]);
      }

      // Always set valid in warning mode, or when validation passes
      onValidationChangeRef.current?.(true);

      // Emit the parsed document for every valid JSON, including string values.
      // Emitting the editor source instead would add another encoding layer.
      onChangeRef.current(parsedValue as JsonValue);
    } catch {
      setIsValidJson(false);
      setValidationWarnings(["Invalid JSON syntax"]);
      onChangeRef.current(undefined);
      onValidationChangeRef.current?.(false);
    }
  }, [debouncedEditorCode, validationAsWarning]);

  const handleChange = useCallback((val: string) => {
    isUserEditingRef.current = true;
    setEditorCode(val);
  }, []);

  // Reformatting is a rewrite of the document, so it only ever runs on an explicit click.
  const handleToggleFormat = useCallback(() => {
    const next: JsonFormatStyle = style === "compact" ? "expanded" : "compact";
    setStyle(next);
    appliedStyleRef.current = next;
    setEditorCode((current) => reformatJsonString(current ?? "", { style: next }));
  }, [style, setStyle]);

  // The PostHog flag resolves async. A new lint source when it flips makes the editor lint again,
  // so existing diagnostics take the right severity instead of staying stale.
  const protocolLintSource = useCallback(
    (doc: string): Diagnostic[] => computeProtocolDiagnostics(doc, validationAsWarning),
    [validationAsWarning],
  );

  const heightStr = typeof height === "number" ? `${height}px` : height;

  return (
    <div className={cn("grid w-full", borderless ? "h-full" : "gap-1.5")}>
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
        <div className="flex items-center justify-between border-b border-border bg-muted px-4 py-2">
          <div className="flex items-center gap-3">
            {title && <span className="text-sm font-medium text-foreground">{title}</span>}
            {title && <span className="text-muted-foreground/50">|</span>}
            <span className="text-xs font-medium text-muted-foreground">JSON</span>
            <span className="text-xs text-muted-foreground">
              {stats.lines} lines - {stats.size}
            </span>
            {!isValidJson && <span className="text-xs text-destructive">Invalid JSON</span>}
            {validationWarnings.length > 0 && isValidJson && (
              <span
                className={cn(
                  "text-xs",
                  validationAsWarning ? "text-status-stale-foreground" : "text-destructive",
                )}
              >
                {validationWarnings[0]}
                {validationWarnings.length > 1 && ` (+${validationWarnings.length - 1} more)`}
              </span>
            )}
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
                    className="h-7 w-7 p-0 hover:bg-muted"
                  >
                    {copied ? (
                      <Check className="h-3 w-3 text-status-active-foreground" />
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
        <div className={cn("relative", borderless && "flex-1")}>
          {/* Placeholder overlay */}
          {!editorValue && placeholder && (
            <div className="pointer-events-none absolute top-4 left-12 z-10 text-sm text-muted-foreground">
              {placeholder}
            </div>
          )}
          <CodeEditor
            value={editorValue}
            onChange={handleChange}
            language="json"
            height={heightStr}
            readOnly={readOnly}
            lintSource={protocolLintSource}
            lintDelay={300}
          />
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
};

export default ProtocolCodeEditor;
