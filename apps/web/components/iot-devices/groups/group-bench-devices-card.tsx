"use client";

import type { GroupBenchFlashControls } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { Loader2, Square } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";

interface GroupBenchDevicesCardProps {
  description: string;
  listed: IotDeviceGroupMember[];
  renderMember: (member: IotDeviceGroupMember) => ReactNode;
  flash: GroupBenchFlashControls;
  startLabel: string;
  startIcon: LucideIcon;
  canStart: boolean;
  onStart: () => void;
}

/** The members on this computer under the picked action, with its button and, in a run, Stop. */
export function GroupBenchDevicesCard({
  description,
  listed,
  renderMember,
  flash,
  startLabel,
  startIcon: StartIcon,
  canStart,
  onStart,
}: GroupBenchDevicesCardProps) {
  const { t } = useTranslation("iot");
  const hasListed = listed.length > 0;

  function renderRunButton() {
    if (!flash.isRunning) {
      return (
        <Button onClick={onStart} disabled={!canStart}>
          <StartIcon className="mr-2 size-4" aria-hidden />
          {startLabel}
        </Button>
      );
    }

    return (
      <Button variant="outline" onClick={flash.stop} disabled={flash.isStopping}>
        {flash.isStopping ? (
          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        ) : (
          <Square className="mr-2 size-4" aria-hidden />
        )}
        {flash.isStopping ? t("iot.groups.bench.flash.stopping") : t("iot.groups.bench.flash.stop")}
      </Button>
    );
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle className="text-base">{t("iot.groups.bench.flash.devicesTitle")}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {hasListed ? (
          <ul
            aria-label={t("iot.groups.bench.flash.devicesTitle")}
            className="divide-y rounded-lg border"
          >
            {listed.map(renderMember)}
          </ul>
        ) : (
          <p className="text-muted-foreground text-xs">
            {t("iot.groups.bench.flash.devicesEmpty")}
          </p>
        )}
        <div className="flex justify-end">{renderRunButton()}</div>
      </CardContent>
    </Card>
  );
}
