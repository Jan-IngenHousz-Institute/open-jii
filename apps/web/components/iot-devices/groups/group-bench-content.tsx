"use client";

import { TabBodyHeader } from "@/components/iot-devices/tab-body-header";
import { useGroupBenchFlash } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { useIotDeviceGroup } from "@/hooks/iot/useIotDeviceGroup/useIotDeviceGroup";
import { useIotDeviceGroupMembers } from "@/hooks/iot/useIotDeviceGroupMembers/useIotDeviceGroupMembers";
import { useIotGroupConnections } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { useLocale } from "@/hooks/useLocale";
import { mockDevicesEnabled } from "@/lib/iot/mock-devices";
import { Bluetooth, Loader2, Plug, RotateCw } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import type { SensorFamily } from "@repo/iot";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchCredentials } from "./group-bench-credentials";
import { GroupBenchFlash } from "./group-bench-flash";
import { GroupBenchMemberRow } from "./group-bench-member-row";
import { belongsToRoster, benchRoster } from "./group-bench-roster";
import type { BenchUnitStanding } from "./group-bench-roster";
import { GroupBenchUnitRow } from "./group-bench-unit-row";
import type { UnmatchedStanding } from "./group-bench-unit-row";

function isUnmatched(standing: BenchUnitStanding): standing is UnmatchedStanding {
  return standing.match.kind !== "member";
}

/** The group's members against the units on this computer, for a bench operator who manages it. */
export function GroupBenchContent() {
  const { t } = useTranslation("iot");
  const params = useParams<{ groupId: string }>();
  const groupId = params.groupId;
  const router = useRouter();
  const locale = useLocale();

  const { data: group } = useIotDeviceGroup(groupId);
  const { data: membersData, isLoading: isLoadingMembers } = useIotDeviceGroupMembers(groupId);
  const members = membersData ?? [];
  const hasAmbyteMembers = members.some((member) => member.deviceType === "ambyte");
  const bench = useIotGroupConnections({ waitsForAmbyte: hasAmbyteMembers });
  const flash = useGroupBenchFlash();
  // The member each MultispeQ's four bytes were confirmed as, by unit id.
  const [confirmed, setConfirmed] = useState<ReadonlyMap<string, string>>(new Map());
  const [unopenedCount, setUnopenedCount] = useState(0);
  const [action, setAction] = useState<GroupBenchAction>("flash");

  // Gated like the credentials route: the tab strip hides the tab, this covers direct visits.
  const overviewPath = `/${locale}/platform/devices/groups/${groupId}`;
  const hasNoSurface = !!group && !group.capabilities.canManage;

  useEffect(() => {
    if (hasNoSurface) router.replace(overviewPath);
  }, [hasNoSurface, overviewPath, router]);

  const roster = benchRoster(bench.units, members, confirmed);
  const unmatched = roster.units.filter(isUnmatched);
  const hasMembers = members.length > 0;
  const onComputerCount = roster.unitByMember.size;
  // No family but a generic device offers Bluetooth Low Energy.
  const hasGenericMembers = members.some((member) => member.deviceType === "generic");
  const hasMultispeqMembers = members.some((member) => member.deviceType === "multispeq");
  const isPicking = bench.isPicking;
  // One port, one owner: nothing here opens a port while a run may hold it or wait for it.
  const isFlashing = flash.isRunning;
  const isConnectLocked = isPicking || isFlashing;
  const hasUnopenedPorts = unopenedCount > 0;

  function handleConnect() {
    void bench.connect(mockDevicesEnabled() ? "mock" : "serial");
  }

  function handleConnectBle() {
    void bench.connect("bluetooth");
  }

  function belongs(family: SensorFamily, serial: string | undefined) {
    return belongsToRoster(members, family, serial);
  }

  async function reconnect() {
    setUnopenedCount(0);
    setUnopenedCount(await bench.reconnectKnown(belongs, { opensBluetooth: hasMultispeqMembers }));
  }

  function handleReconnect() {
    void reconnect();
  }

  function matchUnit(unitId: string, deviceId: string) {
    setConfirmed((previous) => new Map(previous).set(unitId, deviceId));
  }

  function retryUnit(unitId: string) {
    void bench.reopen(unitId);
  }

  function removeUnit(unitId: string) {
    void bench.remove(unitId);
  }

  function renderMemberRow(member: IotDeviceGroupMember) {
    return (
      <GroupBenchMemberRow
        key={member.deviceId}
        member={member}
        unit={roster.unitByMember.get(member.deviceId)}
      />
    );
  }

  function renderUnitRow(standing: UnmatchedStanding) {
    return (
      <GroupBenchUnitRow
        key={standing.unit.id}
        standing={standing}
        groupId={groupId}
        organizationId={group?.organizationId ?? undefined}
        onMatched={matchUnit}
        onRetry={retryUnit}
        onRemove={removeUnit}
        disabled={isFlashing}
      />
    );
  }

  if (!group || hasNoSurface) {
    return null;
  }

  if (isLoadingMembers) {
    return (
      <div className="max-w-3xl space-y-4">
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div>
      <TabBodyHeader
        title={t("iot.groups.bench.title")}
        description={t("iot.groups.bench.description")}
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Button type="button" onClick={handleConnect} disabled={isConnectLocked}>
          {isPicking ? (
            <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
          ) : (
            <Plug className="mr-2 size-4" aria-hidden />
          )}
          {t("iot.groups.bench.connect")}
        </Button>
        {hasGenericMembers && (
          <Button
            type="button"
            variant="outline"
            onClick={handleConnectBle}
            disabled={isConnectLocked}
          >
            <Bluetooth className="mr-2 size-4" aria-hidden />
            {t("iot.groups.bench.connectBle")}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={handleReconnect}
          disabled={isConnectLocked}
        >
          <RotateCw className="mr-2 size-4" aria-hidden />
          {t("iot.groups.bench.reconnect")}
        </Button>
      </div>

      {isFlashing && (
        <p role="status" className="text-muted-foreground mb-4 text-sm">
          {t(`iot.groups.bench.${flash.runAction}.connectPaused`)}
        </p>
      )}

      {hasUnopenedPorts && (
        <p role="status" className="text-muted-foreground mb-4 text-sm">
          {t("iot.groups.bench.reconnectUnopened", { count: unopenedCount })}
        </p>
      )}

      {bench.pickError !== null && (
        <p role="alert" className="text-destructive mb-4 text-sm">
          {t("iot.groups.bench.pickFailed")}
          <span className="mt-1 block font-mono text-xs">{bench.pickError}</span>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.membersTitle")}</CardTitle>
            <CardDescription>{t("iot.groups.bench.membersDescription")}</CardDescription>
            <CardAction>
              <Badge variant="secondary">
                {t("iot.groups.bench.membersOnComputer", {
                  count: onComputerCount,
                  total: members.length,
                })}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            {hasMembers ? (
              <ul
                aria-label={t("iot.groups.bench.membersTitle")}
                className="divide-y rounded-lg border"
              >
                {members.map(renderMemberRow)}
              </ul>
            ) : (
              <p className="text-muted-foreground text-xs">{t("iot.groups.bench.membersEmpty")}</p>
            )}
          </CardContent>
        </Card>

        <div className="lg:sticky lg:top-20 lg:self-start">
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base">{t("iot.groups.bench.unitsTitle")}</CardTitle>
              <CardDescription>{t("iot.groups.bench.unitsDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              {unmatched.length === 0 ? (
                <p className="text-muted-foreground text-xs">{t("iot.groups.bench.unitsEmpty")}</p>
              ) : (
                <ul
                  aria-label={t("iot.groups.bench.unitsTitle")}
                  className="divide-y rounded-lg border"
                >
                  {unmatched.map(renderUnitRow)}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {action === "flash" ? (
        <GroupBenchFlash
          groupId={groupId}
          members={members}
          unitByMember={roster.unitByMember}
          bench={bench}
          flash={flash}
          onActionChange={setAction}
        />
      ) : (
        <GroupBenchCredentials
          groupId={groupId}
          members={members}
          unitByMember={roster.unitByMember}
          bench={bench}
          flash={flash}
          onActionChange={setAction}
        />
      )}
    </div>
  );
}
