"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { Draft, DraftIssue } from "~/lib/protocol-draft";

import { useTranslation } from "@repo/i18n";
import type { Range } from "@repo/multispeq-protocol/source";

import { Timeline } from "./protocol-timeline";
import type { CodeEditorProps } from "./shared/code-editor-view";
import { protocolFields } from "./shared/protocol-fields";

export const InspectorSlot = createContext<HTMLDivElement | null>(null);

export function useInspector(
  draft: Draft | undefined,
  family: string,
  readOnly = false,
  checks?: { strict: boolean; setStrict?: (enabled: boolean) => void },
) {
  const { t } = useTranslation("iot");
  const tr = (key: string) => t("iot.preview." + key);
  const action = useMemo<NonNullable<CodeEditorProps["action"]>>(() => ({ current: null }), []);
  const slot = useContext(InspectorSlot);
  const [review, setReview] = useState<{ draft: Draft; issue: DraftIssue }>();
  const [undo, setUndo] = useState<{ text: string; range: Range; old: string }>();
  const message = (i: DraftIssue) => i.message ?? tr(i.key);
  const diagnostics = useMemo(
    () =>
      draft?.issues.map((i) => ({ ...i, message: i.message ?? t("iot.preview." + i.key) })) ?? [],
    [draft, t],
  );
  const editorProps = {
    action,
    extraExtensions: family === "multispeq" && !readOnly ? protocolFields : undefined,
    lintSource: useMemo(
      () => (doc: string) => (doc === draft?.text ? diagnostics : []),
      [draft, diagnostics],
    ),
  };
  function jump(range?: Range, insert?: string, focus = true) {
    if (!draft || !range || (readOnly && insert !== undefined)) return;
    if (!action.current && insert === undefined)
      action.pending = { text: draft.text, range, focus };
    return action.current?.(draft.text, range, insert, focus);
  }
  function visit(path: string, focus = true) {
    jump(draft?.index?.locate(path), undefined, focus);
  }
  const timeline = draft?.plan && <Timeline plan={draft.plan} visit={visit} />;
  const findings = !draft
    ? tr("checking")
    : draft.issues.length === 0
      ? family === "multispeq" && tr("passed")
      : draft.issues.map((i, n) => {
          const block = /^(\/\d+(?:\/_protocol_set_\/\d+)?)(?:\/|$)/.exec(i.path);
          const label = block && draft.index?.values.get(block[1] + "/label");
          return (
            <div key={n} className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={
                  i.severity === "error"
                    ? "text-destructive text-left underline"
                    : "text-status-stale-foreground text-left underline"
                }
                onClick={() => jump(i)}
              >
                {label &&
                  draft.text[label.from] === '"' &&
                  draft.text.slice(label.from + 1, label.to - 1) + " · "}
                {tr("line")} {draft.text.slice(0, i.from).split("\n").length} · {message(i)}{" "}
                <code className="break-all">{i.path}</code>
              </button>
              {i.related && (
                <button type="button" className="underline" onClick={() => visit(i.related ?? "")}>
                  {i.related}
                </button>
              )}
              {!readOnly && i.suggestion && (
                <button
                  type="button"
                  className="text-primary font-medium underline"
                  onClick={() => {
                    jump(i);
                    setReview({ draft, issue: i });
                  }}
                >
                  {tr("review")} · {i.suggestion}
                </button>
              )}
              {review?.draft === draft && review.issue === i && (
                <div className="bg-muted flex w-full flex-wrap gap-3 rounded p-3">
                  <del>{draft.text.slice(i.from, i.to)}</del>
                  <ins>{JSON.stringify(i.suggestion)}</ins>
                  <button type="button" onClick={() => setReview(undefined)}>
                    {tr("cancel")}
                  </button>
                  <button
                    type="button"
                    className="text-primary font-semibold"
                    onClick={() => {
                      const insert = JSON.stringify(i.suggestion);
                      if (jump(i, insert))
                        setUndo({
                          text: draft.text.slice(0, i.from) + insert + draft.text.slice(i.to),
                          range: { from: i.from, to: i.from + insert.length },
                          old: draft.text.slice(i.from, i.to),
                        });
                      setReview(undefined);
                    }}
                  >
                    {tr("apply")}
                  </button>
                </div>
              )}
            </div>
          );
        });
  const inspector = (
    <>
      <div
        aria-live="polite"
        className="bg-card max-h-48 shrink-0 space-y-1 overflow-y-auto px-3 py-2 text-xs"
      >
        {family === "multispeq" && checks && (
          <label className="float-right ml-3 flex items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              className="accent-primary"
              checked={checks.strict}
              disabled={!checks.setStrict}
              onChange={(e) => checks.setStrict?.(e.target.checked)}
            />
            {tr(checks.setStrict ? "strict" : "strictRequired")}
          </label>
        )}
        {draft &&
        draft.issues.length > 2 &&
        draft.issues.every((i) => i.key === "clamp" || i.key === "device") ? (
          <details>
            <summary className="text-status-stale-foreground cursor-pointer font-medium">
              {tr("deviceWaits")} ({draft.issues.length})
            </summary>
            {findings}
          </details>
        ) : typeof findings === "string" ? (
          <span>{findings}</span>
        ) : (
          findings
        )}
        {draft && undo?.text === draft.text && (
          <button
            type="button"
            className="text-primary ml-2 underline"
            onClick={() => {
              jump(undo.range, undo.old);
              setUndo(undefined);
            }}
          >
            {tr("undo")}
          </button>
        )}
      </div>
      {slot ? createPortal(timeline, slot) : timeline}
    </>
  );
  return { editorProps, inspector };
}

export { Timeline };
