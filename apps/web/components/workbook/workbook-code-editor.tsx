"use client";

import { CodeEditor } from "~/components/shared/code-editor";
import type { CodeEditorProps } from "~/components/shared/code-editor";

import { useTranslation } from "@repo/i18n";

import { useBlockView } from "./block-layout";
import { ResizeHandle } from "./resize-handle";

export type {
  CodeLanguage as EditorLanguage,
  Diagnostic,
  LintSource,
} from "~/components/shared/code-editor";

type WorkbookCodeEditorProps = Omit<CodeEditorProps, "density" | "height"> & {
  className?: string;
  fill?: boolean;
  resizable?: boolean;
};

export function WorkbookCodeEditor({
  minHeight = "80px",
  maxHeight = "400px",
  className = "",
  fill = false,
  resizable = false,
  ...props
}: WorkbookCodeEditorProps) {
  const { t } = useTranslation("workbook");
  const view = useBlockView();
  const focused = view === "source" || view === "both";
  const height = fill
    ? "100%"
    : focused
      ? view === "both"
        ? "max(100px, 100cqh - 88px)"
        : "max(120px, 100dvh - 116px)"
      : resizable
        ? "var(--code-height, auto)"
        : "auto";
  const limit =
    fill || focused ? height : resizable ? `var(--code-height, ${maxHeight})` : maxHeight;
  const editor = (
    <div
      className={`border-border bg-card overflow-hidden rounded-md border ${fill ? "[&>div]:h-full" : ""} ${className}`}
      style={{ minHeight, maxHeight: limit, height }}
    >
      <CodeEditor
        {...props}
        height={height}
        minHeight={minHeight}
        maxHeight={limit}
        density="compact"
      />
    </div>
  );
  if (!resizable) return editor;
  return (
    <div className="flex min-w-0">
      <div
        className="min-w-0"
        style={{ width: focused ? "100%" : "min(100% - 16px, var(--code-width, 100%))" }}
      >
        {editor}
        {!focused && (
          <ResizeHandle
            variable="--code-height"
            label={t("layout.editorHeight")}
            min={Number.parseInt(minHeight)}
            max={1600}
          />
        )}
      </div>
      {!focused && (
        <ResizeHandle
          variable="--code-width"
          label={t("layout.editorWidth")}
          min={220}
          max={3200}
          axis="x"
        />
      )}
    </div>
  );
}
