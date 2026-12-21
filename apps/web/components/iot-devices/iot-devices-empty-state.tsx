"use client";

import { useLocale } from "@/hooks/useLocale";
import { Plus, RadioReceiver, Zap } from "lucide-react";
import Link from "next/link";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

export function IotDevicesEmptyState({ onRegister }: { onRegister: () => void }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  return (
    <EmptyState
      size="page"
      icon={<RadioReceiver aria-hidden />}
      title={t("iot.devices.empty.title")}
      description={t("iot.devices.empty.description")}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={onRegister}>
            <Plus className="mr-2 h-4 w-4" />
            {t("iot.devices.empty.cta")}
          </Button>
          <Button asChild variant="outline">
            <Link href={`/${locale}/platform/devices/flash`}>
              <Zap className="mr-2 h-4 w-4" aria-hidden />
              {t("iot.devices.flashUnit.open")}
            </Link>
          </Button>
        </div>
      }
    />
  );
}
