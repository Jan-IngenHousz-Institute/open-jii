import { FlashUnitContent } from "@/components/iot-devices/flash-unit/flash-unit-content";
import type { Metadata } from "next";

import initTranslations from "@repo/i18n/server";

interface FlashUnitPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: FlashUnitPageProps): Promise<Metadata> {
  const { locale } = await params;
  const { t } = await initTranslations({ locale, namespaces: ["iot"] });

  return { title: t("iot.devices.flashUnit.title") };
}

export default function FlashUnitPage() {
  return <FlashUnitContent />;
}
