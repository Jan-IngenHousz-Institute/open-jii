"use client";

import { CredentialConfirmDialog } from "@/components/iot-devices/credential-confirm-dialog";
import { FirmwareAmbyteSettingsFields } from "@/components/iot-devices/firmware/firmware-ambyte-settings-fields";
import {
  ambyteSettingsDefaults,
  ambyteSettingsFormSchema,
} from "@/components/iot-devices/firmware/firmware-ambyte-settings-form";
import type { AmbyteSettingsValues } from "@/components/iot-devices/firmware/firmware-ambyte-settings-form";
import { BenchSettingsIssuer } from "@/hooks/iot/useGroupBenchFlash/bench-settings-issuer";
import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type {
  BenchHandOver,
  GroupFlashMember,
  MemberRelease,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { GroupBenchFlashControls } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { iotDeviceQuery } from "@/hooks/iot/useIotDevice/iot-device-query";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { orpc } from "@/lib/orpc";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { FLASHABLE_RELEASE } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueries } from "@tanstack/react-query";
import { KeyRound, Loader2, Square } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { Form } from "@repo/ui/components/form";

import { GroupBenchActionCard } from "./group-bench-action-card";
import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchCredentialsMemberRow } from "./group-bench-credentials-member-row";
import { credentialsEligibility } from "./group-bench-flash-eligibility";
import type { FlashEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchFlashReleaseSelect } from "./group-bench-flash-release-select";
import { GroupBenchResultsCard } from "./group-bench-results-card";

interface GroupBenchCredentialsProps {
  members: IotDeviceGroupMember[];
  /** The unit each member is on this computer through. */
  unitByMember: ReadonlyMap<string, BenchUnit>;
  bench: BenchHandOver;
  flash: GroupBenchFlashControls;
  onActionChange: (action: GroupBenchAction) => void;
}

function eligibleFamily(eligibility: FlashEligibility | undefined): BenchFlashFamily | undefined {
  return eligibility?.kind === "eligible" ? eligibility.family : undefined;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

/**
 * The Bench tab's Credentials: each Ambyte on this computer gets its credentials for one
 * experiment and the site's Wi-Fi network, asked once, with a release per family or alone over
 * the release each unit runs. What the operator types lives in this form for the run only; the
 * network's name also stays in the results, in what each unit reported.
 */
export function GroupBenchCredentials({
  members,
  unitByMember,
  bench,
  flash,
  onActionChange,
}: GroupBenchCredentialsProps) {
  const { t } = useTranslation("iot");
  const formSchema = useMemo(() => ambyteSettingsFormSchema(t), [t]);
  const form = useForm<AmbyteSettingsValues>({
    resolver: zodResolver(formSchema),
    defaultValues: ambyteSettingsDefaults(),
  });
  const experimentId = useWatch({ control: form.control, name: "experimentId" });
  // Only the families the operator changed; the rest keep the newest stable release.
  const [picks, setPicks] = useState<ReadonlyMap<BenchFlashFamily, string | null>>(new Map());
  const [isConfirming, setIsConfirming] = useState(false);

  const listed = members.filter(
    (member) => unitByMember.has(member.deviceId) || flash.rows.has(member.deviceId),
  );
  const devices = useQueries({
    queries: listed.map((member) => iotDeviceQuery(orpc, member.deviceId)),
  });
  const eligibilityById = new Map(
    listed.map((member, index) => [
      member.deviceId,
      credentialsEligibility(member.deviceType, devices.at(index)?.data?.capabilities),
    ]),
  );
  const eligible = listed.filter(
    (member) => eligibilityById.get(member.deviceId)?.kind === "eligible",
  );

  const families = [
    ...new Set(listed.map((member) => eligibleFamily(eligibilityById.get(member.deviceId)))),
  ].filter(isDefined);
  const releaseReads = useQueries({
    queries: families.map((family) =>
      orpc.iot.listIotFirmwareReleases.queryOptions({ input: { family } }),
    ),
  });
  const readByFamily = new Map(families.map((family, index) => [family, releaseReads.at(index)]));
  const flashableByFamily = new Map(
    families.map((family) => [
      family,
      readByFamily.get(family)?.data?.releases.filter(FLASHABLE_RELEASE[family]),
    ]),
  );
  const isReadingReleases = releaseReads.some((read) => read.isPending);

  // Only a member bound to some experiment can be bound to one besides the picked experiment.
  const bound = eligible.filter((member) => member.boundExperimentCount > 0);
  const experimentReads = useQueries({
    queries: bound.map((member) =>
      orpc.iot.listDeviceExperiments.queryOptions({ input: { deviceId: member.deviceId } }),
    ),
  });
  const otherExperimentsById = new Map(
    bound.map((member, index) => [
      member.deviceId,
      (experimentReads.at(index)?.data ?? []).filter((experiment) => experiment.id !== experimentId)
        .length,
    ]),
  );

  const labels = new Map(members.map((member) => [member.deviceId, resolveDeviceLabel(member, t)]));

  function pickedRelease(family: BenchFlashFamily): FirmwareRelease | null {
    const flashable = flashableByFamily.get(family) ?? [];
    const tag = picks.has(family)
      ? (picks.get(family) ?? null)
      : (flashable.find((release) => !release.prerelease)?.version ?? null);
    return flashable.find((release) => release.version === tag) ?? null;
  }

  function memberRelease(family: BenchFlashFamily): MemberRelease {
    if (readByFamily.get(family)?.isError === true) {
      return { kind: "unread" };
    }

    const release = pickedRelease(family);
    return release === null
      ? { kind: "running" }
      : { kind: "picked", release, isDefault: !picks.has(family) };
  }

  function reportedBy(member: IotDeviceGroupMember): string | undefined {
    const unit = unitByMember.get(member.deviceId);
    return unit?.state.kind === "connected" ? unit.state.identity.firmwareVersion : undefined;
  }

  function cannotKeepRelease(member: IotDeviceGroupMember): boolean {
    const family = eligibleFamily(eligibilityById.get(member.deviceId));
    const keepsRunning = family !== undefined && memberRelease(family).kind === "running";
    return keepsRunning && reportedBy(member) === undefined;
  }

  const runMembers = listed.flatMap((member): GroupFlashMember[] => {
    const family = eligibleFamily(eligibilityById.get(member.deviceId));
    const unit = unitByMember.get(member.deviceId);
    if (family === undefined || unit?.state.kind !== "connected") {
      return [];
    }

    return [
      {
        deviceId: member.deviceId,
        serialNumber: member.serialNumber,
        family,
        unitId: unit.id,
        source: unit.source,
        release: memberRelease(family),
        ...GroupBenchFlashRun.firmwareOf(unit.state.identity),
      },
    ];
  });

  const turnById = new Map(
    runMembers.map((member) => [member.deviceId, GroupBenchFlashRun.credentialsTurnOf(member)]),
  );
  const statusById = new Map(members.map((member) => [member.deviceId, member.status]));

  // A certificate is lost the moment the image is issued, and the run issues only for those it
  // does not skip.
  function willRotate(member: GroupFlashMember) {
    const holdsCertificate = statusById.get(member.deviceId) === "active";
    const isIssued = turnById.get(member.deviceId)?.kind === "write";
    return holdsCertificate && isIssued;
  }

  const rotateCount = runMembers.filter(willRotate).length;
  const hasListed = listed.length > 0;
  const hasFamilies = families.length > 0;
  const isRunning = flash.isRunning;
  const canStart = runMembers.length > 0 && !isRunning && !isReadingReleases;

  async function run() {
    const { experimentId: picked, networks, timezone } = form.getValues();
    const issuer = new BenchSettingsIssuer({
      experimentId: picked,
      networks,
      timezone: timezone.trim(),
    });

    await flash.start(runMembers, bench, { kind: "credentials", issuer });
    // What the operator typed lives for the run only.
    form.reset(ambyteSettingsDefaults());
  }

  const askToStart = form.handleSubmit(() => {
    if (rotateCount > 0) {
      setIsConfirming(true);
      return;
    }
    void run();
  });

  function handleStart() {
    void askToStart();
  }

  function handleConfirmRotate() {
    setIsConfirming(false);
    void run();
  }

  function handleChooseAgain() {
    void flash.chooseAgain();
  }

  function handlePick(family: BenchFlashFamily, tag: string | null) {
    setPicks((previous) => new Map(previous).set(family, tag));
  }

  function handleRetryReleases(family: BenchFlashFamily) {
    void readByFamily.get(family)?.refetch();
  }

  function renderReleaseSelect(family: BenchFlashFamily) {
    return (
      <GroupBenchFlashReleaseSelect
        key={family}
        family={family}
        releases={flashableByFamily.get(family)}
        keepsRunning
        isError={readByFamily.get(family)?.isError ?? false}
        picked={pickedRelease(family)?.version ?? null}
        isDefault={!picks.has(family)}
        disabled={isRunning}
        onPick={handlePick}
        onRetry={handleRetryReleases}
      />
    );
  }

  function renderMemberRow(member: IotDeviceGroupMember) {
    const eligibility = eligibilityById.get(member.deviceId);
    const turn = turnById.get(member.deviceId);
    return (
      eligibility !== undefined && (
        <GroupBenchCredentialsMemberRow
          key={member.deviceId}
          member={member}
          label={labels.get(member.deviceId) ?? member.serialNumber}
          eligibility={eligibility}
          cannotKeepRelease={cannotKeepRelease(member)}
          goesBack={turn?.kind === "write" ? turn.goesBack : undefined}
          otherExperimentCount={otherExperimentsById.get(member.deviceId) ?? 0}
        />
      )
    );
  }

  function renderRunButton() {
    if (!isRunning) {
      return (
        <Button onClick={handleStart} disabled={!canStart}>
          <KeyRound className="mr-2 size-4" aria-hidden />
          {t("iot.groups.bench.credentials.start", { count: runMembers.length })}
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
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="space-y-6">
        <GroupBenchActionCard
          action="credentials"
          disabled={isRunning}
          onActionChange={onActionChange}
        />

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">
              {t("iot.groups.bench.credentials.settingsTitle")}
            </CardTitle>
            <CardDescription>
              {t("iot.groups.bench.credentials.settingsDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form className="space-y-4" onSubmit={askToStart}>
                <fieldset disabled={isRunning} className="space-y-4">
                  <FirmwareAmbyteSettingsFields form={form} />
                </fieldset>
              </form>
            </Form>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.releasesTitle")}</CardTitle>
            <CardDescription>
              {t("iot.groups.bench.credentials.releasesDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {hasFamilies ? (
              families.map(renderReleaseSelect)
            ) : (
              <p className="text-muted-foreground text-xs">
                {t("iot.groups.bench.flash.releasesEmpty")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.devicesTitle")}</CardTitle>
            <CardDescription>
              {t("iot.groups.bench.credentials.devicesDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {hasListed ? (
              <ul
                aria-label={t("iot.groups.bench.flash.devicesTitle")}
                className="divide-y rounded-lg border"
              >
                {listed.map(renderMemberRow)}
              </ul>
            ) : (
              <p className="text-muted-foreground text-xs">
                {t("iot.groups.bench.flash.devicesEmpty")}
              </p>
            )}
            <div className="flex justify-end">{renderRunButton()}</div>
          </CardContent>
        </Card>
      </div>

      <GroupBenchResultsCard
        members={members}
        rows={flash.rows}
        runAction={flash.runAction}
        isRunning={isRunning}
        labelByDeviceId={labels}
        onChooseAgain={handleChooseAgain}
      />

      <CredentialConfirmDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={t("iot.devices.credentials.rotateTitle")}
        description={t("iot.groups.bench.credentials.rotateConfirm", { count: rotateCount })}
        actionLabel={t("iot.devices.firmware.flash.ambyte.rotateAction")}
        pending={false}
        onConfirm={handleConfirmRotate}
      />
    </div>
  );
}
