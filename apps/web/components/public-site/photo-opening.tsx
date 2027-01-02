"use client";

import Image from "next/image";
import { useState } from "react";
import type { ReactNode } from "react";
import { hasImage, photoUrl } from "~/components/cms/public-home/public-photo";

import type { ImageFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

import styles from "./photo-opening.module.css";
import { QuietOpening } from "./quiet-opening";

/** The photo of an opening until it fails, for a page that lifts what follows over the photo. */
export function useOpeningPhoto(photo: ImageFieldsFragment | null | undefined) {
  // The address rather than a yes or no, so that an editor who picks another photo sees it.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return {
    photo: hasImage(photo) && photo.url !== failedUrl ? photo : null,
    onPhotoError: () => setFailedUrl(photo?.url ?? null),
  };
}

interface PhotoOpeningProps extends ReturnType<typeof useOpeningPhoto> {
  title: string;
  photoAlt: string | null | undefined;
  /** The height of the whole opening, and with `--foot` how much of it the photo fades over. */
  className: string;
  titleClassName?: string;
  photoClassName?: string;
  children?: ReactNode;
}

/**
 * The top of a public page, under a clear header: one photo, with the title low on its left. Its
 * lower edge dissolves into the page, so what follows can rise over it. Without a photo the title
 * stands on the page itself.
 */
export function PhotoOpening({
  title,
  photo,
  onPhotoError,
  photoAlt,
  className,
  titleClassName,
  photoClassName,
  children,
}: PhotoOpeningProps) {
  if (!photo) {
    return <QuietOpening title={title}>{children}</QuietOpening>;
  }

  return (
    <div
      data-public-opening="photo"
      className={cn(
        "text-brand-chrome-foreground relative isolate flex flex-col justify-end pt-[calc(var(--public-header,76px)+2rem)]",
        styles.opening,
        className,
      )}
    >
      <div className="absolute inset-0 -z-10 overflow-hidden">
        <Image
          src={photoUrl(photo)}
          alt={photoAlt ?? photo.description ?? ""}
          fill
          priority
          sizes="(max-aspect-ratio: 1/1) 110svh, 100vw"
          quality={90}
          className={cn("object-cover", photoClassName)}
          onError={onPhotoError}
        />
        <div className={cn("absolute inset-0", styles.sky)} />
        <div className={cn("absolute inset-0", styles.shade)} />
        <div aria-hidden="true" className={cn("public-dissolve", styles.dissolve)} />
      </div>
      <div className="public-wrap">
        <h1
          className={cn(
            "text-[clamp(2.375rem,1.1rem+4.1vw,4.75rem)] leading-[1.05] tracking-tight",
            titleClassName,
          )}
        >
          {title}
        </h1>
        <div className="mt-4 max-w-[44ch] text-[1.3125rem] leading-[1.4] empty:hidden">
          {children}
        </div>
      </div>
    </div>
  );
}
