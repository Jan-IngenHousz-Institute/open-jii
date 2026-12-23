"use client";

import Image from "next/image";
import { useState } from "react";
import type { ReactNode } from "react";
import { hasImage, photoUrl } from "~/components/cms/public-home/public-photo";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import { QuietOpening } from "./quiet-opening";
import styles from "./scene-opening.module.css";

interface SceneOpeningProps {
  title: string;
  intro?: ReactNode;
  photo: ImageFieldsFragment | null | undefined;
  photoAlt: string | null | undefined;
  /**
   * Where the title stands: on a photo with a blue `sky`, which then goes on behind it, on a
   * `dark-photo`, or on the `page` above a photo that has no room for it. The last two have dark
   * edges, which cannot fade into a light page: there they are framed pictures below the title.
   */
  titleOn: "sky" | "dark-photo" | "page";
  titleClassName?: string;
  /** For the photo's size, see the variables in the styles. */
  sceneClassName?: string;
  photoClassName?: string;
  /** Real content of the page, which stands on the photo's lower right and reaches past its edge. */
  children?: ReactNode;
}

/**
 * The top of a public page, under a clear header: the title on or above a photo, and a card on the
 * photo's lower right. The photo's lower edge dissolves into the page. On a light page only
 * a photo with a sky does that; the others are framed. Without a photo the title and the
 * card stand on the page itself.
 */
export function SceneOpening({
  title,
  intro,
  photo,
  photoAlt,
  titleOn,
  titleClassName,
  sceneClassName,
  photoClassName,
  children,
}: SceneOpeningProps) {
  // The address rather than a yes or no, so that an editor who picks another photo sees it.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const card = children && <div className={styles.card}>{children}</div>;

  if (!hasImage(photo) || photo.url === failedUrl) {
    return (
      <>
        <QuietOpening title={title}>{intro}</QuietOpening>
        {card && <div className="public-wrap">{card}</div>}
      </>
    );
  }

  const scene = (
    <div className={cn("relative", styles.scene, sceneClassName)}>
      <div className={cn("absolute inset-x-0 -z-10", styles.photoBox)}>
        <Image
          src={photoUrl(photo)}
          alt={photoAlt ?? photo.description ?? ""}
          fill
          priority
          sizes="(max-aspect-ratio: 1/1) 110svh, 100vw"
          quality={90}
          className={cn("object-cover", styles.photo, photoClassName)}
          onError={() => setFailedUrl(photo.url)}
        />
        <div aria-hidden="true" className={cn("public-dissolve", styles.lowerEdge)} />
      </div>
      <div className="public-wrap flex w-full items-end justify-end">{card}</div>
    </div>
  );

  if (titleOn === "page") {
    return (
      <>
        <QuietOpening title={title}>{intro}</QuietOpening>
        <div className={cn("relative isolate", styles.framed)}>{scene}</div>
      </>
    );
  }

  const isDark = titleOn === "dark-photo";
  return (
    <div
      data-public-opening={isDark ? "page" : "photo"}
      className={cn("relative isolate", isDark && [styles.darkPhoto, styles.framed])}
    >
      <div className="relative">
        {isDark ? (
          <div aria-hidden="true" className={styles.shade} />
        ) : (
          <div className={cn("absolute inset-x-0 top-0 -z-20", styles.sky)} />
        )}
        <div
          className={cn(
            "public-wrap pt-[clamp(5.5rem,11svh,7rem)] text-center",
            !isDark && "text-brand-chrome-foreground [&_a]:text-inherit",
          )}
        >
          <h1
            className={cn(
              "text-[clamp(2.375rem,4.5vw,4.5rem)] leading-[1.05] tracking-tight",
              titleClassName,
            )}
          >
            {title}
          </h1>
          <div className="mx-auto mt-2 max-w-[62ch] text-xl leading-tight empty:hidden min-[768px]:text-2xl min-[768px]:leading-tight">
            {intro}
          </div>
        </div>
      </div>
      {scene}
    </div>
  );
}
