"use client";

import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage, syntaxTree } from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { forceLinting, lintGutter, linter } from "@codemirror/lint";
import type { Diagnostic } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useMemo, useRef } from "react";
import { useIsDarkTheme } from "~/hooks/useIsDarkTheme";

import { buildCommandExtensions } from "./command-completions";

export type CodeLanguage = "json" | "javascript" | "python" | "r" | "markdown" | "yaml" | "text";
export type { Diagnostic };

export type LintSource = (doc: string) => Diagnostic[];

const getLanguageExtension = (language: CodeLanguage) => {
  switch (language) {
    case "json":
      return json();
    case "javascript":
      return javascript();
    case "python":
      return python();
    case "r":
      return StreamLanguage.define(r);
    case "markdown":
      return markdown();
    case "yaml":
      return yaml();
    case "text":
      // Plain text (e.g. a free-form device command); no language extension.
      return [];
  }
};

const baseTheme = EditorView.theme({
  "&": { fontSize: "14px" },
  ".cm-content": {
    fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
    padding: "16px 0",
    lineHeight: "20px",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    borderRight: "none",
    paddingRight: "8px",
    overflow: "visible",
  },
  ".cm-gutter-lint .cm-gutterElement": {
    padding: "0 4px !important",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    lineHeight: "20px",
  },
  ".cm-gutterElement": { padding: "0 8px 0 16px !important" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto" },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy #e53e3e",
    textDecorationSkipInk: "none",
    textUnderlineOffset: "3px",
  },
  ".cm-lintRange-warning": {
    backgroundImage: "none",
    textDecoration: "underline wavy #d97706",
    textDecorationSkipInk: "none",
    textUnderlineOffset: "3px",
  },
  ".cm-diagnostic": {
    padding: "4px 8px",
    fontSize: "13px",
  },
  ".cm-diagnostic-error": {
    borderLeft: "3px solid #e53e3e",
  },
  ".cm-diagnostic-warning": {
    borderLeft: "3px solid #d97706",
  },
});

const compactTheme = EditorView.theme({
  "&": { fontSize: "13px" },
  ".cm-content": { padding: "12px 0" },
});

/**
 * Applied last, after any dark token theme, so the editor's chrome comes from
 * the contract rather than from CodeMirror's built-in palette. The background
 * is transparent on purpose: the surrounding panel already paints `bg-card`, so
 * the editor inherits it and follows a theme swap without knowing anything.
 *
 * Syntax token colours are the one thing left to the library — `oneDark` below
 * in dark mode, CodeMirror's default in light. They are a code palette rather
 * than a brand one, and defining our own would need `@lezer/highlight`, which
 * is not a direct dependency here.
 */
const surfaceTheme = EditorView.theme({
  "&": { backgroundColor: "transparent", color: "var(--foreground)" },
  ".cm-content": { caretColor: "var(--foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--muted-foreground)" },
  ".cm-activeLine": { backgroundColor: "var(--muted)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--accent)",
  },
  ".cm-panels": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)" },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderColor: "var(--border)",
  },
});

// StreamLanguage-based languages (R) produce minimal diagnostics; only Lezer-parsed langs get useful ones.
export function createSyntaxLinter(delay = 500) {
  return linter(
    (view) => {
      const diagnostics: Diagnostic[] = [];
      const doc = view.state.doc;
      const tree = syntaxTree(view.state);
      const errorLines = new Set<number>();

      tree.iterate({
        enter: (node) => {
          if (node.type.isError) {
            const line = doc.lineAt(node.from);
            if (errorLines.has(line.number)) return;
            errorLines.add(line.number);

            const lineText = line.text;
            const firstNonSpace = lineText.search(/\S/);
            const from = firstNonSpace >= 0 ? line.from + firstNonSpace : line.from;
            const to = line.from + lineText.length;

            if (from < to) {
              diagnostics.push({
                from,
                to,
                severity: "error",
                message: `Syntax error on line ${line.number}`,
              });
            }
          }
        },
      });
      return diagnostics;
    },
    { delay },
  );
}

export type EditorAction = (
  text: string,
  range: { from: number; to: number },
  insert?: string,
  focus?: boolean,
) => boolean;
export interface CodeEditorProps {
  action?: React.RefObject<EditorAction | null> & {
    pending?: { text: string; range: { from: number; to: number }; focus?: boolean };
  };
  extraExtensions?: Extension[];
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  density?: "compact";
  lintSource?: LintSource;
  lintDelay?: number;
  syntaxLinting?: boolean;
  /** Makes the editor a single-line device command input, with autocomplete and hover hints. */
  commandInputPlaceholder?: string;
  basicSetup?: {
    lineNumbers?: boolean;
    highlightActiveLineGutter?: boolean;
    highlightActiveLine?: boolean;
    foldGutter?: boolean;
    bracketMatching?: boolean;
    closeBrackets?: boolean;
    autocompletion?: boolean;
    indentOnInput?: boolean;
    tabSize?: number;
    syntaxHighlighting?: boolean;
  };
}

export function CodeEditorView({
  value,
  onChange,
  language,
  readOnly = false,
  height,
  minHeight,
  maxHeight,
  density,
  lintSource,
  lintDelay = 300,
  action,
  extraExtensions,
  syntaxLinting = false,
  commandInputPlaceholder,
  basicSetup: basicSetupOverrides,
}: CodeEditorProps) {
  const isDark = useIsDarkTheme();

  // CodeMirror reconfigures the whole editor, forcing a layout, whenever `onChange` or
  // `basicSetup` changes identity, so both stay the same object across renders.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const handleChange = useCallback((val: string) => {
    onChangeRef.current?.(val);
  }, []);

  const extensions = useMemo(() => {
    const exts: Extension[] = [
      ...(extraExtensions ?? []),
      getLanguageExtension(language),
      EditorView.lineWrapping,
      baseTheme,
    ];

    const hasLinting = !!(lintSource ?? syntaxLinting);
    if (hasLinting) {
      exts.push(lintGutter());
    }

    if (lintSource) {
      exts.push(linter((view) => lintSource(view.state.doc.toString()), { delay: lintDelay }));
    } else if (syntaxLinting) {
      exts.push(createSyntaxLinter(lintDelay));
    }

    if (density === "compact") {
      exts.push(compactTheme);
    }

    if (commandInputPlaceholder !== undefined) {
      exts.push(
        ...buildCommandExtensions({
          singleLine: true,
          placeholder: commandInputPlaceholder,
          readOnly,
        }),
      );
    }

    // Order matters: the dark token palette first, then our surface, so the
    // editor's background and gutters stay on the contract either way.
    if (isDark) {
      exts.push(oneDark);
    }
    exts.push(surfaceTheme);

    return exts;
  }, [
    language,
    extraExtensions,
    lintSource,
    syntaxLinting,
    lintDelay,
    density,
    commandInputPlaceholder,
    readOnly,
    isDark,
  ]);

  const hasLinting = !!(lintSource ?? syntaxLinting);

  const handleCreateEditor = useCallback(
    (view: EditorView) => {
      if (action)
        action.current = (text, { from, to }, insert, focus = true) => {
          if (
            !view.dom.isConnected ||
            view.state.doc.toString() !== text ||
            (view.state.readOnly && insert !== undefined)
          )
            return false;
          view.dispatch({
            changes: insert === undefined ? undefined : { from, to, insert },
            selection: { anchor: from, head: insert === undefined ? to : from + insert.length },
            scrollIntoView: focus,
            userEvent: insert === undefined ? "select" : "input.complete",
          });
          if (focus) view.focus();
          // Preview navigation must keep both keyboard focus and the page in place.
          else
            view.scrollDOM.scrollTop = view.lineBlockAt(from).top - view.scrollDOM.clientHeight / 2;
          return true;
        };
      if (action?.pending) {
        const { text, range, focus } = action.pending;
        action.pending = undefined;
        action.current?.(text, range, undefined, focus);
      }
      if (hasLinting) {
        setTimeout(() => forceLinting(view), 100);
      }
    },
    [action, hasLinting],
  );

  const {
    lineNumbers = true,
    highlightActiveLineGutter = !readOnly,
    highlightActiveLine = !readOnly,
    foldGutter = true,
    bracketMatching = true,
    closeBrackets = !readOnly,
    autocompletion = false,
    indentOnInput = true,
    syntaxHighlighting = true,
    tabSize = language === "python" || language === "r" ? 4 : 2,
  } = basicSetupOverrides ?? {};

  const basicSetup = useMemo(
    () => ({
      lineNumbers,
      highlightActiveLineGutter,
      highlightActiveLine,
      foldGutter,
      bracketMatching,
      closeBrackets,
      autocompletion,
      indentOnInput,
      syntaxHighlighting,
      tabSize,
    }),
    [
      lineNumbers,
      highlightActiveLineGutter,
      highlightActiveLine,
      foldGutter,
      bracketMatching,
      closeBrackets,
      autocompletion,
      indentOnInput,
      syntaxHighlighting,
      tabSize,
    ],
  );

  return (
    <CodeMirror
      // `theme="none"`: the default is `"light"`, which injects a hard white
      // `.cm-editor` background that survived every override we layered on top.
      // With no theme of its own, the surface comes from `surfaceTheme` and the
      // token palette from `oneDark`/the default highlight style.
      theme="none"
      value={value}
      onChange={handleChange}
      onCreateEditor={handleCreateEditor}
      readOnly={readOnly}
      editable={!readOnly}
      height={height}
      minHeight={minHeight}
      maxHeight={maxHeight}
      extensions={extensions}
      basicSetup={basicSetup}
    />
  );
}
