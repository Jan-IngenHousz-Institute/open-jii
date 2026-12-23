"use client";

import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";

import { Button } from "@repo/ui/components/button";
import { publicButtonClass } from "@repo/ui/components/public-site/gold-link";
import { cn } from "@repo/ui/lib/utils";

import { ButtonLink } from "./button-link";
import { FoldingRow } from "./folding-row";
import { hasText, PublicRichText } from "./public-rich-text";
import styles from "./start-section.module.css";
import { present } from "./types";
import type { PublicHomeProduct } from "./types";

interface StartSectionProps {
  start: PublicHomeProduct["start"];
  questions: PublicHomeProduct["startQuestionsCollection"];
  locale: string;
}

/** How to begin, step by step, and what people ask before they do. */
export function StartSection({ start, questions, locale }: StartSectionProps) {
  const title = fillPlaceholders(start?.title, locale);
  if (!start || !title) return null;
  const steps = present(start.partsCollection).filter((step) => step.title?.trim());
  const asked = present(questions).filter(
    ({ question, answer }) => question?.trim() && hasText(answer?.json),
  );
  const canSignUp = Boolean(start.link?.label?.trim() && start.link.url);

  return (
    <section className="py-[var(--public-band)]">
      <div className={cn("public-wrap", styles.layout)}>
        <div className={styles.title}>
          <h2>{title}</h2>
          {start.text && <PublicRichText document={start.text.json} locale={locale} />}
          {canSignUp && (
            <Button
              asChild
              className={cn(
                publicButtonClass,
                "bg-primary text-primary-foreground hover:bg-primary/90 border-primary mt-6 no-underline",
              )}
            >
              <ButtonLink button={start.link} locale={locale} />
            </Button>
          )}
        </div>
        {steps.length > 0 && (
          <ol className={styles.steps}>
            {steps.map((step, index) => (
              <li key={step.sys.id}>
                <span aria-hidden="true" className={styles.number}>
                  {index + 1}
                </span>
                <h3>{step.title}</h3>
                {step.text && <PublicRichText document={step.text.json} locale={locale} />}
              </li>
            ))}
          </ol>
        )}
        {asked.length > 0 && (
          <div className={styles.questions}>
            {asked.map(({ sys, question, answer }) => (
              <FoldingRow key={sys.id} title={question ?? ""}>
                {answer && <PublicRichText document={answer.json} locale={locale} />}
              </FoldingRow>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
