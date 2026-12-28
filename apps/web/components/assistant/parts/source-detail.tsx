import { formatFilterDisplay } from "@/components/data-filters/chips/chip-value";
import {
  filterOperatorLabel,
  operatorsForColumn,
} from "@/components/data-filters/filter-operators";
import { relativeTimePresetLabelKey } from "@/components/data-filters/value-inputs/date-range-presets";
import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { useLocale } from "@/hooks/useLocale";
import { formatYmdHm } from "@/util/date";
import { ExternalLink } from "lucide-react";
import * as React from "react";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isRelativeTimeWindow } from "@repo/api/transforms/relative-time-filter";
import { useTranslation } from "@repo/i18n";

import { platformPath } from "../assistant-markdown";
import { useDataWords } from "./data-words";

type SourceOf<Kind extends AssistantSource["kind"]> = Extract<AssistantSource, { kind: Kind }>;
type ListedSource = Exclude<AssistantSource, { kind: "memory" }>;

export function SourceTitle({ source }: { source: ListedSource }) {
  return (
    <span className="font-medium">
      {"path" in source ? <PathLink path={source.path}>{source.title}</PathLink> : source.title}
    </span>
  );
}

function PathLink({ path, children }: { path: string; children: React.ReactNode }) {
  const href = platformPath(path, useLocale());
  if (!href) return children;
  return (
    <DepartureLink href={href} prefetch={false} className="hover:underline">
      {children}
    </DepartureLink>
  );
}

interface SourceDetailProps<Kind extends ListedSource["kind"] = ListedSource["kind"]> {
  source: SourceOf<Kind>;
  /** Given when the entry holds more than one source. */
  number?: number;
}

/** What tells a source apart from others with the same title. */
export function SourceDetail({ source, number }: SourceDetailProps) {
  const { t } = useTranslation("assistant");
  switch (source.kind) {
    case "item": {
      const kind = t(`kinds.${source.itemType}`, "");
      if (!number) return <Line>{kind}</Line>;
      // The title of an entry with more sources can lead to another page than this one's.
      return (
        <Line>
          {number}: <PathLink path={source.path}>{kind || source.title}</PathLink>
        </Line>
      );
    }
    case "data":
      return <DataDetail source={source} number={number} />;
    case "docs":
    case "paper":
      return <PassageDetail source={source} number={number} />;
  }
}

const Line = ({ children }: { children: React.ReactNode }) => (
  <span className="text-muted-foreground block text-xs leading-[1.0625rem]">{children}</span>
);

function DataDetail({ source, number }: SourceDetailProps<"data">) {
  const { t } = useTranslation("assistant");
  const { table, filters, flagged, join, column, filterEvaluatedAt, rows, totalRows } = source;
  const { nameOf, calculated, isGrouped } = useDataWords(source);
  const facts = [
    table,
    ...filters.map((filter) => (
      <FilterText
        key={JSON.stringify(filter)}
        filter={{ ...filter, column: nameOf(filter.column) }}
      />
    )),
    flagged && t(`sources.flagged.${flagged}`, ""),
    column && t("sources.column", { column: nameOf(column) }),
    calculated,
    column && t("sources.values", { count: rows }),
    isGrouped && t("sources.groups", { count: rows }),
    totalRows !== null && t("sources.rows", { count: totalRows }),
  ].filter(Boolean);
  return (
    <>
      <Line>
        {number && `${number}: `}
        {facts.map((fact, index) => (
          <React.Fragment key={index}>
            {index > 0 && " · "}
            {fact}
          </React.Fragment>
        ))}
      </Line>
      {join && (
        <Line>
          {t("sources.join", {
            table: join.tableName,
            column: join.matchColumn,
            count: join.toleranceMinutes,
          })}
        </Line>
      )}
      {filterEvaluatedAt && (
        <Line>{t("sources.evaluatedAt", { time: formatYmdHm(new Date(filterEvaluatedAt)) })}</Line>
      )}
    </>
  );
}

function FilterText({ filter }: { filter: ExperimentDataFilter }) {
  const { t } = useTranslation("common");
  const { column, operator, value } = filter;
  if (isRelativeTimeWindow(value)) return `${column}: ${t(relativeTimePresetLabelKey(value))}`;

  const symbol = operatorsForColumn(undefined).find((choice) => choice.value === operator)?.label;
  // A researcher checks a claim by the values, so a long list is not summed up as a count.
  const text = formatFilterDisplay(filter, () => (Array.isArray(value) ? value.join(", ") : ""));
  return `${column} ${filterOperatorLabel(operator, t, symbol)} ${text}`;
}

function PassageDetail({ source, number }: SourceDetailProps<"docs" | "paper">) {
  const { t } = useTranslation("assistant");
  const about =
    source.kind === "paper"
      ? [source.authors.join(", "), source.year, source.licence, source.heading]
      : [t("sources.docs"), source.heading];
  return (
    <details className="group">
      <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring cursor-pointer rounded-sm text-xs leading-[1.0625rem] outline-none focus-visible:ring-2">
        {number && `${number}: `}
        {about.filter(Boolean).join(" · ")}
      </summary>
      <blockquote className="mt-1.5 whitespace-pre-wrap border-l-2 pl-3 text-xs leading-5">
        {source.passage}
      </blockquote>
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2"
      >
        {t(source.kind === "paper" ? "sources.openPaper" : "sources.openDocs")}
        <ExternalLink className="size-3" aria-hidden />
        <span className="sr-only">{t("sources.newTab")}</span>
      </a>
    </details>
  );
}
