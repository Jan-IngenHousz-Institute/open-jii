"use client";

import { SceneOpening } from "@/components/public-site/scene-opening";
import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import type { Document, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS } from "@contentful/rich-text-types";

import { useSession } from "@repo/auth/client";
import type { PublicAssistantFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { GoldLink } from "@repo/ui/components/public-site/gold-link";

import { ButtonLink } from "../public-home/button-link";
import { hasText, PublicRichText } from "../public-home/public-rich-text";
import { present } from "../public-home/types";
import type { PublicFeature } from "../public-home/types";

const isQuote = (node: { nodeType: string }) => node.nodeType === String(BLOCKS.QUOTE);

/**
 * A text that quotes questions: what stands before them, and from the first one on everything in
 * the editors' order, each question by itself.
 */
function splitQuestions(document: Document) {
  const part = (content: Document["content"]): Document => ({ ...document, content });
  const first = document.content.findIndex(isQuote);
  const before = first === -1 ? document.content : document.content.slice(0, first);
  const rest: { isQuestion: boolean; text: Document }[] = [];
  for (const block of document.content.slice(before.length)) {
    const last = rest.at(-1);
    if (isQuote(block)) {
      // Contentful joins quotes that follow each other into one, with a paragraph for each.
      const questions = block.content.map((question) => part([question as TopLevelBlock]));
      rest.push(...questions.filter(hasText).map((text) => ({ isQuestion: true, text })));
    } else if (last && !last.isQuestion) {
      last.text.content.push(block);
    } else {
      rest.push({ isQuestion: false, text: part([block]) });
    }
  }
  return { before: part(before), rest: rest.filter(({ text }) => hasText(text)) };
}

const firstQuestion = (part: PublicFeature) =>
  part.text && splitQuestions(part.text.json).rest.find(({ isQuestion }) => isQuestion)?.text;

const asksQuestions = (part: PublicFeature) => Boolean(firstQuestion(part));

interface PartProps {
  part: PublicFeature;
  locale: string;
}

function Notice({ part, locale }: PartProps) {
  return (
    <section className="grid gap-4 text-[clamp(1.125rem,1rem+0.5vw,1.375rem)] leading-[1.5] [&_p]:max-w-[62ch]">
      <h2>{fillPlaceholders(part.title, locale)}</h2>
      {part.text && <PublicRichText document={part.text.json} locale={locale} />}
      <p className="empty:hidden">
        <ButtonLink button={part.link} locale={locale} />
      </p>
    </section>
  );
}

/** A part that quotes questions. Its first one may stand at the top of the page instead. */
function Questions({ part, locale, isFirstAbove }: PartProps & { isFirstAbove: boolean }) {
  if (!part.text) return null;
  const { before, rest } = splitQuestions(part.text.json);
  const above = isFirstAbove ? rest.findIndex(({ isQuestion }) => isQuestion) : -1;
  const listed = rest.filter((_item, index) => index !== above);
  if (listed.length === 0 && !hasText(before) && !part.link) return null;

  return (
    <section className="public-wrap grid gap-x-[clamp(32px,6vw,96px)] gap-y-10 min-[1000px]:grid-cols-[4fr_7fr]">
      <div className="grid content-start gap-4">
        <h2>{fillPlaceholders(part.title, locale)}</h2>
        {hasText(before) && <PublicRichText document={before} locale={locale} />}
        <p className="empty:hidden">
          <ButtonLink button={part.link} locale={locale} />
        </p>
      </div>
      <ul className="grid content-start gap-y-[clamp(32px,4vw,56px)] empty:hidden">
        {listed.map(({ isQuestion, text }, index) => (
          <li
            key={index}
            className={
              isQuestion
                ? "text-primary text-pretty text-[clamp(1.375rem,1.1rem+1.1vw,2rem)] leading-[1.25] min-[1000px]:even:ml-[12%]"
                : "grid max-w-[62ch] gap-4"
            }
          >
            <PublicRichText document={text} locale={locale} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Explanation({ part, locale }: PartProps) {
  return (
    <section className="grid content-start gap-4 min-[820px]:odd:col-start-1 min-[820px]:even:col-start-2 min-[820px]:even:row-span-2 min-[820px]:even:mt-24">
      <h2 className="text-[1.75rem]">{fillPlaceholders(part.title, locale)}</h2>
      {part.text && <PublicRichText document={part.text.json} locale={locale} />}
      <p className="empty:hidden">
        <ButtonLink button={part.link} locale={locale} />
      </p>
    </section>
  );
}

interface PublicAssistantProps {
  page: NonNullable<PublicAssistantFieldsFragment["assistantPage"]>;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
}

/**
 * The assistant page between its header and footer. Its first part is the notice about private data.
 * A part that quotes questions becomes the list of them, with the first one on the opening's card,
 * and every other part an explanation.
 */
export function PublicAssistant({ page: pageData, locale, preview = false }: PublicAssistantProps) {
  const { t } = useTranslation("publicNavigation");
  const { data: session } = useSession();
  const page = useContentfulLiveUpdates(pageData, { skip: !preview, locale });

  const parts = present(page.partsCollection).filter(({ title }) =>
    fillPlaceholders(title, locale),
  );
  const notice = parts.slice(0, 1).find((part) => !asksQuestions(part));
  const others = parts.filter((part) => part !== notice);
  const explanations = others.filter((part) => !asksQuestions(part));

  const questions = others.find(asksQuestions);
  const example = questions && firstQuestion(questions);

  return (
    <>
      <SceneOpening
        title={fillPlaceholders(page.title, locale)}
        intro={
          hasText(page.text?.json) && <PublicRichText document={page.text.json} locale={locale} />
        }
        photo={page.image}
        photoAlt={page.imageAlt}
        titleOn="page"
      >
        <div className="bg-card text-card-foreground grid gap-6 rounded-2xl p-[clamp(1.5rem,2.2vw,2.25rem)] shadow-[0_10px_60px_color-mix(in_srgb,var(--brand-chrome)_30%,transparent)]">
          {example && (
            <div className="text-primary text-pretty text-[clamp(1.375rem,1.1rem+0.9vw,1.75rem)] leading-[1.25]">
              <PublicRichText document={example} locale={locale} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3.5 empty:hidden">
            {!session?.user && (
              <GoldLink href={`/${locale}/login`} className="focus-visible:outline-ring">
                {t("header.signUp")}
              </GoldLink>
            )}
            <ButtonLink button={page.link} locale={locale} />
          </div>
        </div>
      </SceneOpening>
      <div className="grid gap-[var(--public-band)] pb-[calc(var(--public-band)*1.25)] pt-[clamp(40px,5vw,72px)]">
        {notice && (
          <div className="public-wrap">
            <Notice part={notice} locale={locale} />
          </div>
        )}
        {others.filter(asksQuestions).map((part) => (
          <Questions
            key={part.sys.id}
            part={part}
            locale={locale}
            isFirstAbove={part === questions}
          />
        ))}
        {explanations.length > 0 && (
          <div className="public-wrap grid gap-x-[clamp(32px,5vw,72px)] gap-y-12 min-[820px]:grid-cols-2">
            {explanations.map((part) => (
              <Explanation key={part.sys.id} part={part} locale={locale} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
