import Image from "next/image";
import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

/**
 * A low strip of the sky over the home page's field, which runs out into the page. Its parent is
 * `relative isolate`.
 */
export function OpeningStrip() {
  return (
    <div
      aria-hidden="true"
      className="bg-public-teal absolute inset-x-0 top-0 isolate -z-10 h-[14rem] overflow-hidden min-[1000px]:h-[18rem]"
    >
      {/* As it is: the browser draws its grain, which the image server would remove. Without the
          grain the sky shows stripes. */}
      <Image
        src="/public-site/sky.avif"
        alt=""
        fill
        unoptimized
        priority
        // In dark the strip keeps the clouds and the grain, and takes the green under it.
        className="object-cover object-left dark:opacity-80 dark:mix-blend-luminosity"
      />
      <div className="public-dissolve -bottom-px [--dissolve-from:calc(var(--public-header)*0.8)]" />
    </div>
  );
}

interface QuietOpeningProps {
  title: string;
  className?: string;
  children?: ReactNode;
}

/** The top of a page that is there to be read: its title on the page itself, under a clear header. */
export function QuietOpening({ title, className, children }: QuietOpeningProps) {
  return (
    <div data-public-opening="page">
      <div
        className={cn(
          "public-wrap pb-[clamp(20px,3vw,40px)] pt-[calc(var(--public-header)+clamp(40px,7vw,96px))]",
          className,
        )}
      >
        <h1 className="max-w-[16em] text-[clamp(2.25rem,1.5rem+3.5vw,4.25rem)] leading-[1.05] tracking-tight">
          {title}
        </h1>
        <div className="mt-5 grid gap-3.5 text-xl leading-[1.45] empty:hidden">{children}</div>
      </div>
    </div>
  );
}
