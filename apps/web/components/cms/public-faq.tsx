"use client";

import { PhotoOpening, useOpeningPhoto } from "@/components/public-site/photo-opening";
import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import { Plus } from "lucide-react";

import type { PageFaqFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import styles from "./public-faq.module.css";
import { hasText } from "./public-home/public-rich-text";
import { present } from "./public-home/types";
import { firstSentence } from "./reading/first-sentence";
import { ReadingText } from "./reading/reading-text";

/** A phone shows two lines of a longer first sentence. One up to this length may not be cut, because
    its second half can be what the reader must know. */
const ALWAYS_WHOLE = 120;
const SUPPORT_ADDRESS = "openjii@jii.org";

interface PublicFaqProps {
  faq: PageFaqFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
}

/** The questions, each of which the browser itself opens, so they work without scripts. */
export function PublicFaq({ faq: faqData, locale, preview = false }: PublicFaqProps) {
  const { t } = useTranslation("publicSite");
  const faq = useContentfulLiveUpdates(faqData, { skip: !preview, locale });
  const inspectorProps = useContentfulInspectorMode({ entryId: faqData.sys.id, locale });
  const opening = useOpeningPhoto(faq.openingPhoto);
  const questions = present(faq.questionsCollection).flatMap(({ sys, question, answer }) =>
    question?.trim() && hasText(answer?.json) ? [{ sys, question, answer: answer.json }] : [],
  );

  return (
    <>
      <PhotoOpening
        title={faq.title ?? ""}
        {...opening}
        photoAlt={faq.openingPhotoAlt}
        className="min-h-[34rem] [--foot:9rem] min-[1000px]:min-h-[45rem] min-[1000px]:[--foot:15rem]"
        titleClassName="max-w-[8em]"
        photoClassName="object-[48%_50%]"
      >
        {faq.intro && <p>{faq.intro}</p>}
      </PhotoOpening>
      <div className="public-wrap relative grid gap-x-16 gap-y-16 pb-[var(--public-band)] min-[1000px]:grid-cols-[minmax(0,1fr)_19rem] min-[1000px]:pb-[calc(var(--public-band)*0.75)]">
        <div
          className={cn(
            "divide-border divide-y",
            opening.photo &&
              "bg-background -mx-3 -mt-24 rounded-t-2xl px-3 pt-3 min-[640px]:-mx-6 min-[640px]:px-6 min-[1000px]:-ml-10 min-[1000px]:-mt-40 min-[1000px]:mr-0 min-[1000px]:px-10 min-[1000px]:pt-5",
          )}
          {...inspectorProps({ fieldId: "questions" })}
        >
          {questions.map(({ sys, question, answer }) => (
            <details key={sys.id} className={cn("group", styles.question)}>
              <summary className="group/question flex cursor-pointer list-none items-start justify-between gap-6 py-6 min-[1000px]:py-8 [&::-webkit-details-marker]:hidden">
                <div className="min-w-0">
                  <h2
                    className="group-hover/question:text-primary text-[clamp(1.5rem,1.2rem+1.1vw,2.125rem)] leading-[1.1]"
                    {...inspectorProps({ entryId: sys.id, fieldId: "question" })}
                  >
                    {question}
                  </h2>
                  {/* The answer begins with the same sentence, so it is not read out here as well.
                      On a phone it also has the room under the plus sign. */}
                  <div aria-hidden className={cn("max-[639px]:-mr-14", styles.preview)}>
                    <p
                      className={cn(
                        "text-muted-foreground max-w-[62ch] overflow-hidden",
                        firstSentence(answer).length > ALWAYS_WHOLE && "max-[639px]:line-clamp-2",
                      )}
                    >
                      {firstSentence(answer)}
                    </p>
                  </div>
                </div>
                <Plus
                  aria-hidden
                  className="text-primary mt-0.5 size-8 shrink-0 transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none"
                />
              </summary>
              <div
                className="max-w-[46rem] pb-10"
                {...inspectorProps({ entryId: sys.id, fieldId: "answer" })}
              >
                <ReadingText document={answer} locale={locale} firstHeading={3} />
              </div>
            </details>
          ))}
        </div>
        <aside className="min-[1000px]:pt-10">
          <div className="grid gap-3 min-[1000px]:sticky min-[1000px]:top-10">
            <h2 className="text-[1.875rem] leading-[1.05]">{t("faq.question")}</h2>
            <p>{t("faq.write")}</p>
            <a href={`mailto:${SUPPORT_ADDRESS}`} className="text-[1.3125rem] font-semibold">
              {SUPPORT_ADDRESS}
            </a>
          </div>
        </aside>
      </div>
    </>
  );
}
