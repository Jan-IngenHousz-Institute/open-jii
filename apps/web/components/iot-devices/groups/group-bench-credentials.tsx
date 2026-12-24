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
  BenchUnitReader,
  GroupFlashMember,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { GroupBenchFlashControls } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { useGroupBenchMembers } from "@/hooks/iot/useGroupBenchMembers/useGroupBenchMembers";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { orpc } from "@/lib/orpc";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueries } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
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
import { GroupBenchDevicesCard } from "./group-bench-devices-card";
import { credentialsEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchReleasesCard } from "./group-bench-releases-card";
import { GroupBenchResultsCard } from "./group-bench-results-card";

interface GroupBenchCredentialsProps {
  groupId: string;
  members: IotDeviceGroupMember[];
  /** The unit each member is on this computer through. */
  unitByMember: ReadonlyMap<string, BenchUnit>;
  bench: BenchHandOver & BenchUnitReader;
  flash: GroupBenchFlashControls;
  onActionChange: (action: GroupBenchAction) => void;
}

/**
 * The Bench tab's Credentials: each Ambyte on this computer gets its credentials for one
 * experiment and the site's Wi-Fi network, asked once, with a release per family or alone over
 * the release each unit runs. What the operator types lives in this form for the run only; the
 * network's name also stays in the results, in what each unit reported.
 */
export function GroupBenchCredentials({
  groupId,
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
  const [isConfirming, setIsConfirming] = useState(false);
  const {
    listed,
    labels,
    eligibilityById,
    families,
    memberRelease,
    runMembers,
    canStart,
    pickRelease,
    retryReleases,
    retryAccess,
  } = useGroupBenchMembers({
    members,
    unitByMember,
    rows: flash.rows,
    eligibilityOf: credentialsEligibility,
    withoutRelease: { kind: "running" },
  });
  const isRunning = flash.isRunning;
  const eligible = listed.filter(
    (member) => eligibilityById.get(member.deviceId)?.kind === "eligible",
  );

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

  function reportedBy(member: IotDeviceGroupMember): string | undefined {
    const unit = unitByMember.get(member.deviceId);
    return unit?.state.kind === "connected" ? unit.state.identity.firmwareVersion : undefined;
  }

  function cannotKeepRelease(member: IotDeviceGroupMember): boolean {
    const eligibility = eligibilityById.get(member.deviceId);
    const keepsRunning =
      eligibility?.kind === "eligible" && memberRelease(eligibility.family).kind === "running";
    return keepsRunning && reportedBy(member) === undefined;
  }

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

  async function run() {
    const { experimentId: picked, network, timezone } = form.getValues();
    const issuer = new BenchSettingsIssuer({
      experimentId: picked,
      network,
      timezone: timezone.trim(),
    });

    await flash.start(runMembers, bench, { kind: "credentials", issuer, units: bench });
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
          onRetryAccess={() => retryAccess(member.deviceId)}
          cannotKeepRelease={cannotKeepRelease(member)}
          goesBack={turn?.kind === "write" ? turn.goesBack : undefined}
          otherExperimentCount={otherExperimentsById.get(member.deviceId) ?? 0}
        />
      )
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

        <GroupBenchReleasesCard
          description={t("iot.groups.bench.credentials.releasesDescription")}
          emptyText={t("iot.groups.bench.credentials.releasesEmpty")}
          families={families}
          keepsRunning
          disabled={isRunning}
          onPick={pickRelease}
          onRetry={retryReleases}
        />
        <GroupBenchDevicesCard
          description={t("iot.groups.bench.credentials.devicesDescription")}
          listed={listed}
          renderMember={renderMemberRow}
          flash={flash}
          startLabel={t("iot.groups.bench.credentials.start", { count: runMembers.length })}
          startIcon={KeyRound}
          canStart={canStart}
          onStart={handleStart}
        />
      </div>

      <GroupBenchResultsCard
        action="credentials"
        groupId={groupId}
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
