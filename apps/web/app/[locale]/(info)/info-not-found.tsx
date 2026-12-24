"use client";

import { QuietOpening } from "@/components/public-site/quiet-opening";
import Link from "next/link";
import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";

import { usePublicInfo } from "./public-info";

export function InfoNotFound({
  section,
  children,
}: {
  section: "blog" | "releases";
  children: ReactNode;
}) {
  const launched = usePublicInfo();
  const { t } = useTranslation("common");
  const { t: nav } = useTranslation("navigation");
  if (!launched) return children;

  const release = section === "releases";
  const title = release ? nav("releases.notFoundTitle") : t("errors.notFoundHeading");
  return (
    <>
      <title>{title}</title>
      <QuietOpening title={title}>
        <p>{release ? nav("releases.notFoundDescription") : t("errors.notFoundMessage")}</p>
      </QuietOpening>
      <div className="public-wrap min-h-[30svh] py-12">
        <Link
          className="inline-flex min-h-11 items-center text-xl font-semibold"
          href={release ? "/releases" : "/"}
        >
          {release ? nav("releases.backToReleases") : t("errors.goToHomepage")}
        </Link>
      </div>
    </>
  );
}
