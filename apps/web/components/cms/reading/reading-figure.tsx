import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { CtfVideo, isVideoAsset } from "../contentful/ctf-video";
import { hasImage, photoUrl } from "../public-home/public-photo";

/** The tallest a picture gets, in rem. A narrow one is therefore not as wide as the text. */
const LARGEST_HEIGHT = 44;

interface ReadingFigureProps {
  media: ImageFieldsFragment;
  /** The same picture for the dark page. */
  dark?: ImageFieldsFragment | null;
  caption?: ReactNode;
  /** The first picture of a page, which is in view as it opens. */
  isFirst?: boolean;
  sizes?: string;
  className?: string;
  style?: CSSProperties;
}

/** A picture or a video of an article, never wider than its original. */
export function ReadingFigure({
  media,
  dark,
  caption,
  isFirst = false,
  sizes = "(min-width: 1000px) 68vw, 100vw",
  className,
  style,
}: ReadingFigureProps) {
  const isVideo = isVideoAsset(media.contentType);
  if (!isVideo && !hasImage(media)) return null;

  const picture = (image: ImageFieldsFragment, look?: string) =>
    hasImage(image) && (
      <Image
        src={photoUrl(image)}
        width={image.width}
        height={image.height}
        alt={image.description ?? image.title ?? ""}
        sizes={sizes}
        // Of a light and a dark version only the shown one is loaded, because it is lazy.
        loading={isFirst && !dark ? "eager" : "lazy"}
        fetchPriority={isFirst && !dark ? "high" : undefined}
        className={cn("bg-muted border-border h-auto w-full rounded-[14px] border", look)}
      />
    );

  return (
    <figure
      className={cn("min-w-0", className)}
      style={{
        maxWidth: hasImage(media)
          ? `min(${media.width}px, ${((media.width / media.height) * LARGEST_HEIGHT).toFixed(1)}rem)`
          : undefined,
        ...style,
      }}
    >
      {isVideo ? (
        <CtfVideo
          {...media}
          // Contentful does not know the size of a video. This keeps its place until the file says it,
          // and the time shows what the recording is about: the first frames are often still empty.
          url={media.url && `${media.url}#t=1`}
          className="border-border bg-muted aspect-[auto_16/10] h-auto w-full rounded-[14px] border"
        />
      ) : (
        <>
          {picture(media, dark ? "dark:hidden" : undefined)}
          {dark && picture(dark, "hidden dark:block")}
        </>
      )}
      {caption && (
        <figcaption className="text-muted-foreground mt-3.5 max-w-[44em] text-[0.95rem] leading-normal [&_p]:max-w-none">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
