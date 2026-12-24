"use client";

import type { GroupFlashRows } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { orpc } from "@/lib/orpc";
import { useQueries } from "@tanstack/react-query";

import type { DeviceAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchFlashResults } from "./group-bench-flash-results";

interface GroupBenchResultsCardProps {
  /** The action that is picked. */
  action: GroupBenchAction;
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
  members,
  rows,
  runAction,
  isRunning,
  labelByDeviceId,
  onChooseAgain,
}: GroupBenchResultsCardProps) {
  const { t } = useTranslation("iot");
  const latestReads = useQueries({
    queries: members.map((member) =>
      orpc.iot.listDeviceActions.queryOptions({ input: { deviceId: member.deviceId, page: 1 } }),
    ),
  });
  const latestByMember = new Map(
    members.flatMap((member, index): [string, DeviceAction][] => {
      const latest = latestReads.at(index)?.data?.items.at(0);
      return latest === undefined ? [] : [[member.deviceId, latest]];
    }),
  );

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
          <GroupBenchFlashResults
            action={action}
            members={members}
            rows={rows}
            runAction={runAction}
            latestByMember={latestByMember}
            labelByDeviceId={labelByDeviceId}
            onChooseAgain={onChooseAgain}
          />
        </CardContent>
      </Card>
    </div>
  );
}
