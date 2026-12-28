import * as React from "react";

import { zAssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantAnswer,
  AssistantSource,
} from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { SourceDetail, SourceTitle } from "./source-detail";

type ListedSource = Exclude<AssistantSource, { kind: "memory" }>;

interface NumberedSource {
  /** What the marks in the text say. */
  mark: number;
  /** What the researcher sees. It counts only what the list shows, so it has no gap. */
  shown: number;
  source: ListedSource;
}

interface Sources {
  sources: NumberedSource[];
  isListed: boolean;
  /** The source the researcher pressed last. */
  chosen: number | null;
  choose: (shown: number) => void;
}

const SourcesContext = React.createContext<Sources | null>(null);

function numberedSources(answer: AssistantAnswer): NumberedSource[] {
  return answer
    .flatMap((part) => {
      if (part.type !== "source") return [];
      // A newer server can send a kind that this tab cannot draw.
      const source = zAssistantSource.safeParse(part.source).data;
      return source && source.kind !== "memory" ? [{ mark: part.number, source }] : [];
    })
    .map((numbered, index) => ({ ...numbered, shown: index + 1 }));
}

/** What a source leads to. The data of an experiment is a part of the experiment. */
function placeOf(source: ListedSource): string {
  if ("url" in source) return JSON.stringify([source.title, source.heading, source.url]);
  return source.kind === "data" ? source.path.replace(/\/data$/, "") : source.path;
}

/** Sources that lead to the same place are one entry of the list. */
function entriesOf(sources: NumberedSource[]) {
  const entries = new Map<string, NumberedSource[]>();
  for (const numbered of sources) {
    const place = placeOf(numbered.source);
    entries.set(place, [...(entries.get(place) ?? []), numbered]);
  }
  return [...entries.values()];
}

interface AnswerSourcesProps {
  answer: AssistantAnswer;
  /** Whether the answer is complete, so the list below it no longer moves. */
  isListed: boolean;
  children: React.ReactNode;
}

/** Gives the chips in `children` their sources, and lists the sources below. */
export function AnswerSources({ answer, isListed, children }: AnswerSourcesProps) {
  const { t } = useTranslation("assistant");
  const [chosen, setChosen] = React.useState<number | null>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const sources = numberedSources(answer);

  const choose = (shown: number) => {
    setChosen(shown);
    const entry = list.current?.querySelector<HTMLElement>(`[data-sources~="${shown}"]`);
    entry?.scrollIntoView({ block: "nearest" });
    entry?.focus({ preventScroll: true });
  };

  return (
    <SourcesContext value={{ sources, isListed, chosen, choose }}>
      {children}
      {isListed && sources.length > 0 && (
        <section className="flex flex-col gap-0.5 border-t pt-2.5 text-sm">
          <h4 className="text-muted-foreground text-xs font-medium">{t("sources.title")}</h4>
          <ul ref={list} className="-mx-1.5 flex flex-col gap-0.5">
            {entriesOf(sources).map((entry) => {
              const numbers = entry.map(({ shown }) => shown);
              // The rows are what a researcher checks, so their page comes before the experiment's.
              const { source: main } =
                entry.find(({ source }) => source.kind === "data") ?? entry[0];
              return (
                <li
                  key={numbers[0]}
                  data-sources={numbers.join(" ")}
                  tabIndex={-1}
                  className={cn(
                    "flex gap-1.5 rounded-md p-1.5 outline-none",
                    chosen !== null && numbers.includes(chosen) && "bg-muted",
                  )}
                >
                  <span className="text-muted-foreground min-w-5 shrink-0 text-right text-xs tabular-nums leading-5">
                    {numbers.join(", ")}
                  </span>
                  <div className="wrap-anywhere flex min-w-0 flex-col gap-0.5">
                    <SourceTitle source={main} />
                    {entry.map(({ shown, source }) => (
                      <SourceDetail
                        key={shown}
                        source={source}
                        number={entry.length > 1 ? shown : undefined}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </SourcesContext>
  );
}

/** Stands in the text where the source with that number is marked. */
export function SourceChip({ mark }: { mark: number }) {
  const { t } = useTranslation("assistant");
  const context = React.use(SourcesContext);
  const cited = context?.sources.find((source) => source.mark === mark);
  if (!context || !cited) return null;

  const { shown, source } = cited;
  return (
    <button
      type="button"
      // Left out of a copied answer, where a bare number would read as part of the sentence.
      className="bg-secondary text-secondary-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:ring-ring ml-1 inline-block h-[18px] min-w-[18px] select-none rounded-full px-1 align-[1px] text-[11px] font-medium tabular-nums leading-[18px] outline-none focus-visible:ring-2"
      aria-label={t("sources.name", { number: shown, title: source.title })}
      title={source.title}
      aria-pressed={context.chosen === shown}
      disabled={!context.isListed}
      onClick={() => context.choose(shown)}
    >
      {shown}
    </button>
  );
}
