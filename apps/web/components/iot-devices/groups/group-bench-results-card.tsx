"use client";

import type { GroupFlashRows } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { useIotDeviceGroupLatestActions } from "@/hooks/iot/useIotDeviceGroupLatestActions/useIotDeviceGroupLatestActions";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { EmptyState } from "@repo/ui/components/empty-state";

import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchFlashResults } from "./group-bench-flash-results";

interface GroupBenchResultsCardProps {
  /** The action that is picked. */
  action: GroupBenchAction;
  groupId: string;
  members: IotDeviceGroupMember[];
  rows: GroupFlashRows;
  /** The action of the run the rows belong to. */
  runAction: GroupBenchAction;
  isRunning: boolean;
  labelByDeviceId: ReadonlyMap<string, string>;
  onChooseAgain: () => void;
}

/** Each member's outcome in this visit's run, else its latest row in the device action record. */
export function GroupBenchResultsCard({
  action,
  groupId,
  members,
  rows,
  runAction,
  isRunning,
  labelByDeviceId,
  onChooseAgain,
}: GroupBenchResultsCardProps) {
  const { t } = useTranslation("iot");
  const { data: latest, isError, refetch } = useIotDeviceGroupLatestActions(groupId);
  const latestByMember = new Map((latest ?? []).map((entry) => [entry.deviceId, entry]));
  const hasNothingRead = isError && latest === undefined;
  const showsLoadError = hasNothingRead && rows.size === 0;

  function handleRetry() {
    void refetch();
  }

  return (
    <div className="lg:sticky lg:top-20 lg:self-start">
      <Card className="shadow-none">
        <CardHeader>
          <CardTitle className="text-base">{t("iot.groups.bench.flash.resultsTitle")}</CardTitle>
          {isRunning && (
            <CardAction>
              <Badge variant="outline">{t("iot.groups.bench.flash.row.running")}</Badge>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {showsLoadError ? (
            <EmptyState
              size="inline"
              variant="error"
              description={t("iot.groups.bench.flash.resultsLoadError")}
              action={
                <Button variant="outline" size="sm" onClick={handleRetry}>
                  {t("iot.onboarding.retry")}
                </Button>
              }
            />
          ) : (
            <GroupBenchFlashResults
              action={action}
              members={members}
              rows={rows}
              runAction={runAction}
              latestByMember={latestByMember}
              labelByDeviceId={labelByDeviceId}
              onChooseAgain={onChooseAgain}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
