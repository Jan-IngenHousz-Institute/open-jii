"use client";

import { publicNavigationHref } from "@/components/navigation/public-navigation-links";
import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import Image from "next/image";

import { cn } from "@repo/ui/lib/utils";

import { ButtonLink } from "./button-link";
import styles from "./institute-section.module.css";
import { hasImage, PublicPhoto } from "./public-photo";
import { PublicRichText } from "./public-rich-text";
import { present } from "./types";
import type { PublicFeature, PublicPartners } from "./types";

/** Every logo covers about this many square pixels, so a wide one does not outweigh a tall one. */
const LOGO_AREA = 12_000;

function PartnerLogos({ partners, locale }: { partners: PublicPartners | null; locale: string }) {
  const shown = present(partners?.partnersCollection).filter(({ logo }) => hasImage(logo));
  if (shown.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-6 min-[600px]:gap-x-[52px] min-[900px]:justify-end">
      {shown.map(({ sys, url, subtitle, logo }) => {
        if (!hasImage(logo)) return null;
        const name = [logo.title, logo.description, subtitle].find((text) => text?.trim()) ?? "";
        const href = url ? publicNavigationHref(url, locale) : null;
        const height = Math.round(Math.sqrt((LOGO_AREA * logo.height) / logo.width));
        const image = (
          <Image
            src={logo.url}
            width={Math.round((height * logo.width) / logo.height)}
            height={height}
            alt={name}
            // Drawn in white on a dark page, because the files are made for a white one.
            className="h-auto max-w-[36vw] min-[600px]:max-w-full dark:brightness-0 dark:invert"
          />
        );
        // A link that nothing names says nothing to a screen reader.
        return href && name ? (
          <a key={sys.id} href={href} className="block p-1.5">
            {image}
          </a>
        ) : (
          <div key={sys.id} className="p-1.5">
            {image}
          </div>
        );
      })}
    </div>
  );
}

interface InstituteSectionProps {
  institute: PublicFeature | null;
  partners: PublicPartners | null;
  locale: string;
}

/**
 * Who runs openJII and with whom, below a field photo that comes out of the page and fades back into
 * it.
 */
export function InstituteSection({ institute, partners, locale }: InstituteSectionProps) {
  const title = fillPlaceholders(institute?.title, locale);
  if (!institute || !title) return null;
  const hasPhoto = hasImage(institute.image);

  return (
    // Links across the site and the docs lead to #about-jii.
    <section
      id="about-jii"
      className={hasPhoto ? styles.section : "scroll-mt-5 py-[var(--public-band)]"}
    >
      {hasPhoto && (
        <figure className={styles.photo}>
          <PublicPhoto
            image={institute.image}
            alt={institute.imageAlt}
            focus={institute.imageFocus}
            sizes="(min-width: 700px) 100vw, 160vw"
          />
          <div aria-hidden="true" className={cn("public-dissolve", styles.upperEdge)} />
          <div aria-hidden="true" className={cn("public-dissolve", styles.lowerEdge)} />
        </figure>
      )}
      <div className="public-wrap grid gap-x-[clamp(32px,6vw,96px)] gap-y-10 min-[900px]:grid-cols-[5fr_7fr] min-[900px]:items-end">
        <div className="grid content-start gap-4">
          <h2>{title}</h2>
          {institute.text && <PublicRichText document={institute.text.json} locale={locale} />}
          <p className="empty:hidden">
            <ButtonLink button={institute.link} locale={locale} />
          </p>
        </div>
        <PartnerLogos partners={partners} locale={locale} />
      </div>
    </section>
  );
}
