"use client";

import { CodeEditor } from "~/components/shared/code-editor";
import type { CodeEditorProps } from "~/components/shared/code-editor";

export type {
  CodeLanguage as EditorLanguage,
  Diagnostic,
  LintSource,
} from "~/components/shared/code-editor";

type WorkbookCodeEditorProps = Omit<CodeEditorProps, "density" | "height"> & { className?: string };

export function WorkbookCodeEditor({
  minHeight = "80px",
  maxHeight = "400px",
  className = "",
  ...props
}: WorkbookCodeEditorProps) {
  return (
    <div
      className={`border-border bg-card rounded-md border ${className}`}
      style={{ minHeight, maxHeight }}
    >
      <CodeEditor
        {...props}
        height="auto"
        minHeight={minHeight}
        maxHeight={maxHeight}
        density="compact"
      />
    </div>
  );
}
