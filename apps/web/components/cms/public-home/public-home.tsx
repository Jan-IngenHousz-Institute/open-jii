"use client";

import type { PlotId } from "@/lib/public-plots/plot-data";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import type { ReactNode } from "react";

import { AssistantTeaser } from "./assistant-teaser";
import { FeaturedPlot } from "./featured-plot";
import { FieldHero } from "./field-hero/field-hero";
import { InstituteSection } from "./institute-section";
import { OpenExperiments } from "./open-experiments";
import { ProductShowcase } from "./product-showcase";
import { ProductWalk } from "./product-walk";
import { StartSection } from "./start-section";
import type { PublicHero, PublicHomeProduct, PublicHomeSections, PublicPartners } from "./types";
import { WorksWith } from "./works-with";

interface PublicHomeProps {
  hero: PublicHero | null;
  sections: PublicHomeSections | null;
  /** What shows the software. Without it the walk has only the pictures of `sections`. */
  product?: PublicHomeProduct | null;
  /** Whether there is a Product page for other sections to lead to. */
  hasProductPage?: boolean;
  partners: PublicPartners | null;
  /** The platform's figures, which may still be on their way when the page is sent. */
  numbers: ReactNode;
  locale: string;
  /** Whether there is an assistant page for its section to lead to. */
  hasAssistant?: boolean;
  availablePlots?: readonly PlotId[];
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
}

/** The home page from the opening to the partners. A section whose entry is empty is left out. */
export function PublicHome({
  hero: heroData,
  sections: sectionsData,
  product: productData = null,
  hasProductPage = false,
  partners,
  numbers,
  locale,
  hasAssistant = false,
  availablePlots,
  preview = false,
}: PublicHomeProps) {
  const hero = useContentfulLiveUpdates(heroData, { skip: !preview, locale });
  const sections = useContentfulLiveUpdates(sectionsData, { skip: !preview, locale });

  const product = useContentfulLiveUpdates(productData, { skip: !preview, locale });

  return (
    <>
      <FieldHero hero={hero} locale={locale} />
      <ProductShowcase
        product={product?.product ?? null}
        locale={locale}
        hasProductPage={hasProductPage}
      />
      <ProductWalk
        steps={product?.sectionsCollection ?? sections?.sectionsCollection}
        locale={locale}
        availablePlots={availablePlots}
      />
      {numbers}
      <FeaturedPlot
        plot={sections?.featuredPlot ?? null}
        locale={locale}
        availablePlots={availablePlots}
      />
      <WorksWith
        worksWith={product?.worksWith ?? null}
        locale={locale}
        hasProductPage={hasProductPage}
      />
      {hasAssistant && (
        <AssistantTeaser teaser={sections?.assistantTeaser ?? null} locale={locale} />
      )}
      <OpenExperiments
        collection={product?.featuredExperimentsCollection ?? null}
        locale={locale}
      />
      <StartSection
        start={product?.start ?? null}
        questions={product?.startQuestionsCollection ?? null}
        locale={locale}
      />
      <InstituteSection
        institute={sections?.institute ?? null}
        partners={partners}
        locale={locale}
      />
    </>
  );
}
