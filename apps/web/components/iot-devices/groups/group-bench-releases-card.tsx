"use client";

import type { GroupBenchFamily } from "@/hooks/iot/useGroupBenchMembers/useGroupBenchMembers";
import type { BenchFlashFamily } from "@/util/firmware-family";

import { useTranslation } from "@repo/i18n";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";

import { GroupBenchFlashReleaseSelect } from "./group-bench-flash-release-select";

interface GroupBenchReleasesCardProps {
  description: string;
  /** Said when the picked action reaches no member that takes a release. */
  emptyText: string;
  families: GroupBenchFamily[];
  /** No release keeps the one each unit runs, rather than skipping the family's members. */
  keepsRunning: boolean;
  disabled: boolean;
  onPick: (family: BenchFlashFamily, tag: string | null) => void;
  onRetry: (family: BenchFlashFamily) => void;
}

/** One release for each family among the members the picked action reaches. */
export function GroupBenchReleasesCard({
  description,
  emptyText,
  families,
  keepsRunning,
  disabled,
  onPick,
  onRetry,
}: GroupBenchReleasesCardProps) {
  const { t } = useTranslation("iot");
  const hasFamilies = families.length > 0;

  function renderReleaseSelect({ family, releases, isError, picked, isDefault }: GroupBenchFamily) {
    return (
      <GroupBenchFlashReleaseSelect
        key={family}
        family={family}
        releases={releases}
        keepsRunning={keepsRunning}
        isError={isError}
        picked={picked?.version ?? null}
        isDefault={isDefault}
        disabled={disabled}
        onPick={onPick}
        onRetry={onRetry}
      />
    );
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle className="text-base">{t("iot.groups.bench.flash.releasesTitle")}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {hasFamilies ? (
          families.map(renderReleaseSelect)
        ) : (
          <p className="text-muted-foreground text-xs">{emptyText}</p>
        )}
      </CardContent>
    </Card>
  );
}
