"use client";

import type { TopLevelBlock } from "@contentful/rich-text-types";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";

import { CopyText } from "./copy-text";
import type { AssistantQuestion, ReadingLink } from "./reading-parts";

interface QuestionToAssistantProps {
  question: AssistantQuestion;
  /** Without an address, a link is only its words. */
  links: (ReadingLink & { href: string | null })[];
  renderBlocks: (blocks: TopLevelBlock[]) => ReactNode;
}

/** A question the reader can ask too, with what the assistant looked up and what it answered. */
export function QuestionToAssistant({ question, links, renderBlocks }: QuestionToAssistantProps) {
  const { t } = useTranslation("publicSite");

  return (
    <div
      role="group"
      aria-label={t("reading.question")}
      className="my-3.5 grid max-w-[52rem] gap-[22px] [--question:clamp(1.35rem,1.15rem+0.85vw,1.8rem)] [&>*]:min-w-0 min-[640px]:[&>:not(:first-child)]:ml-[calc(var(--question)*1.15)]"
    >
      <div className="relative grid gap-3 pl-[calc(var(--question)*1.15)] text-[length:var(--question)] font-semibold leading-[1.32] tracking-[-0.018em] [&_p]:max-w-none">
        <ChevronRight
          aria-hidden="true"
          strokeWidth={3}
          className="text-primary absolute left-[-0.22em] top-[0.16em] size-[1em]"
        />
        {renderBlocks(question.question as TopLevelBlock[])}
      </div>
      {question.calls.length > 0 && (
        <ul
          aria-label={t("reading.calls")}
          className="text-muted-foreground grid gap-[7px] font-mono text-[0.92rem] leading-normal"
        >
          {question.calls.map(({ name, result }, index) => (
            <li key={index} className="flex flex-wrap gap-x-3.5 gap-y-0.5">
              <span className="text-primary font-medium">{name}</span>
              {result && <span>{result}</span>}
            </li>
          ))}
        </ul>
      )}
      {question.answer.length > 0 && (
        <div className="grid gap-3.5 [&>*]:min-w-0">{renderBlocks(question.answer)}</div>
      )}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2.5 text-base">
          <CopyText
            value={question.copied}
            label={t("reading.copyQuestion")}
            className="border-input hover:border-primary min-h-11 rounded-full border px-4"
          />
          {links.map(({ href, title, description }, index) => (
            <span key={index}>
              {href ? <Link href={href}>{title}</Link> : title}
              {description && <span className="text-muted-foreground block">{description}</span>}
            </span>
          ))}
        </div>
        {question.context && (
          <p className="text-muted-foreground text-[0.95rem] leading-normal">
            <span className="[@media(scripting:none)]:hidden">{t("reading.copiedToo")} </span>
            {question.context}
          </p>
        )}
      </div>
    </div>
  );
}
