"use client";

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { useTranslation } from "@repo/i18n";
import type { Schedule, Span } from "@repo/multispeq-protocol/schedule";
import { cn } from "@repo/ui/lib/utils";

const tone = {
  pulse: "var(--tone-pulse)",
  wait: "var(--chart-3)",
  illumination: "var(--tone-illumination)",
  unknown: "var(--muted)",
};
// Pulses stay blue-green and light stays green, although `--primary` turns green in dark mode.
const toneVariables =
  "[--tone-illumination:var(--chart-2)] [--tone-pulse:var(--primary)] dark:[--tone-illumination:var(--primary)] dark:[--tone-pulse:var(--chart-2)]";
const pageSize = 100;
function pageStart(index: number) {
  return Math.floor(index / pageSize) * pageSize;
}

function Pages({
  length,
  current,
  onPage,
}: {
  length: number;
  current: number;
  onPage: (i: number) => void;
}) {
  const { t } = useTranslation("iot");
  if (length <= pageSize) return null;
  return (
    <select
      value={current}
      aria-label={t("iot.preview.range")}
      className="bg-card h-8 rounded border px-1"
      onChange={(e) => onPage(Number(e.target.value))}
    >
      {Array.from({ length: Math.ceil(length / pageSize) }, (_, i) => i * pageSize).map((start) => (
        <option key={start} value={start}>
          {start + 1}–{Math.min(length, start + pageSize)}
        </option>
      ))}
    </select>
  );
}

const ms = (us: number) => us / 1000 + " ms";
const sum = (steps: Span[]) => steps.reduce((total, step) => total + step.durationUs, 0);

// Record.end describes samples in the first average only. The next block's
// start also includes following waits, other averages and inner repeats.
function groupBlocks({ records, steps }: Schedule) {
  const starts = records.filter(
    (r, i) => r.path !== records[i - 1]?.path || r.repeat !== records[i - 1]?.repeat,
  );
  return starts.map(({ path, repeat, label, first }, i) => {
    const rows = steps.slice(first, starts[i + 1]?.first);
    return {
      path,
      repeat,
      label,
      first,
      rows,
      duration: sum(rows),
      partial: rows.some((s) => s.kind === "unknown"),
    };
  });
}

function Intervals({ step }: { step: Span }) {
  const { t } = useTranslation("iot");
  const total = step.pulses * step.lights.length;
  const count = Math.min(8, total);
  function time(slot: number) {
    return (step.startUs === null ? "+ " : "") + ms((step.startUs ?? 0) + slot * step.intervalUs);
  }
  const [offset, setOffset] = useState(0);
  const start = Math.min(offset, total - count);
  const label = t("iot.preview.intervals");
  return (
    <div className="space-y-1">
      <div>
        LED · {label} {start + 1}–{start + count} / {total}
      </div>
      <div className="flex h-5 gap-px">
        {Array.from({ length: count }, (_, i) => {
          const led = step.lights[(start + i) % step.lights.length];
          return (
            <span
              key={i}
              className="bg-primary text-primary-foreground flex-1 text-center leading-5"
              title={`#${start + i + 1} · LED ${led} · ${step.intervalUs} µs`}
            >
              {led}
            </span>
          );
        })}
      </div>
      <div className="text-muted-foreground flex justify-between">
        <span>{time(start)}</span>
        <span>{time(start + count)}</span>
      </div>
      {total > count && (
        <input
          type="range"
          aria-label={label}
          className="accent-primary w-full"
          min={0}
          max={total - count}
          value={start}
          onChange={(event) => setOffset(event.currentTarget.valueAsNumber)}
        />
      )}
    </div>
  );
}

export function Timeline({
  plan,
  visit,
}: {
  plan: Schedule;
  visit?: (path: string, focus?: boolean) => void;
}) {
  const { t } = useTranslation("iot");
  const tr = (key: string) => t("iot.preview." + key);
  const blocks = useMemo(() => groupBlocks(plan), [plan]);
  const [selection, select] = useState<{
    path: string;
    repeat: number;
    row: number;
    collapsed?: boolean;
  }>();
  const [zoom, setZoom] = useState<"all" | "block" | "cycle">("all");
  const selected = blocks.findIndex(
    (b) => b.path === selection?.path && b.repeat === selection.repeat,
  );
  const index =
    selected >= 0
      ? selected
      : Math.max(
          0,
          blocks.findIndex((b) => b.rows.some((s) => s.kind === "pulse")),
        );
  const block = blocks.at(index);
  const row = selected >= 0 ? block?.rows.at(selection?.row ?? 0) : undefined;
  const active = row ?? block?.rows.find((s) => s.kind === "pulse") ?? block?.rows.at(0);
  const compact =
    plan.steps.length <= 12 && blocks.every((b) => b.path === block?.path && b.rows.length);
  const scale = !block?.duration
    ? "all"
    : zoom === "cycle" && active?.kind !== "pulse"
      ? "block"
      : zoom;
  const visible = scale === "all" || !block ? plan.steps : block.rows;
  const duration = scale === "all" || !block ? plan.totalUs : block.duration;
  const offset = scale === "all" ? 0 : visible[0]?.startUs;
  const tick = (us: number) => (offset == null ? "+ " + ms(us) : ms(offset + us));
  const firstBlock = pageStart(index);
  const activeIndex = block && active ? block.rows.indexOf(active) : 0;
  const firstRow = pageStart(activeIndex);
  const page = blocks.slice(firstBlock, firstBlock + pageSize);
  // One proportional bar, even for thousands of sub-pixel intervals.
  const segments = useMemo(() => {
    let end = 0;
    return visible
      .filter((step) => step.durationUs > 0)
      .map((step) => {
        const start = end;
        end += step.durationUs;
        return { step, start, end };
      });
  }, [visible]);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(true);
  useLayoutEffect(() => {
    if (!scroll.current || !list.current) return;
    scroll.current = false;
    const target = list.current.querySelector<HTMLElement>('[aria-pressed="true"], [data-current]');
    if (target) list.current.scrollTop = target.offsetTop - 32;
  });
  function choose(i: number, step?: Span, reveal = true) {
    const b = blocks[i];
    const row = step
      ? b.rows.indexOf(step)
      : Math.max(
          0,
          b.rows.findIndex((s) => s.kind === "pulse"),
        );
    scroll.current = reveal;
    select({ path: b.path, repeat: b.repeat, row });
    visit?.(step?.path ?? b.path + "/label", false);
  }
  const multipleSets = blocks.some(
    (b) =>
      b.path.includes("/_protocol_set_/") &&
      !b.path.startsWith("/0/") &&
      !b.path.startsWith("/_protocol_set_/"),
  );
  function name(b: (typeof blocks)[number]) {
    const number = Number(b.path.split("/").at(-1)) + 1;
    const set = b.path.split("/_protocol_set_/")[0];
    const prefix = multipleSets ? `${tr("set")} ${Number(set.slice(1)) + 1} · ` : "";
    return `${prefix}${tr("repeat")} ${b.repeat + 1} · ${tr("block")} ${number}${b.label ? " · " + b.label : ""}`;
  }
  function caption(s: Span) {
    return [
      s.inner > 0 && "protocol_repeats #" + (s.inner + 1),
      s.average > 0 && s.kind === "pulse" && tr("average") + " " + (s.average + 1),
      s.kind === "pulse" && tr("cycle") + " " + (s.cycle + 1),
      tr(s.kind),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <section
      className={cn(
        "bg-card text-foreground mb-4 min-w-0 space-y-2 rounded-lg border p-3 text-xs tabular-nums",
        toneVariables,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-sm">{tr("title")}</strong>
        <span className="text-muted-foreground">{tr("offline")}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between">
        {tr(plan.partial ? "partial" : "total")}
        <strong className="text-lg">{ms(plan.totalUs)}</strong>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {(["pulse", "illumination", "wait"] as const).map((kind, i) => (
          <span key={kind}>
            <span
              className="mr-1 inline-block size-2 rounded-sm"
              style={{ background: tone[kind] }}
            />
            {tr(kind)} · {ms([plan.pulseUs, plan.illuminationUs, plan.waitUs][i])}
          </span>
        ))}
      </div>
      {blocks.length > 1 && !compact && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="hover:bg-muted rounded p-1.5 disabled:opacity-40"
            aria-label={tr("previousBlock")}
            disabled={!index}
            onClick={() => choose(index - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <Pages length={blocks.length} current={firstBlock} onPage={(i) => choose(i)} />
          <select
            aria-label={tr("goToBlock")}
            value={index}
            onChange={(e) => choose(Number(e.target.value))}
            className="bg-card h-8 min-w-0 flex-1 rounded-md border px-2 font-medium"
          >
            {page.map((b, i) => (
              <option key={i} value={firstBlock + i}>
                {name(b)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="hover:bg-muted rounded p-1.5 disabled:opacity-40"
            aria-label={tr("nextBlock")}
            disabled={index === blocks.length - 1}
            onClick={() => choose(index + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
      {plan.totalUs > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-muted-foreground mr-1">{tr("zoom")}</span>
          {(["all", "block", "cycle"] as const).map((level) => (
            <button
              type="button"
              key={level}
              aria-pressed={scale === level}
              className="hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary rounded px-2 py-1 font-medium disabled:opacity-40"
              disabled={
                level === "cycle" ? active?.kind !== "pulse" : level === "block" && !block?.duration
              }
              onClick={() => setZoom(level)}
            >
              {tr(level)}
            </button>
          ))}
        </div>
      )}
      {scale === "cycle" && active ? (
        <Intervals key={plan.steps.indexOf(active)} step={active} />
      ) : (
        duration > 0 && (
          <div>
            <button
              type="button"
              aria-label={tr("timeline")}
              className="relative block h-5 w-full overflow-hidden rounded"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const at = (duration * (event.clientX - rect.left)) / rect.width;
                const target =
                  event.detail === 0
                    ? segments.find((s) => s.step === active)
                    : segments.find((s) => at < s.end);
                const step = (target ?? segments[0]).step;
                const i = scale === "all" ? plan.steps.indexOf(step) : -1;
                choose(i < 0 ? index : blocks.findIndex((b) => i < b.first + b.rows.length), step);
              }}
              style={{
                backgroundImage: `linear-gradient(to right, ${segments.map(({ step, start, end }) => `${tone[step.kind]} ${(start / duration) * 100}% ${(end / duration) * 100}%`).join(",")})`,
              }}
            >
              {segments.map(
                ({ step, start }) =>
                  step === active && (
                    <span
                      key={start}
                      className="ring-foreground/60 absolute inset-y-0 min-w-px ring-2 ring-inset"
                      style={{
                        left: (start / duration) * 100 + "%",
                        width: (step.durationUs / duration) * 100 + "%",
                      }}
                    />
                  ),
              )}
            </button>
            <div className="text-muted-foreground flex justify-between">
              <span>{tick(0)}</span>
              <span>{tick(duration)}</span>
            </div>
          </div>
        )
      )}
      <div ref={list} className="relative max-h-56 divide-y overflow-y-auto">
        {page.map((b, j) => {
          const i = firstBlock + j;
          const expanded = compact || (index === i && !(selected === i && selection?.collapsed));
          return (
            <div key={i}>
              {!compact && (
                <button
                  type="button"
                  aria-expanded={b.rows.length ? expanded : undefined}
                  data-current={i === index && !b.rows.length ? "true" : undefined}
                  className="hover:bg-muted aria-expanded:bg-muted flex w-full items-center gap-1 py-1.5 pr-1 text-left font-medium"
                  onClick={() =>
                    expanded && b.rows.length
                      ? select({
                          path: b.path,
                          repeat: b.repeat,
                          row: activeIndex,
                          collapsed: true,
                        })
                      : choose(i)
                  }
                >
                  {b.rows.length ? (
                    <ChevronDown
                      size={14}
                      className={expanded ? "shrink-0" : "shrink-0 -rotate-90"}
                    />
                  ) : (
                    <span className="w-3.5" />
                  )}
                  <span className="min-w-0 flex-1 break-words">{name(b)}</span>
                  <span>
                    {b.duration > 0
                      ? ms(b.duration) + (b.partial ? " + ?" : "")
                      : b.partial
                        ? "?"
                        : "—"}
                  </span>
                </button>
              )}
              {expanded && (
                <Pages
                  length={b.rows.length}
                  current={firstRow}
                  onPage={(n) => choose(i, b.rows[n])}
                />
              )}
              {expanded &&
                b.rows.slice(firstRow, firstRow + pageSize).map((step, j) => (
                  <button
                    type="button"
                    key={j}
                    aria-pressed={step === active}
                    className="hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary flex w-full flex-wrap justify-between gap-1 rounded py-1.5 pl-4 pr-1 text-left"
                    onClick={() => choose(i, step, false)}
                  >
                    <span className="break-words">
                      {compact && (step.label ? step.label + " · " : "")}
                      {compact && tr("repeat") + " " + (step.repeat + 1) + " · "}
                      {caption(step)}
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
          );
        })}
      </div>
      {!active && block && visit && (
        <button
          type="button"
          className="font-mono underline"
          onClick={() => visit(block.path + "/label")}
        >
          {block.path}
        </button>
      )}
      {block && active && (
        <div className="bg-muted space-y-1 rounded p-2">
          <div className="break-words font-medium">
            {name(block)} · {caption(active)}
          </div>
          {active.kind === "pulse" && (
            <>
              <div>
                {active.pulses} × {active.lights.length} × {active.intervalUs} µs ={" "}
                {ms(active.durationUs)}
              </div>
              <div>
                LED {active.lights.join(", ")} · {tr("detectors")} [{active.detectors.join(", ")}]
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
