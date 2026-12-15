import { render } from "@/test/test-utils";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";

import type { CodeEditorProps } from "../code-editor-view";
import { CodeEditorView } from "../code-editor-view";

interface CodeMirrorProps {
  onCreateEditor: (view: EditorView) => void;
  onChange: (value: string) => void;
  basicSetup: object;
  extensions: unknown[];
}

const codeMirror = vi.hoisted(() => {
  const props: CodeMirrorProps[] = [];
  return { props };
});

vi.mock("@uiw/react-codemirror", () => ({
  default: (props: CodeMirrorProps) => {
    codeMirror.props.push(props);
    return null;
  },
}));

describe("CodeEditorView", () => {
  it("keeps the props CodeMirror reconfigures on stable while the caller re-renders", () => {
    const firstChange = vi.fn();
    const secondChange = vi.fn();
    const { rerender } = render(
      <CodeEditorView
        value="{}"
        language="json"
        onChange={firstChange}
        basicSetup={{ tabSize: 2 }}
      />,
    );
    rerender(
      <CodeEditorView
        value="{}"
        language="json"
        onChange={secondChange}
        basicSetup={{ tabSize: 2 }}
      />,
    );

    const first = codeMirror.props.at(0);
    const last = codeMirror.props.at(-1);
    expect(last?.onChange).toBe(first?.onChange);
    expect(last?.basicSetup).toBe(first?.basicSetup);
    expect(last?.extensions).toBe(first?.extensions);

    last?.onChange("[]");
    expect(secondChange).toHaveBeenCalledWith("[]");
    expect(firstChange).not.toHaveBeenCalled();
  });
});

it("replays pending selections without focus and refuses writes to stale or read-only text", () => {
  const value = '[{"label":"Probe"}]';
  const range = { from: 11, to: 16 };
  const action: NonNullable<CodeEditorProps["action"]> = {
    current: null,
    pending: { text: value, range, focus: false },
  };
  render(<CodeEditorView language="json" value={value} action={action} />);
  const view = new EditorView({ doc: value, parent: document.body });
  try {
    codeMirror.props.at(-1)?.onCreateEditor(view);
    expect(action.pending).toBeUndefined();
    expect(view.hasFocus).toBe(false);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe(
      "Probe",
    );
    expect(action.current?.("[]", range, "other")).toBe(false);
    expect(action.current?.(value, range, "Test")).toBe(true);
    expect(view.state.doc.toString()).toBe('[{"label":"Test"}]');
    view.setState(EditorState.create({ doc: value, extensions: [EditorState.readOnly.of(true)] }));
    expect(action.current?.(value, range, "other")).toBe(false);
    expect(action.current?.(value, range)).toBe(true);
  } finally {
    view.destroy();
  }
  expect(action.current?.(value, range)).toBe(false);
});
