import type { Metadata } from "next";

import initTranslations from "@repo/i18n/server";

import CalibrationRunsContent from "./calibration-runs-content";

interface CalibrationRunsPageProps {
  params: Promise<{ locale: string; definitionId: string }>;
}

export async function generateMetadata({ params }: CalibrationRunsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const { t } = await initTranslations({ locale, namespaces: ["iot"] });

  return { title: t("iot.calibration.runsTab.tab") };
}

export default function CalibrationRunsPage({ params }: CalibrationRunsPageProps) {
  return <CalibrationRunsContent params={params} />;
}
