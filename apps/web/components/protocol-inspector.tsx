"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { Draft, DraftIssue } from "~/lib/protocol-draft";

import { useTranslation } from "@repo/i18n";
import type { Span, Schedule } from "@repo/multispeq-protocol/schedule";
import type { Range } from "@repo/multispeq-protocol/source";

import type { CodeEditorProps } from "./shared/code-editor-view";
import { protocolFields } from "./shared/protocol-fields";

export const InspectorSlot = createContext<HTMLDivElement | null>(null);

export function useInspector(draft: Draft | undefined, family: string, readOnly = false) {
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
  function jump(range?: Range, insert?: string) {
    if (!draft || !range || (readOnly && insert !== undefined)) return;
    if (!action.current && insert === undefined) action.pending = { text: draft.text, range };
    return action.current?.(draft.text, range, insert);
  }
  function visit(path: string) {
    jump(draft?.index?.locate(path));
  }
  const timeline = draft?.plan && <Timeline plan={draft.plan} visit={visit} />;
  const inspector = (
    <>
      <div
        aria-live="polite"
        className="bg-card max-h-48 shrink-0 space-y-1 overflow-y-auto px-3 py-2 text-xs"
      >
        {!draft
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
                      <button
                        type="button"
                        className="underline"
                        onClick={() => visit(i.related ?? "")}
                      >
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
              })}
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

const tone = {
  pulse: "bg-primary",
  wait: "bg-chart-3",
  illumination: "bg-chart-2",
  unknown: "bg-muted",
};
function ms(us: number) {
  return us / 1000 + " ms";
}
export function Timeline({ plan, visit }: { plan: Schedule; visit?: (path: string) => void }) {
  const { t } = useTranslation("iot");
  const tr = (key: string) => t("iot.preview." + key);
  const [count, setCount] = useState(12);
  const [selected, setSelected] = useState<Span>();
  const active =
    selected && plan.steps.includes(selected)
      ? selected
      : plan.steps.find((s) => s.kind === "pulse");
  const visible = plan.steps.slice(0, count);
  return (
    <section className="bg-card text-foreground mb-4 space-y-3 rounded-lg border p-3 text-xs tabular-nums">
      <div className="flex flex-wrap justify-between gap-2">
        <strong className="text-sm">{tr("title")}</strong>
        <span className="text-muted-foreground">{tr("offline")}</span>
      </div>
      <div className="flex items-center justify-between">
        {tr(plan.partial ? "partial" : "total")}
        <strong className="text-lg">{ms(plan.totalUs)}</strong>
      </div>
      <div className="flex flex-wrap gap-3">
        {(["pulse", "illumination", "wait"] as const).map((kind, i) => (
          <span key={kind}>
            <span className={"mr-1 inline-block size-2 rounded-sm " + tone[kind]} />
            {tr(kind)} · {ms([plan.pulseUs, plan.illuminationUs, plan.waitUs][i])}
          </span>
        ))}
      </div>
      {plan.totalUs > 0 && (
        <div>
          <div className="bg-muted flex h-5 overflow-hidden rounded">
            {plan.steps.map((step, i) => (
              <button
                type="button"
                tabIndex={-1}
                key={i}
                title={step.path}
                aria-label={step.path}
                onClick={() => {
                  setSelected(step);
                  visit?.(step.path);
                }}
                className={tone[step.kind]}
                style={{ width: (step.durationUs / plan.totalUs) * 100 + "%" }}
              />
            ))}
          </div>
          <div className="text-muted-foreground flex justify-between">
            <span>0</span>
            <span>{ms(plan.totalUs)}</span>
          </div>
        </div>
      )}
      <div className="max-h-60 divide-y overflow-y-auto">
        {visible.map((step, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={step === active}
            className="hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary flex w-full flex-wrap justify-between gap-1 rounded px-1 py-1.5 text-left"
            onClick={() => {
              setSelected(step);
              visit?.(step.path);
            }}
          >
            <span>
              {step.label && step.label + " · "}
              {tr("repeat")} {step.repeat + 1} · {tr(step.kind)}
            </span>
            <span>
              {step.intervalUs > 0 && step.intervalUs + " µs · "}
              {step.kind === "unknown"
                ? "?"
                : step.startUs === null
                  ? "+ " + ms(step.durationUs)
                  : step.startUs / 1000 + " – " + ms(step.startUs + step.durationUs)}
            </span>
          </button>
        ))}
      </div>
      {count < plan.steps.length && (
        <button type="button" className="underline" onClick={() => setCount(count + 24)}>
          {tr("more")} ({plan.steps.length - count})
        </button>
      )}
      {active && (
        <div className="bg-muted space-y-1 rounded p-2">
          <div>
            {tr("repeat")} {active.repeat + 1}
            {active.inner > 0 && " · protocol_repeats #" + (active.inner + 1)} · {tr("cycle")}{" "}
            {active.cycle + 1} · {tr(active.kind)}
          </div>
          {active.kind === "pulse" && (
            <>
              <div>
                {active.pulses} × {active.lights.length} × {active.intervalUs} µs ={" "}
                {ms(active.durationUs)}
              </div>
              <div className="flex h-4 gap-px">
                {Array.from({ length: Math.min(60, active.pulses) }, (_, i) => (
                  <span key={i} className="bg-primary/70 flex-1" />
                ))}
              </div>
              <div>
                LED {active.lights.join(", ")} · detectors [{active.detectors.join(", ")}]
              </div>
            </>
          )}
          {[active.path, active.definition].map(
            (p) =>
              p && (
                <button
                  type="button"
                  key={p}
                  disabled={!visit}
                  className="block break-all text-left font-mono enabled:underline"
                  onClick={() => visit?.(p)}
                >
                  {p}
                </button>
              ),
          )}
        </div>
      )}
      <p className="text-muted-foreground">{tr("setup")}</p>
    </section>
  );
}
