import { PublicSite } from "@/components/public-site/public-site";
import { PublicThemeToggle } from "@/components/public-site/public-theme-toggle";
import { OpeningStrip } from "@/components/public-site/quiet-opening";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import "./public-action.css";

export function ActionFrame({
  locale,
  logo,
  children,
}: {
  locale: string;
  logo: string;
  children: ReactNode;
}) {
  return (
    <PublicSite>
      <main className="public-action relative isolate min-h-svh">
        <OpeningStrip />
        <div className="action-header text-brand-chrome-foreground">
          <div className="public-wrap flex min-h-[var(--public-header)] items-center justify-between">
            <Link href={`/${locale}`}>
              <Image
                src="/openJII_logo_RGB_horizontal_yellow_transparentBG.png"
                alt={logo}
                width={128}
                height={38}
                loading="eager"
                className="h-auto w-[108px] sm:w-32"
              />
            </Link>
            <PublicThemeToggle className="hover:text-brand-accent size-11 hover:bg-transparent motion-reduce:[&_svg]:transition-none" />
          </div>
        </div>
        {children}
      </main>
    </PublicSite>
  );
}
