import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import Image from "next/image";

import { ButtonLink, GoldButtonLink } from "../button-link";
import { hasImage, photoUrl } from "../public-photo";
import type { PublicHero } from "../types";
import { Daylight } from "./daylight";
import styles from "./field-hero.module.css";

export function FieldHero({ hero, locale }: { hero: PublicHero | null; locale: string }) {
  const headline = fillPlaceholders(hero?.headline, locale);
  if (!hero || !headline) return null;
  const intro = fillPlaceholders(hero.intro, locale);
  const photo = hero.openingPhoto;
  const dissolve = <div aria-hidden className={`public-dissolve -z-[1] ${styles.edge}`} />;
  const actions = (
    <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 empty:hidden">
      <GoldButtonLink button={hero.primaryButton} locale={locale} />
      <ButtonLink button={hero.setupLink} locale={locale} />
    </div>
  );
  return (
    <div className={styles.fade}>
      {hasImage(photo) ? (
        <section
          data-public-opening=""
          className={`public-teal relative isolate flex min-h-svh flex-col justify-end overflow-hidden pb-[var(--tail)] ${styles.hero}`}
        >
          <div className={`absolute inset-0 -z-20 ${styles.frame}`}>
            <Image
              src={photoUrl(photo)}
              alt={hero.openingPhotoAlt?.trim() ? hero.openingPhotoAlt : (photo.description ?? "")}
              fill
              priority
              sizes="(max-aspect-ratio: 1/1) 110svh, 125vw"
              className={`object-cover ${styles.photo}`}
            />
          </div>
          <div className={`absolute inset-0 -z-10 ${styles.shade}`} />
          {dissolve}
          <div className={`public-wrap pb-[clamp(5.5rem,11svh,7rem)] ${styles.text}`}>
            <h1 className={styles.headline}>{headline}</h1>
            {intro && <p className="mt-5 max-w-[44ch] text-[1.3125rem] leading-[1.4]">{intro}</p>}
            {actions}
          </div>
        </section>
      ) : (
        <Daylight
          dissolve={dissolve}
          intro={intro}
          note={fillPlaceholders(hero.openingText, locale)}
          autoplay={hero.openingPlaysByItself ?? true}
        >
          <h1>{headline}</h1>
          {actions}
        </Daylight>
      )}
    </div>
  );
}
