import { SceneOpening } from "@/components/public-site/scene-opening";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { DayPreview } from "./day-preview";

interface PlotsOpeningProps {
  title: string;
  intro: string;
  photo: ImageFieldsFragment | null;
  photoAlt: string | null;
  /** Whether the eight-day plot is on the page, for the card to lead to. */
  hasWeekPlot: boolean;
  locale: string;
}

/** The top of the Plots page: the field, and one day of what was measured in one. */
export function PlotsOpening({
  title,
  intro,
  photo,
  photoAlt,
  hasWeekPlot,
  locale,
}: PlotsOpeningProps) {
  return (
    <SceneOpening
      title={title}
      intro={intro}
      photo={photo}
      photoAlt={photoAlt}
      titleOn="sky"
      photoClassName="object-[26%_top]"
    >
      {hasWeekPlot && (
        <DayPreview
          locale={locale}
          className="relative h-[20rem] rounded-2xl p-[clamp(1rem,1.65vw,2rem)] shadow-[0_10px_60px_color-mix(in_srgb,var(--brand-chrome)_30%,transparent)] min-[930px]:h-[23rem]"
        />
      )}
    </SceneOpening>
  );
}
