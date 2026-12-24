"use client";

import type { GroupRunAction } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";

import { useTranslation } from "@repo/i18n";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group";

/** What the Bench tab runs over its members. */
export type GroupBenchAction = GroupRunAction["kind"];

interface GroupBenchActionCardProps {
  action: GroupBenchAction;
  /** A run holds its action until it ends. */
  disabled: boolean;
  onActionChange: (action: GroupBenchAction) => void;
}

/** The action toggle, with what the picked action does. */
export function GroupBenchActionCard({
  action,
  disabled,
  onActionChange,
}: GroupBenchActionCardProps) {
  const { t } = useTranslation("iot");
  const hint =
    action === "flash"
      ? t("iot.groups.bench.flash.flashHint")
      : t("iot.groups.bench.credentials.hint");

  function handleValueChange(value: string) {
    if (value === "flash" || value === "credentials") {
      onActionChange(value);
    }
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle className="text-base">{t("iot.groups.bench.flash.actionTitle")}</CardTitle>
        <CardDescription>{t("iot.groups.bench.flash.actionDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <ToggleGroup
          type="single"
          size="sm"
          value={action}
          onValueChange={handleValueChange}
          disabled={disabled}
          className="bg-muted w-fit rounded-md p-0.5"
        >
          <ToggleGroupItem value="flash">{t("iot.groups.bench.flash.actionFlash")}</ToggleGroupItem>
          <ToggleGroupItem value="credentials">
            {t("iot.groups.bench.credentials.action")}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </CardContent>
    </Card>
  );
}
