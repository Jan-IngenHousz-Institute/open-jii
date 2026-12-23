import Image from "next/image";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { photoUrl } from "../public-home/public-photo";

export type CoverImage = ImageFieldsFragment & { url: string; width: number; height: number };

/** Below this many pixels a photo is not sharp across a wide screen. */
const OPENING_WIDTH = 2400;
const PHOTO_TYPES = ["image/jpeg", "image/webp", "image/avif"];

export const isDrawing = ({ contentType }: ImageFieldsFragment) => contentType === "image/svg+xml";

/**
 * Whether a cover opens its page at full width. Screenshots and drawings are PNG or SVG, so the
 * file says which it is and an editor has nothing to set.
 */
export const isOpeningPhoto = ({ contentType, width }: CoverImage) =>
  PHOTO_TYPES.includes(contentType ?? "") && width >= OPENING_WIDTH;

interface CoverPictureProps {
  image: CoverImage;
  /** Null takes the editor's description. */
  alt: string | null;
  sizes: string;
  isFirst?: boolean;
  quality?: number;
  className?: string;
}

/** The cover of a post or a release, which fills its frame. */
export function CoverPicture({
  image,
  alt,
  sizes,
  isFirst = false,
  quality,
  className,
}: CoverPictureProps) {
  const shared = {
    width: image.width,
    height: image.height,
    alt: alt ?? image.description ?? "",
    sizes,
    loading: isFirst ? ("eager" as const) : ("lazy" as const),
    fetchPriority: isFirst ? ("high" as const) : undefined,
  };

  if (isDrawing(image)) {
    // It gets the shape of the frame to lay itself out in, and is never cut. A drawing with parts
    // named "light" and "dark" follows the page through the address; Safari only tells it what the
    // system is set to. The file is loaded once.
    return (
      <div className="h-full w-full">
        <Image
          {...shared}
          src={`${image.url}#light`}
          unoptimized
          className={cn("h-full w-full object-fill dark:hidden", className)}
        />
        <Image
          {...shared}
          src={`${image.url}#dark`}
          unoptimized
          className={cn("hidden h-full w-full object-fill dark:block", className)}
        />
      </div>
    );
  }

  return (
    <Image
      {...shared}
      src={photoUrl(image)}
      quality={quality}
      className={cn("h-full w-full object-cover", className)}
    />
  );
}
