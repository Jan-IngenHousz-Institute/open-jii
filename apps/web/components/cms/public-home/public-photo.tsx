import Image from "next/image";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

/** The widest copy Contentful makes, and the widest original the image server fetches. */
const LARGEST_WIDTH = 4000;

const FOCUS: Record<string, string> = {
  center: "object-center",
  top: "object-[50%_25%]",
  bottom: "object-[50%_75%]",
  left: "object-[25%_50%]",
  right: "object-[75%_50%]",
};

export function hasImage(
  image: ImageFieldsFragment | null | undefined,
): image is ImageFieldsFragment & { url: string; width: number; height: number } {
  return Boolean(image?.url && image.width && image.height);
}

/** Contentful holds originals far larger than any screen, so a large one is always asked for resized. */
export function photoUrl({ url, width }: { url: string; width: number }) {
  const resized = new URL(url);
  if (width > LARGEST_WIDTH) resized.searchParams.set("w", String(LARGEST_WIDTH));
  return resized.href;
}

interface PublicPhotoProps {
  image: ImageFieldsFragment | null;
  alt: string | null;
  focus: string | null;
  sizes: string;
  /** The first picture of a page, which is in view as it opens. */
  isFirst?: boolean;
}

/** A photo that fills its frame. */
export function PublicPhoto({ image, alt, focus, sizes, isFirst = false }: PublicPhotoProps) {
  if (!hasImage(image)) return null;

  return (
    <Image
      src={photoUrl(image)}
      width={image.width}
      height={image.height}
      alt={alt ?? image.description ?? ""}
      sizes={sizes}
      loading={isFirst ? "eager" : "lazy"}
      fetchPriority={isFirst ? "high" : undefined}
      className={cn("h-full w-full object-cover", FOCUS[focus ?? "center"])}
    />
  );
}
