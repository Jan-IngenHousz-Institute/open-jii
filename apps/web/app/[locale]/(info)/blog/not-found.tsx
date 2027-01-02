"use client";

import Link from "next/link";
import { Container } from "~/components/cms/shared/container";

import { useTranslation } from "@repo/i18n";

import { InfoNotFound } from "../info-not-found";

export default function NotFound() {
  const { t } = useTranslation("common");

  return (
    <InfoNotFound section="blog">
      <Container>
        <title>{t("errors.notFoundHeading")}</title>
        <h1 className="h2">{t("errors.notFoundHeading")}</h1>
        <p className="mt-4">
          {t("errors.notFoundMessage")}{" "}
          <Link className="text-blue500" href="/">
            {t("errors.goToHomepage")}
          </Link>
        </p>
      </Container>
    </InfoNotFound>
  );
}
