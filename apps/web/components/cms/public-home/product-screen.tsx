import Image from "next/image";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import styles from "./product-screen.module.css";
import { hasImage, photoUrl } from "./public-photo";
import type { ProductFeature } from "./types";

type Screen = Pick<
  ProductFeature,
  "image" | "imageDark" | "imageNarrow" | "imageNarrowDark" | "imageAlt"
>;

interface ProductScreenProps {
  screen: Screen | null | undefined;
  /** `window` for the web platform, `panel` for a part of one of its pages, `phone` for the app. */
  frame: "window" | "panel" | "phone";
  /** How wide it is drawn, as in an image's `sizes`. */
  sizes: string;
  className?: string;
  /** For a screen beside a text: a window 1000 to 1149 px wide shows the crop too. */
  isBesideText?: boolean;
}

/** Whether there is a picture, so that a layout can leave out the place for it. */
export const hasScreen = (screen: Screen | null | undefined) => hasImage(screen?.image);

// The classes that keep a picture out of one place: a room for it, wide or narrow, in one theme. Each
// place gets one picture, so every picture is kept out of all the places that show another.
const NOT_IN = {
  wideLight: "min-[700px]:not-dark:hidden",
  wideDark: "min-[700px]:dark:hidden",
  narrowLight: "max-[700px]:not-dark:hidden",
  narrowDark: "max-[700px]:dark:hidden",
};
type Place = keyof typeof NOT_IN;

// Beside a text there is as little room in a window 1000 to 1149 px wide as on a phone.
const NOT_IN_BESIDE_TEXT: Record<Place, string> = {
  wideLight: "min-[700px]:max-[1000px]:not-dark:hidden min-[1150px]:not-dark:hidden",
  wideDark: "min-[700px]:max-[1000px]:dark:hidden min-[1150px]:dark:hidden",
  narrowLight: "max-[700px]:not-dark:hidden min-[1000px]:max-[1150px]:not-dark:hidden",
  narrowDark: "max-[700px]:dark:hidden min-[1000px]:max-[1150px]:dark:hidden",
};

const given = (image: ImageFieldsFragment | null | undefined) => (hasImage(image) ? image : null);

/** A crop is small enough to be read as it is. */
const isWholeWindow = ({ width, height }: { width: number; height: number }) =>
  width / height > 1.5;

/**
 * A screen of the web platform or the phone app in its frame. The picture follows the theme and,
 * below 700 px, the width: a whole window cannot be read on a phone, so an editor can give a crop
 * for it. A picture that is missing leaves its place to the nearest one there is. Pictures that are
 * not shown are not loaded.
 */
export function ProductScreen({
  screen,
  frame,
  sizes,
  className,
  isBesideText = false,
}: ProductScreenProps) {
  const image = given(screen?.image);
  if (!screen || !image) return null;

  const dark = given(screen.imageDark) ?? image;
  const crop = given(screen.imageNarrow);
  const shown = {
    wideLight: image,
    wideDark: dark,
    narrowLight: crop ?? image,
    narrowDark: given(screen.imageNarrowDark) ?? crop ?? dark,
  };
  const places = Object.keys(shown) as Place[];
  const notIn = isBesideText ? NOT_IN_BESIDE_TEXT : NOT_IN;

  return (
    <div
      className={cn(
        styles[frame],
        shown.narrowLight === image && isWholeWindow(image) && styles.enlargedLight,
        shown.narrowDark === dark && isWholeWindow(dark) && styles.enlargedDark,
        className,
      )}
    >
      {[...new Set(Object.values(shown))].map((picture) => (
        <Image
          key={places.find((place) => shown[place] === picture)}
          src={photoUrl(picture)}
          width={picture.width}
          height={picture.height}
          alt={screen.imageAlt?.trim() ? screen.imageAlt : (picture.description ?? "")}
          sizes={sizes}
          loading="lazy"
          className={cn(
            styles.picture,
            places.filter((place) => shown[place] !== picture).map((place) => notIn[place]),
          )}
        />
      ))}
    </div>
  );
}
