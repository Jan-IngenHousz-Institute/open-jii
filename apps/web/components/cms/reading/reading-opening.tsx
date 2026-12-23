import { openingName, OpensIntoPage } from "@/components/public-site/page-transition";
import { QuietOpening } from "@/components/public-site/quiet-opening";
import type { CSSProperties, ReactNode } from "react";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { isVideoAsset } from "../contentful/ctf-video";
import { hasImage } from "../public-home/public-photo";
import { CoverPicture, isDrawing, isOpeningPhoto } from "./cover-picture";
import type { CoverImage } from "./cover-picture";
import styles from "./reading-opening.module.css";

/** Wider than this, a cover stands below the title instead of beside it. */
const WIDE = 2;

/** The size of a title beside a picture: the longer it is the smaller, to stay within four lines. */
export function besidePictureSize(title: string) {
  if (title.length > 68) return "text-[clamp(1.75rem,1.4rem+1vw,2.25rem)]";
  if (title.length > 44) return "text-[clamp(1.875rem,1.4rem+1.5vw,2.75rem)]";
  return "text-[clamp(2.25rem,1.4rem+2.6vw,3.75rem)]";
}

interface ReadingOpeningProps {
  entryId: string;
  title: string;
  summary: string | null | undefined;
  picture: ImageFieldsFragment | null | undefined;
  /** What the picture shows, below it. */
  caption?: ReactNode;
  /** A line below the summary, such as who wrote it and when. */
  children?: ReactNode;
}

/** Whether the opening shows it. A video is part of the text instead. */
export const isOpeningPicture = (
  picture: ImageFieldsFragment | null | undefined,
): picture is CoverImage => hasImage(picture) && !isVideoAsset(picture.contentType);

function Words({
  title,
  summary,
  isBeside = false,
  children,
}: Pick<ReadingOpeningProps, "title" | "summary" | "children"> & { isBeside?: boolean }) {
  return (
    <>
      <h1
        className={cn(
          "tracking-[-0.035em]",
          isBeside
            ? cn(besidePictureSize(title), "text-pretty leading-[1.04]")
            : cn(
                title.length > 68
                  ? "max-w-[17em] text-[clamp(2rem,1.2rem+3.2vw,3.75rem)]"
                  : "max-w-[13em] text-[clamp(2.35rem,1.2rem+4.6vw,5rem)]",
                "text-balance leading-[1.02]",
              ),
        )}
      >
        {title}
      </h1>
      {summary && (
        <p className="text-muted-foreground mt-6 max-w-[36em] text-pretty text-[clamp(1.2rem,1.05rem+0.7vw,1.55rem)] leading-[1.42]">
          {summary}
        </p>
      )}
      {children && <div className="mt-6 empty:hidden">{children}</div>}
    </>
  );
}

/**
 * The top of an article or a release. A large photo opens it at full width and fades into the page;
 * the title follows below the fade, so it never covers what the photo shows. Any other picture may
 * be a screenshot or a drawing: it keeps its proportions, beside the title or, if wide, below it.
 */
export function ReadingOpening({
  entryId,
  title,
  summary,
  picture,
  caption,
  children,
}: ReadingOpeningProps) {
  const words = { title, summary, children };
  const captionClass =
    "text-muted-foreground max-w-[44em] text-[0.95rem] leading-normal [&_p]:max-w-none";

  if (!isOpeningPicture(picture)) {
    return (
      <QuietOpening title={title}>
        {summary && <p>{summary}</p>}
        {children}
      </QuietOpening>
    );
  }

  if (isOpeningPhoto(picture)) {
    return (
      <div
        data-public-opening="photo"
        data-phone-opening="page"
        className="max-[639px]:pt-(--public-header)"
      >
        {/* As wide as the screen and never cut at the sides, where a group photo has people. */}
        <div
          className="relative isolate h-[min(var(--photo-height),76svh)] overflow-hidden"
          style={
            {
              "--photo-height": `${((picture.height / picture.width) * 100).toFixed(1)}vw`,
            } as CSSProperties
          }
        >
          <OpensIntoPage name={openingName.picture(entryId)}>
            <CoverPicture
              image={picture}
              alt={null}
              sizes="100vw"
              quality={90}
              isFirst
              className="object-[50%_35%]"
            />
          </OpensIntoPage>
          <div
            aria-hidden="true"
            className={cn("absolute inset-x-0 top-0 max-[639px]:hidden", styles.shade)}
          />
          <div aria-hidden="true" className="public-dissolve -bottom-px [--dissolve-from:62%]" />
        </div>
        <div className="public-wrap pb-[clamp(20px,3vw,40px)] pt-[clamp(8px,1.5vw,24px)]">
          <Words {...words} />
          {caption && <div className={cn(captionClass, "mt-6")}>{caption}</div>}
        </div>
      </div>
    );
  }

  const isBeside = picture.width / picture.height <= WIDE;
  const figure = (
    <figure
      className={cn("min-w-0", isBeside && "max-[999px]:order-first min-[1000px]:col-span-7")}
      style={isDrawing(picture) ? undefined : { maxWidth: picture.width }}
    >
      <div
        className={cn(
          "aspect-(--cover) relative",
          isDrawing(picture)
            ? // A phone gives a drawing more height, for words that can be read.
              "max-[639px]:aspect-[3/2]"
            : "after:border-foreground/10 overflow-hidden rounded-[14px] after:pointer-events-none after:absolute after:inset-0 after:rounded-[14px] after:border",
        )}
        style={{ "--cover": picture.width / picture.height } as CSSProperties}
      >
        <OpensIntoPage name={openingName.picture(entryId)}>
          <CoverPicture
            image={picture}
            alt={null}
            sizes={isBeside ? "(min-width: 1000px) 56vw, 100vw" : "100vw"}
            isFirst
          />
        </OpensIntoPage>
      </div>
      {caption && <figcaption className={cn(captionClass, "mt-3.5")}>{caption}</figcaption>}
    </figure>
  );

  return (
    <div data-public-opening="page">
      {isBeside ? (
        <div className="public-wrap grid gap-x-12 gap-y-7 pb-[clamp(20px,3vw,40px)] pt-[calc(var(--public-header)+1rem)] min-[1000px]:grid-cols-12 min-[1000px]:items-center min-[1000px]:pt-[calc(var(--public-header)+2.5rem)]">
          <div className="min-w-0 min-[1000px]:col-span-5">
            <Words {...words} isBeside />
          </div>
          {figure}
        </div>
      ) : (
        <div className="public-wrap grid gap-[clamp(20px,4vw,48px)] pb-[clamp(8px,2vw,24px)] pt-[calc(var(--public-header)+clamp(40px,7vw,96px))]">
          <div className="min-w-0">
            <Words {...words} />
          </div>
          {figure}
        </div>
      )}
    </div>
  );
}
