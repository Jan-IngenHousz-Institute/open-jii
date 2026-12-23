"use client";

import type { TopLevelBlock } from "@contentful/rich-text-types";
import type { ReactNode } from "react";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";

import { CopyText } from "./copy-text";
import { highlight } from "./highlight";
import type { Token } from "./highlight";
import type { CodeSample } from "./reading-parts";

const COLORS: Record<NonNullable<Token["kind"]>, string> = {
  name: "text-chart-2",
  key: "text-chart-1",
  text: "text-chart-4",
  comment: "text-muted-foreground",
};

interface CodeSamplesProps {
  samples: CodeSample[];
  renderBlocks: (blocks: TopLevelBlock[]) => ReactNode;
}

function Sample({
  sample,
  renderBlocks,
}: { sample: CodeSample } & Omit<CodeSamplesProps, "samples">) {
  const { t } = useTranslation("publicSite");

  return (
    <>
      {/* Long lines scroll inside the block, which the keyboard can reach. */}
      <pre
        role="region"
        aria-label={sample.name ?? t("reading.code")}
        tabIndex={0}
        className="overflow-x-auto px-[22px] pb-[22px] pt-3.5 font-mono text-[0.95rem] leading-[1.75] [overflow-wrap:normal] [tab-size:2] focus-visible:outline-offset-[-3px]"
      >
        <code>
          {highlight(sample.code).map(({ value, kind }, index) =>
            kind ? (
              <span key={index} className={COLORS[kind]}>
                {value}
              </span>
            ) : (
              value
            ),
          )}
        </code>
      </pre>
      {sample.hint && (
        <div className="text-muted-foreground [&_code]:bg-foreground/10 [&_code]:text-foreground [&_strong]:text-foreground px-[22px] pb-5 text-[0.96rem] leading-[1.55] [&_strong]:font-medium">
          {renderBlocks([sample.hint])}
        </div>
      )}
    </>
  );
}

/** One code block, or several that say the same for different apps, as tabs. It is dark in both modes. */
export function CodeSamples({ samples, renderBlocks }: CodeSamplesProps) {
  const { t } = useTranslation("publicSite");
  const [shown, setShown] = useState("0");
  const current = samples[Number(shown)] ?? samples[0];
  const frameClass =
    "dark bg-card text-foreground max-w-[52rem] overflow-hidden rounded-[14px] [color-scheme:dark]";
  const copy = (
    <CopyText
      // A new one for each tab, so that "Copied" does not stay for a text nobody copied.
      key={shown}
      value={current.code}
      label={t("reading.copy")}
      spokenLabel={
        current.name ? t("reading.copyNamed", { name: current.name }) : t("reading.copyCode")
      }
      className="text-muted-foreground hover:text-foreground min-h-10 shrink-0 whitespace-nowrap rounded-lg px-[11px]"
    />
  );

  if (samples.length === 1) {
    return (
      <div className={frameClass}>
        <div className="flex items-center gap-1 pl-[22px] pr-2.5 pt-2 text-[0.92rem]">
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{current.name}</span>
          {copy}
        </div>
        <Sample sample={current} renderBlocks={renderBlocks} />
      </div>
    );
  }

  return (
    <Tabs value={shown} onValueChange={setShown} className={frameClass}>
      <div className="flex items-center gap-1 px-2.5 pt-2 text-[0.92rem]">
        <TabsList
          aria-label={t("reading.choices")}
          className="h-auto min-w-0 flex-1 justify-start gap-0.5 overflow-x-auto bg-transparent p-[3px] [scrollbar-width:none]"
        >
          {samples.map(({ name }, index) => (
            <TabsTrigger
              key={index}
              value={String(index)}
              className="text-muted-foreground dark:data-[state=active]:bg-accent h-auto min-h-10 flex-none rounded-lg px-[11px] text-[1em] font-normal focus-visible:outline-offset-[-2px] focus-visible:ring-0 dark:data-[state=active]:border-transparent"
            >
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
        {copy}
      </div>
      {samples.map((sample, index) => (
        // All of them are in the page, for search engines and for readers without scripts.
        <TabsContent
          key={index}
          value={String(index)}
          forceMount
          tabIndex={-1}
          className="mt-0 data-[state=inactive]:hidden [@media(scripting:none)]:data-[state=inactive]:block"
        >
          <Sample sample={sample} renderBlocks={renderBlocks} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
