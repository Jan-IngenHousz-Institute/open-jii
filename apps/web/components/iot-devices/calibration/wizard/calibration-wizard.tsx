"use client";

import { CalibrationDevicePicker } from "@/components/calibrations/calibration-device-picker";
import { formatList } from "@/components/calibrations/format-list";
import { GroupBenchFlashResultRow } from "@/components/iot-devices/groups/group-bench-flash-result-row";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { UnitLookupFailed } from "@/components/iot-devices/unit-lookup-failed";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { useAmbitStoredConfiguration } from "@/hooks/iot/useAmbitStoredConfiguration/useAmbitStoredConfiguration";
import { useAskCalibrationDefinition } from "@/hooks/iot/useAskCalibrationDefinition/useAskCalibrationDefinition";
import { useAskDeviceCalibration } from "@/hooks/iot/useAskDeviceCalibration/useAskDeviceCalibration";
import type { PhaseResult } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import { useCalibrationCapture } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { useCalibrationDefinitionVersion } from "@/hooks/iot/useCalibrationDefinitionVersion/useCalibrationDefinitionVersion";
import { useCalibrationDefinitions } from "@/hooks/iot/useCalibrationDefinitions/useCalibrationDefinitions";
import { rigSignature } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { useCalibrationRunDecision } from "@/hooks/iot/useCalibrationRunDecision/useCalibrationRunDecision";
import type { UnitFirmware } from "@/hooks/iot/useCalibrationVersionForFirmware/useCalibrationVersionForFirmware";
import { useCalibrationVersionForFirmware } from "@/hooks/iot/useCalibrationVersionForFirmware/useCalibrationVersionForFirmware";
import { useCreateCalibrationRun } from "@/hooks/iot/useCreateCalibrationRun/useCreateCalibrationRun";
import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type {
  BenchHandOver,
  GroupFlashMember,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { useIotDevice } from "@/hooks/iot/useIotDevice/useIotDevice";
import { useIotDevices } from "@/hooks/iot/useIotDevices/useIotDevices";
import { useRegisterIotDevice } from "@/hooks/iot/useRegisterIotDevice/useRegisterIotDevice";
import { useReportDeviceCalibrationWrite } from "@/hooks/iot/useReportDeviceCalibrationWrite/useReportDeviceCalibrationWrite";
import { SittingUnitRead } from "@/hooks/iot/useSittingFlash/sitting-unit-read";
import { useSittingFlash } from "@/hooks/iot/useSittingFlash/useSittingFlash";
import { useSittingGroup } from "@/hooks/iot/useSittingGroup/useSittingGroup";
import { useUnitCoefficients } from "@/hooks/iot/useUnitCoefficients/useUnitCoefficients";
import { useUnitOnPort } from "@/hooks/iot/useUnitOnPort/useUnitOnPort";
import { useMyOrganizations } from "@/hooks/organization/useMyOrganizations/useMyOrganizations";
import { useLocale } from "@/hooks/useLocale";
import type { ApiErrorText } from "@/util/apiError";
import {
  describeApiError,
  describeRowError,
  firmwareRangeInWords,
  isRefusal,
} from "@/util/apiError";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, CircleDashed, Loader2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";

import { writeReportOf } from "@repo/api/domains/iot/calibration/iot-calibration-write-report";
import type {
  CalibrationDefinitionDetail,
  CalibrationFamily,
  CalibrationRun,
  CalibrationRunPayload,
  CreateCalibrationRunBody,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  blocksInForce,
  firmwareRangeIssue,
  zReportedFirmwareVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { identifyUnit, reportedSerialOf } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import { useTranslation } from "@repo/i18n";
import type { CalibrationWriteResults, CaptureProcedure } from "@repo/iot";
import {
  canReadSerialOverInfo,
  DEVICE_NAME_MAX_LENGTH,
  canWriteCalibration,
  deviceNameIssue,
  isSensorFamily,
  isWorthWritingAgain,
  mayBeOnDevice,
  mayHoldPartOfWrite,
  readsSerialOnIdentify,
  standingWrites,
  writeCalibrationBlocks,
  writeReach,
  writesDeviceName,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import { WizardStepIndicator } from "@repo/ui/components/wizard-step-indicator";
import { useIsMobile } from "@repo/ui/hooks/use-mobile";
import { toast } from "@repo/ui/hooks/use-toast";
import { cn } from "@repo/ui/lib/utils";

import { CalibrationCaptureProgress } from "./calibration-capture-progress";
import { CalibrationConnectStep } from "./calibration-connect-step";
import { CalibrationDefinitionPicker } from "./calibration-definition-picker";
import { CalibrationDoneSummary } from "./calibration-done-summary";
import { CalibrationLiveSeries } from "./calibration-live-series";
import { CalibrationOperatorPrompt } from "./calibration-operator-prompt";
import { CalibrationRegisterUnit } from "./calibration-register-unit";
import { CalibrationRestFailures } from "./calibration-rest-failures";
import { CalibrationReview } from "./calibration-review";
import { CalibrationSessionRail } from "./calibration-session-rail";
import { CalibrationSittingBootRead } from "./calibration-sitting-boot-read";
import type { BootRead } from "./calibration-sitting-boot-read";
import { CalibrationSittingGroup } from "./calibration-sitting-group";
import { CalibrationSittingNotJoined } from "./calibration-sitting-not-joined";
import {
  CalibrationSittingPrepare,
  sittingPrepareFormSchema,
  turnNameOf,
} from "./calibration-sitting-prepare";
import type { SittingOrganization, SittingPrepareValues } from "./calibration-sitting-prepare";
import { CalibrationSittingRelease } from "./calibration-sitting-release";
import { CalibrationSittingUnchecked } from "./calibration-sitting-unchecked";
import type { SpotRegistration } from "./calibration-spot-registration";
import { CalibrationSpotRegistration } from "./calibration-spot-registration";
import { CalibrationStoredConfiguration } from "./calibration-stored-configuration";
import { CalibrationWizardActions } from "./calibration-wizard-actions";
import type { UncheckedReason } from "./calibration-write-confirm-dialog";
import { CalibrationWriteConfirmDialog } from "./calibration-write-confirm-dialog";
import { CalibrationWriteStep } from "./calibration-write-step";
import type { SessionUnit, StepOutcome, StepReason, UnitFacts } from "./session-unit";
import {
  flashOutcome,
  isRecorded,
  isRowOfAnother,
  recordedOutcome,
  unitAlreadyDone,
  unitsNotJoined,
  wasRefused,
  withRecorded,
  withSteps,
  withWritten,
} from "./session-unit";
import { admitUnit, refuseWrite } from "./unit-admission";
import type { AnsweredUnit, DeviceRead, UnitRefusal } from "./unit-admission";
import { mayBeUncomparableDevice } from "./unit-on-port";
import { INITIAL_UNIT_RUN, NOTHING_WRITTEN } from "./unit-run";
import type { CapturedRun, RunnableCalibration, UnitAfterCapture, UnitRunState } from "./unit-run";

type WizardStep = "choose" | "connect" | "capture" | "recorded" | "review" | "write" | "done";

/** A device a unit of the sitting turned out to be, however it was found. */
type SittingDevice = Pick<IotDevice, "id" | "name" | "serialNumber">;

/** Where a flash takes the unit from, and the version it last reported. */
interface FlashSource extends Pick<GroupFlashMember, "reported" | "storage"> {
  unitId: string;
  port: SerialPort;
}

/** A unit read in its bootloader has no connection, so its flash is keyed by this. */
const BOOT_READ_UNIT = "bootloader";

/** Six equal circles would give choosing, capturing and deciding the same weight. */
type WizardPhase = "setUp" | "measure" | "decide";

const PHASE_ORDER: readonly WizardPhase[] = ["setUp", "measure", "decide"];

const PHASE_OF: Record<WizardStep, WizardPhase> = {
  choose: "setUp",
  connect: "setUp",
  capture: "measure",
  // A recorded unit has decided nothing; the next unit is the obvious next act.
  recorded: "measure",
  review: "decide",
  write: "decide",
  done: "decide",
};

/** An approved calibration that has still to reach the device, and the procedure that checks it. */
export interface CalibrationWriteSession {
  calibration: DeviceCalibration;
  definitionId: string;
  /** The version the run recorded: its check is what the platform holds the write to. */
  definitionVersion: CalibrationRun["definitionVersion"];
}

interface CalibrationWizardProps {
  /** Absent at a bench, which works out the device from what the unit announces. */
  deviceId?: string;
  family: CalibrationFamily;
  /** What the platform has this device registered as; the unit that answers has to be it. */
  serialNumber?: string;
  /**
   * The name in this device's record: named back to the operator before a write, and what a
   * procedure's name step writes onto the unit.
   */
  deviceName?: string | null;
  /** Entered from a definition: the procedure is fixed and the wizard opens on Connect. */
  presetDefinitionId?: string;
  /**
   * Tries the open draft as a test run, from the calibration's own page. Otherwise the server
   * picks the latest released version that fits the unit's firmware, and the run records it.
   */
  runsDraft?: boolean;
  /** Entered to finish a write, rather than to measure anything. */
  writeSession?: CalibrationWriteSession;
  /** The calibration's organization, which a unit registered at the bench lands in. */
  organizationId?: string | null;
  onClose: () => void;
}

/** Whatever the phase read, whether it finished or was cut short. */
function readingsOf(result: PhaseResult): CalibrationRunPayload {
  if (result.kind === "captured") return result.payload;
  return "partial" in result ? result.partial : {};
}

function isSupersededRefusal(refusal: ApiErrorText | null): boolean {
  return refusal?.kind === "reason" && refusal.code === "CALIBRATION_SUPERSEDED";
}

/** The blocks later approvals replaced, by the calibration's last answer and how its report fared. */
function supersededBlocksOf(
  calibration: DeviceCalibration,
  refusal: ApiErrorText | null,
): string[] {
  const names = Object.keys(calibration.blocks);
  // That refusal is only given once every block is replaced.
  if (isSupersededRefusal(refusal)) return names;

  const inForce = blocksInForce(calibration);
  return names.filter((name) => !(name in inForce));
}

/** Of the replaced blocks, those the unit may hold in part or in full, verified or not. */
function replacedOnUnit(standing: CalibrationWriteResults, superseded: string[]): string[] {
  return Object.keys(standing).filter(
    (name) => superseded.includes(name) && mayBeOnDevice(standing[name]),
  );
}

function withoutBlocks(
  standing: CalibrationWriteResults,
  names: string[],
): CalibrationWriteResults {
  return Object.fromEntries(Object.entries(standing).filter(([name]) => !names.includes(name)));
}

/** Bench to coefficient in one sitting; the interpreter asks the operator for what it cannot do itself. */
export function CalibrationWizard({
  deviceId,
  family,
  serialNumber,
  deviceName,
  presetDefinitionId,
  runsDraft = false,
  writeSession,
  organizationId = null,
  onClose,
}: CalibrationWizardProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const isMobile = useIsMobile();

  const isWriteOnly = writeSession !== undefined;
  const isProcedureChosen = isWriteOnly || presetDefinitionId !== undefined;

  const [step, setStep] = useState<WizardStep>(isProcedureChosen ? "connect" : "choose");
  const [definitionId, setDefinitionId] = useState<string | null>(
    writeSession?.definitionId ?? presetDefinitionId ?? null,
  );
  const [unitRun, setUnitRun] = useState<UnitRunState>(() => ({
    ...INITIAL_UNIT_RUN,
    applied: writeSession?.calibration ?? null,
  }));
  const {
    registration,
    chosenDevice,
    isFlashedAsChosen,
    bootRead,
    flashTarget,
    started,
    startHold,
    capturedUnit,
    captured,
    submitFailure,
    isSubmitting,
    run,
    applied,
    isConfirmOpen,
    isWriting,
    isReadingBeforeWrite,
    standing,
    writeResults,
    writeId,
    postInfo,
    writeError,
    writtenSerial,
    reportError,
    isReported,
    verification,
    verifyOutcome,
    hasChecked,
  } = unitRun;
  const payload = captured?.request.payload ?? null;
  const recordedDevice = captured?.device ?? null;
  const [units, setUnits] = useState<SessionUnit[]>([]);
  // The unit in hand's place in the tray, which its row is kept under.
  const [turn, setTurn] = useState(1);
  const [isMovingOn, setIsMovingOn] = useState(false);
  // What the version was last asked for. A unit taken off the port leaves it, so a sitting
  // keeps its rig from one unit to the next on the same firmware.
  const [askedFirmware, setAskedFirmware] = useState<UnitFirmware>(undefined);
  const [isAskingDraft, setIsAskingDraft] = useState(false);
  // Counts the procedures started. The effect below runs each one on what the page holds by then.
  const [starts, setStarts] = useState(0);

  // A draft is never offered on a device; it runs as a test run from its own page.
  const definitions = useCalibrationDefinitions(family, { releasedOnly: true });
  const latestDraft = useCalibrationDefinition(runsDraft ? definitionId : null).data;
  const askDefinition = useAskCalibrationDefinition();
  const askCalibration = useAskDeviceCalibration();
  // A write is checked by the version its run recorded, whatever fits the unit by now.
  const recorded = useCalibrationDefinitionVersion(
    definitionId,
    writeSession?.definitionVersion ?? null,
  );
  const isPickedByRoute = !runsDraft && !isWriteOnly;
  const latest = useCalibrationVersionForFirmware(definitionId, undefined, {
    enabled: isPickedByRoute,
  });
  const fitting = useCalibrationVersionForFirmware(definitionId, askedFirmware, {
    enabled: isPickedByRoute && askedFirmware !== undefined,
  });
  // A refused unit falls back to the latest release's rig, which is what showed before it answered.
  const version = isWriteOnly ? recorded.data : (fitting.data ?? latest.data);
  const runnable: RunnableCalibration | undefined = started ?? (runsDraft ? latestDraft : version);
  const procedure = runnable?.captureProcedure;
  const outputSchema = runnable?.outputSchema;
  const capture = useCalibrationCapture(procedure, family, serialNumber ?? null, definitionId);

  // Nobody named a device, so this is a bench working through whatever is put on it.
  const isSitting = deviceId === undefined;
  // Every run of the sitting carries it, so the calibration is put up for approval once.
  const [sittingId] = useState(() => (isSitting ? crypto.randomUUID() : undefined));
  // A sitting that measures prepares its units; a write's device is already on record.
  const isPreparing = isSitting && !isWriteOnly;
  const sittingGroup = useSittingGroup({ enabled: isPreparing });
  // A flash can outlive the wizard, and its hand-back must then open nothing.
  const isUnmountedRef = useRef(false);
  useEffect(() => {
    isUnmountedRef.current = false;
    return () => {
      isUnmountedRef.current = true;
    };
  }, []);
  const bootMac = bootRead?.status === "read" ? bootRead.mac : undefined;
  // A connected unit whose identity carries no serial reported an empty one. One read in its
  // bootloader is known by its chip's MAC for the rest of its turn, unless it reports a serial.
  const portSerial =
    capture.connection?.identity.deviceId ??
    bootMac ??
    (capture.connection === undefined ? undefined : "");
  const { unit: onPort, retry: retryUnitLookup } = useUnitOnPort(portSerial, family, {
    enabled: isSitting,
  });
  // One device whose address holds a MultispeQ's four bytes is offered ready to confirm with
  // Next; the bytes alone never decide.
  const soleFit = onPort.kind === "partial" && onPort.fits.length === 1 ? onPort.fits[0] : null;
  const pickedDevice = chosenDevice ?? soleFit;
  const flashedDevice = isFlashedAsChosen ? chosenDevice : null;
  const namedDevice =
    flashedDevice ?? (onPort.kind === "registered" ? onPort.device : pickedDevice);
  // The device this unit is recorded against, however it was named: by its port or by hand.
  const unitDevice = isSitting ? (namedDevice ?? undefined) : undefined;
  const runDeviceId = deviceId ?? unitDevice?.id ?? null;
  // Fresh each time the page is back in view, since a mark or a right is changed in another tab.
  const deviceDetail = useIotDevice(isWriteOnly ? null : runDeviceId, { staleTime: 0 });
  const admission = admitUnit(family, unitAsAnswered(), deviceOnRecord());
  // A unit of another family is none of the tray's, so it ends no turn.
  const turnRefusal =
    isPreparing && admission.kind === "refused" && admission.refusal.kind !== "wrongFamily"
      ? admission.refusal
      : null;
  const isRunComputed = run?.status === "computed";
  // Only a run still to come records the state before it, which a write-only session has none of.
  // The read restarts the unit, so it waits until the unit is known to be one that may be measured.
  const storedConfiguration = useAmbitStoredConfiguration(
    capture.connection?.driver,
    !isWriteOnly && !isRunComputed && admission.kind === "admitted",
  );
  const sittingFlash = useSittingFlash(family, { enabled: isPreparing });
  /** The port said nothing that names it, so the operator does. */
  const isUnitUnnamed =
    isSitting &&
    capture.connection !== undefined &&
    (onPort.kind === "unnamed" || onPort.kind === "partial");
  // Only a unit that says nothing at all is named from every device the operator can see.
  const isNamedFromFleet = isUnitUnnamed && onPort.kind === "unnamed";
  const fleet = useIotDevices({ enabled: isNamedFromFleet });
  // A unit the lookup missed may be a device registered under a serial it cannot be held
  // against, which the operator names by hand, unless they did so before it was flashed.
  const isNamedBeforeFlash = flashedDevice !== null && onPort.kind === "unregistered";
  const isUncomparableOffered = isSitting && !isNamedBeforeFlash && mayBeUncomparableDevice(onPort);
  // Only a bench that measures registers a unit; a write's device is already on record.
  const isRegisterInView =
    isSitting && !isWriteOnly && (capture.connection?.family === family || bootMac !== undefined);
  const isUnitLookupFailed = isSitting && onPort.kind === "failed";
  // A unit that reported a serial nobody registered is registered as the sitting meets it; one
  // that reported none, or only part of a MultispeQ's address, still needs its serial typed. One
  // that may be a device already registered under a typed serial is the operator's to settle.
  const isOperatorsToName = isUncomparableOffered || isNamedBeforeFlash;
  const spotSerial =
    isRegisterInView && onPort.kind === "unregistered" && !isOperatorsToName ? onPort.serial : null;
  const isRegisterOffered = isRegisterInView && spotSerial === null && !isNamedBeforeFlash;
  // What the sitting did about the unit still on the port, so Register never reaches one unplugged.
  // Once registered the unit reads as its device, and the name it took stays in view.
  const isUnitLookedUp = onPort.kind === "unregistered" || onPort.kind === "registered";
  const isRegistrationOnPort =
    registration !== null &&
    isRegisterInView &&
    isUnitLookedUp &&
    onPort.serial === registration.serial;
  const spotRegistration = isRegistrationOnPort ? registration : null;
  const turnRow = units.find((unit) => unit.turn === turn);
  // A unit still to be named may be the one that holds the turn, back on its port, so the next
  // turn is only offered to it, and starts once the unit is named.
  const isUnitToName = unitDevice === undefined && (isUnitUnnamed || isUncomparableOffered);
  const portTurn = isUnitToName && isTurnOfAnother(null) ? turn + 1 : turn;
  // The device package drives fewer families than the platform registers, so writing back is offered only where a driver exists.
  const writableFamily = isSensorFamily(family) ? family : null;
  // Checked as the tray is prepared, against the limit the unit's own name is held to later.
  const writtenNameMaxLength = writtenNameLimitOf(procedure);
  const prepareSchema = useMemo(
    () => sittingPrepareFormSchema(t, portTurn, writtenNameMaxLength),
    [t, portTurn, writtenNameMaxLength],
  );
  const prepare = useForm<SittingPrepareValues>({
    resolver: zodResolver(prepareSchema),
    mode: "onChange",
    defaultValues: { prefix: getSensorFamilyLabel(family), name: "" },
  });
  const prepared = prepare.watch();
  const checkNames = useEffectEvent(() => {
    void prepare.trigger();
  });
  useEffect(() => {
    if (writtenNameMaxLength !== undefined) checkNames();
  }, [portTurn, writtenNameMaxLength]);
  const myOrganizations = useMyOrganizations({ enabled: isSitting });
  // A pick is wrapped so that picking the personal workspace counts as one.
  const [pickedOrganization, setPickedOrganization] = useState<{ id: string | undefined } | null>(
    null,
  );
  const sittingOrganization = sittingOrganizationOf();
  const isOrganizationsLoading = sittingOrganization.status === "loading";
  // Registration waits for the operator's organizations, so a unit met early is said to wait.
  const isUnitHeld = spotSerial !== null && isOrganizationsLoading;
  const isNamed = prepareSchema.safeParse(prepared).success;
  const isPrepared = isNamed && sittingOrganization.status === "chosen";
  const turnName = turnNameOf(prepared.prefix, portTurn);
  const unitName = prepared.name.trim() === "" ? turnName : prepared.name.trim();
  const recordedCount = units.filter(isRecorded).length;
  const isRegisteredHere = portTurn === turn && turnRow?.steps.registered?.status === "done";
  const registeredName = isRegisteredHere ? (turnRow.deviceName ?? turnRow.serial) : null;
  const turnFlashed = turnRow?.steps.flashed;
  // A unit whose flash failed is not calibrated; the sitting goes on to the next one.
  const isFlashFailed = turnFlashed?.status === "failed";
  const isFlashDue = sittingFlash.release !== null && turnFlashed === undefined;
  // Flash and Next wait for the family's releases, so no unit is measured before its flash is known.
  const isReleasesLoading = sittingFlash.isReleasesLoading;
  // A unit that answered nothing as any family may have no firmware, so its chip is read in its
  // bootloader before the sitting can register and flash it. Its turn's row may be the unit
  // before it, which the read tells apart.
  const isUnitSilent =
    sittingFlash.release !== null &&
    capture.connection?.family === "generic" &&
    capture.connection.identity.deviceId === undefined &&
    capture.connection.port !== undefined;
  const isBootReadInView = isUnitSilent || bootRead !== null;
  const isBootRefused = bootRead?.status === "refused";
  // Another unit connected now would be taken for the one whose port is out.
  const isUnitPortHeld = sittingFlash.isFlashing || bootRead?.status === "reading" || isMovingOn;
  const registerUnit = useRegisterIotDevice();
  const repeated = unitDevice === undefined ? undefined : unitAlreadyDone(units, unitDevice.id);
  // From the record the run is kept against, never from what the unit calls itself.
  const unitDeviceName = (deviceDetail.data ?? unitDevice)?.name;
  const recordName = (isSitting ? unitDeviceName : deviceName) ?? null;
  // A run on record is compared with its own device, whatever unit is on the port by its review.
  const active = useActiveDeviceCalibration(run?.deviceId ?? runDeviceId);
  const { operator, rig } = capture;
  const createRun = useCreateCalibrationRun();
  const decision = useCalibrationRunDecision();
  const reportWrite = useReportDeviceCalibrationWrite();

  const connection = capture.connection;
  const hasDefinition = procedure !== undefined;
  // A write is checked against the version its run recorded, so a session opened only to write
  // needs to read it.
  const isProcedureRefused = isWriteOnly && recorded.isError;
  // A refused refetch keeps the procedure it loaded before, so data alone is not enough.
  const isProcedureReadable = hasDefinition && !isProcedureRefused;
  const configurationRead = storedConfiguration.read;
  // The record before the session is the unit's whole configuration, so it waits for it.
  const isConfigurationUnread =
    configurationRead.kind === "reading" || configurationRead.kind === "failed";
  const isFlashSettled =
    !isFlashDue && !isFlashFailed && !sittingFlash.isFlashing && !isReleasesLoading;
  // Asked again when a draft's answer comes back, since the bench can change while it is waited for.
  const isBenchReady =
    capture.canStart && admission.kind === "admitted" && !isConfigurationUnread && isFlashSettled;
  // A version the contract would refuse is left out rather than failing the submission.
  const parsedFirmware =
    connection?.identity.firmwareVersion === undefined
      ? undefined
      : zReportedFirmwareVersion.safeParse(connection.identity.firmwareVersion);
  const reportedFirmware = parsedFirmware?.success === true ? parsedFirmware.data : undefined;
  const unitFirmware: UnitFirmware =
    connection === undefined ? undefined : (reportedFirmware ?? null);
  // The version shown was picked for the unit on the port, not for the one before it.
  const isUnitAsked = unitFirmware !== undefined && askedFirmware === unitFirmware;
  // A released version never changes, so the last answer for this firmware stands while the
  // server cannot be reached. Only a refusal, or an answer still on its way, holds the unit.
  const isRouteAnswered =
    isUnitAsked &&
    fitting.data !== undefined &&
    !fitting.isPlaceholderData &&
    !fitting.isFetching &&
    !isRefusal(fitting.error);
  const draftRefusal = latestDraft === undefined ? null : refusalOf(latestDraft);
  const canTryDraft = latestDraft !== undefined && draftRefusal === null;
  // A write holds the unit to its run's version. One that reports no firmware goes ahead, since
  // nothing it says contradicts the run it already has.
  const outsideRunVersion =
    isWriteOnly &&
    version !== undefined &&
    reportedFirmware !== undefined &&
    firmwareRangeIssue(version, reportedFirmware) !== null
      ? { version, firmware: reportedFirmware }
      : null;
  const isRunVersionHeld =
    connection !== undefined && recorded.isSuccess && outsideRunVersion === null;
  const isCaptureVersionPicked = runsDraft ? canTryDraft : isRouteAnswered;
  const isVersionPicked = isWriteOnly ? isRunVersionHeld : isCaptureVersionPicked;

  useEffect(() => {
    if (unitFirmware === undefined) return;
    setAskedFirmware(unitFirmware);
  }, [unitFirmware]);

  // A write-only session has no Review, and a sitting's compares with the platform's record alone,
  // so neither asks the unit.
  const isReviewed = !isWriteOnly && !isSitting;
  // Asked as the family it identified as, which can differ from the one the wizard opened for.
  const unitCoefficients = useUnitCoefficients(isReviewed ? connection : undefined);
  const nameRule = nameRuleOf(procedure);
  const isNameRefused = nameRule !== null;
  // A write-only session never measures anything, so its rail is the two phases it has.
  const phases = isWriteOnly ? PHASE_ORDER.filter((name) => name !== "measure") : PHASE_ORDER;
  const phaseIndex = phases.indexOf(PHASE_OF[step]);
  const phaseTitles = phases.map((name) => t(`iot.calibration.phase.${name}`));
  // The step the interpreter is on, which is also where the rail marks its place.
  const runningStep = capture.events.findLast((event) => event.kind === "step");
  const activeStep = capture.isRunning && runningStep?.kind === "step" ? runningStep.index : null;
  // Nothing was sent, so the whole procedure is what another pass repeats.
  const canRetryCapture =
    capture.failure !== null &&
    capturedUnit !== null &&
    !capture.isRunning &&
    !isSubmitting &&
    submitFailure === null;
  // A test run tried a draft; its fit is shown, but only a released calibration's run is approved.
  const isTestRun = run?.definitionVersionId === null;
  const isWritten = writeResults !== null;
  // A later approval replaced the calibration, so the same report is refused however often it is sent.
  const isReportRefusedForGood = isSupersededRefusal(reportError);
  // No write puts a replaced block back in force, so what became of it is told apart.
  const supersededBlocks = applied === null ? [] : supersededBlocksOf(applied, reportError);
  const replacedBlocks = replacedOnUnit(standing ?? {}, supersededBlocks);
  const replacedSince = replacedBlocks.length > 0 ? replacedInWords(replacedBlocks) : null;
  const standingInForce = withoutBlocks(standing ?? {}, supersededBlocks);
  const isNothingWritten = writeReach(standing ?? {}) === "notWritten";
  const isWriteConfirmed = Object.values(standingInForce).every((result) => result.verified);
  const mayHoldPart = mayHoldPartOfWrite(writeReach(standingInForce));
  const canWriteAgain = isWorthWritingAgain(standingInForce);
  const writableBlocks = applied === null ? {} : blocksInForce(applied);
  // What a write left stays in view, whether or not anything in force could be written now.
  const canWrite =
    isWritten ||
    (isProcedureReadable &&
      writableFamily !== null &&
      canWriteCalibration(writableFamily, writableBlocks));
  // Whatever the unit said it is goes with the run, however its device was found, so the server
  // holds it to that device and the run records which unit was on the port. A family that
  // reports none leaves the field out rather than claiming the platform's serial as the device's.
  const reportedSerial = reportedSerialOf(capture.unit);
  // The approved calibration belongs to one device, however it was named: by the page, by
  // the port or by hand at a bench. Only that device's unit may take it.
  const targetSerial = isSitting ? recordedDevice?.serialNumber : serialNumber;
  const targetName = (isSitting ? recordedDevice?.name : deviceName) ?? targetSerial;
  // Every family that can be asked for its serial was asked while its port opened.
  const isSerialAsked =
    writableFamily !== null &&
    (readsSerialOnIdentify(writableFamily) || canReadSerialOverInfo(writableFamily));
  const isUnanswered =
    connection !== undefined && connection.identity.deviceId === undefined && isSerialAsked;
  // Firmware answers INFO from a release on, which the operator is told when a unit did not.
  const isUnansweredOverInfo = isUnanswered && canReadSerialOverInfo(writableFamily);
  const writeUnit =
    connection === undefined
      ? undefined
      : identifyUnit(connection.identity.deviceId, targetSerial ?? null, family);
  const writeRefusal = refuseWrite(
    family,
    connection === undefined ? undefined : { family: connection.family, identity: writeUnit },
  );
  const isUnitUnchecked = writeUnit?.kind === "unnamed";
  const isUnitUncomparable = writeUnit?.kind === "uncomparable";
  const connectRefusal = connectRefusalOf();

  const isUnitUnsettled =
    step === "capture" && canRetryCapture && !isMovingOn && unitAfterCapture() === "unsettled";

  function updateUnitRun(changes: Partial<UnitRunState>) {
    setUnitRun((current) => ({ ...current, ...changes }));
  }

  /** The unit as its port answered; one read in its bootloader said nothing but its MAC. */
  function unitAsAnswered(): AnsweredUnit | undefined {
    if (capture.connection !== undefined) {
      return { family: capture.connection.family, identity: capture.unit };
    }
    return bootMac === undefined ? undefined : { family: undefined, identity: undefined };
  }

  function deviceOnRecord(): DeviceRead {
    if (runDeviceId === null) return { kind: "unmatched" };
    // Before what the page holds, which can be from before the operator lost the device.
    if (getOpenAPIError(deviceDetail.failureReason)?.status === 403) return { kind: "forbidden" };
    if (deviceDetail.data !== undefined) return { kind: "read", device: deviceDetail.data };
    return { kind: deviceDetail.isError ? "failed" : "reading" };
  }

  function connectRefusalOf(): UnitRefusal | null {
    if (isWriteOnly) return writeRefusal;
    return admission.kind === "refused" ? admission.refusal : null;
  }

  /**
   * The calibration's organization when the operator belongs to it. Otherwise a tray never lands
   * in a personal workspace by default: an operator with a shared organization picks one.
   */
  function sittingOrganizationOf(): SittingOrganization {
    if (pickedOrganization !== null) return { status: "chosen", id: pickedOrganization.id };
    if (myOrganizations.isError) return { status: "failed" };
    if (myOrganizations.isLoading) return { status: "loading" };

    const memberships = myOrganizations.data ?? [];
    const calibrationOrganization = memberships.find(
      (organization) => organization.id === organizationId,
    );
    if (calibrationOrganization !== undefined) {
      return { status: "chosen", id: calibrationOrganization.id };
    }
    const hasSharedOrganization = memberships.some((organization) => !organization.isPersonal);
    return hasSharedOrganization ? { status: "unchosen" } : { status: "chosen", id: undefined };
  }

  /** No dialog: the sitting's organization and the unit's name were settled at the start. */
  async function registerOnTheSpot(
    unit: { serial: string; turn: number; name: string },
    organizationId: string | undefined,
  ) {
    const { serial, name } = unit;
    updateUnitRun({ registration: { status: "registering", serial, name } });
    try {
      const device = await registerUnit.mutateAsync({
        serialNumber: serial,
        deviceType: family,
        name,
        organizationId,
      });
      settleRegistration({ status: "registered", serial, name });
      noteRegistered(device, unit.turn);
    } catch (error) {
      const refusal = describeApiError(error, t, locale);
      settleRegistration({ status: "refused", serial, name, error: refusal });
      setUnits((done) =>
        withSteps(
          done,
          unit.turn,
          { serial },
          { registered: { status: "failed", reason: { source: "platform", error: refusal } } },
        ),
      );
    }
  }

  /** Lands only while the unit it answers for is still the one in hand. */
  function settleRegistration(settled: SpotRegistration) {
    setUnitRun((current) =>
      current.registration?.serial === settled.serial
        ? { ...current, registration: settled }
        : current,
    );
  }

  function pickOrganization(id: string | undefined) {
    setPickedOrganization({ id });
  }

  function retryOrganizations() {
    void myOrganizations.refetch();
  }

  function registerSpotUnit(serial: string) {
    if (sittingOrganization.status !== "chosen") return;
    void registerOnTheSpot({ serial, turn, name: unitName }, sittingOrganization.id);
  }

  /**
   * Whether another unit holds the turn: its row names another device or, before it has one,
   * another serial, or that unit is still being registered.
   */
  function isTurnOfAnother(unitDeviceId: string | null): boolean {
    const serial = "serial" in onPort ? onPort.serial : null;
    const isOtherRegistering =
      registration?.status === "registering" && registration.serial !== serial;
    return isOtherRegistering || isRowOfAnother(turnRow, { serial, deviceId: unitDeviceId });
  }

  /**
   * The turn of the unit on the port. One swapped in after another took the turn starts the next,
   * so each keeps its own row, name and flash.
   */
  function takeTurn(unitDeviceId: string | null): number {
    if (!isTurnOfAnother(unitDeviceId)) return turn;

    const nextTurn = turn + 1;
    setTurn(nextTurn);
    updateUnitRun({ registration: null });
    prepare.resetField("name");
    sittingFlash.forget();
    return nextTurn;
  }

  // A unit is met once. A sitting prepared by then registers it at once; otherwise the operator
  // registers it, so a prefix half typed never names a device.
  const meetUnit = useEffectEvent((serial: string) => {
    if (step !== "connect" || registration?.serial === serial) return;

    updateUnitRun({ chosenDevice: null });
    const unitTurn = takeTurn(null);

    if (isPrepared) {
      const name = unitTurn === turn ? unitName : turnNameOf(prepared.prefix, unitTurn);
      void registerOnTheSpot({ serial, turn: unitTurn, name }, sittingOrganization.id);
    } else {
      updateUnitRun({ registration: { status: "waiting", serial } });
    }
  });

  useEffect(() => {
    if (spotSerial !== null && !isOrganizationsLoading) meetUnit(spotSerial);
  }, [step, spotSerial, isOrganizationsLoading]);

  /**
   * A unit named by hand counts like one its port named. It keeps the serial it reported, when
   * it reported one; otherwise its registered serial stands in.
   */
  function unitFacts(): UnitFacts {
    if (unitDevice === undefined) {
      return "serial" in onPort ? { serial: onPort.serial } : {};
    }
    return {
      serial: "serial" in onPort ? onPort.serial : unitDevice.serialNumber,
      deviceId: unitDevice.id,
      deviceName: unitDevice.name,
    };
  }

  /** A device's own page keeps no tray, so only a sitting notes a run that did not go on record. */
  function noteFailure(facts: UnitFacts, reason: StepReason) {
    if (!isSitting) return;
    setUnits((done) => withSteps(done, turn, facts, { recorded: { status: "failed", reason } }));
  }

  function noteWritten(written: StepOutcome) {
    if (!isSitting || run === null) return;
    const runId = run.id;
    setUnits((done) => withWritten(done, runId, written));
  }

  /** What a run started now is a record of: the unit, the version and the bench around it. */
  function runSubject(): Omit<CreateCalibrationRunBody, "payload"> | null {
    // A run records which device it was taken on, so a unit the fleet does not hold has
    // nowhere to be recorded.
    if (definitionId === null || started === null || !connection || runDeviceId === null) {
      return null;
    }
    return {
      deviceId: runDeviceId,
      definitionId,
      // Naming no version is what makes it a test run of the draft.
      definitionVersion: runsDraft ? undefined : started.version,
      firmwareVersion: reportedFirmware,
      reportedSerial,
      preInfo:
        configurationRead.kind === "read"
          ? { ...configurationRead.state }
          : { ...connection.identity.raw },
      instruments: rig.instruments.length > 0 ? rig.instruments : undefined,
      sittingId,
    };
  }

  async function submitRun({ request, facts }: CapturedRun) {
    updateUnitRun({ isSubmitting: true, submitFailure: null });
    try {
      const created = await createRun.mutateAsync(request);
      updateUnitRun({ run: created });
      if (isSitting) {
        setUnits((done) =>
          withRecorded(done, turn, { ...facts, runId: created.id }, recordedOutcome(created)),
        );
      }
      setStep(isSitting ? "recorded" : "review");
    } catch (error) {
      const refusal = describeApiError(error, t, locale);
      updateUnitRun({ submitFailure: { error: refusal, canSendAgain: !isRefusal(error) } });
      noteFailure(facts, { source: "platform", error: refusal });
    } finally {
      updateUnitRun({ isSubmitting: false });
    }
  }

  /** Why the unit on the port may not run a test run of the draft as given; the server refuses the same. */
  function refusalOf(definition: CalibrationDefinitionDetail): string | null {
    if (!definition.isDraft) return t("iot.calibration.connect.draftReleased");

    const isOutside =
      connection !== undefined && firmwareRangeIssue(definition, reportedFirmware) !== null;
    if (!isOutside) return null;

    const range = firmwareRangeInWords(definition, t);
    return reportedFirmware === undefined
      ? t("iot.calibration.connect.outsideDraftUnreported", { range })
      : t("iot.calibration.connect.outsideDraft", { range, firmware: reportedFirmware });
  }

  /** How much of a name the unit keeps, or undefined when the calibration writes none onto it. */
  function writtenNameLimitOf(calibrationProcedure: CaptureProcedure | undefined) {
    const isNameWritten =
      calibrationProcedure !== undefined && writesDeviceName(calibrationProcedure, isWriteOnly);
    return isNameWritten && writableFamily !== null
      ? DEVICE_NAME_MAX_LENGTH[writableFamily]
      : undefined;
  }

  /** Settled before Next, so a name the unit cannot take sends nothing to the bench at all. */
  function nameRuleOf(calibrationProcedure: CaptureProcedure | undefined) {
    const maxLength = writtenNameLimitOf(calibrationProcedure);
    return maxLength !== undefined && runDeviceId !== null
      ? deviceNameIssue(recordName, maxLength)
      : null;
  }

  /** Starts the bench on the calibration given, or asks for the instruments it needs instead. */
  function beginOn(next: RunnableCalibration, connectedRig: string) {
    if (rigSignature(next.captureProcedure) !== connectedRig) {
      updateUnitRun({ started: null, startHold: { kind: "rigChanged" } });
      setStep("connect");
      return;
    }

    // The Connect step says which rule the unit's name breaks.
    if (nameRuleOf(next.captureProcedure) !== null) {
      updateUnitRun({ started: null });
      setStep("connect");
      return;
    }

    if (step === "connect") {
      // The unit or an instrument can come off its port while the server answers.
      if (!isBenchReady) return;
      continueToCapture();
    }

    updateUnitRun({ started: next, captured: null, capturedUnit: null });
    setStep("capture");
    setStarts((count) => count + 1);
  }

  function beginOnDraft(answer: CalibrationDefinitionDetail, connectedRig: string) {
    if (refusalOf(answer) === null) beginOn(answer, connectedRig);
  }

  const beginOnDraftRef = useRef(beginOnDraft);
  beginOnDraftRef.current = beginOnDraft;

  const isLeavingRef = useRef(false);
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  // A second click reaches the confirmation while it closes, before any render knows of the first.
  const isWriteInFlightRef = useRef(false);

  /**
   * The one way into a whole procedure. It costs the operator minutes, so a test run first asks
   * whether its draft still stands: a release or an edit reaches this page no other way.
   */
  async function beginProcedure() {
    updateUnitRun({ startHold: null });
    const connectedRig = rigSignature(procedure);
    if (!runsDraft) {
      if (version !== undefined) beginOn(version, connectedRig);
      return;
    }
    if (definitionId === null) return;

    setIsAskingDraft(true);
    try {
      const answer = await askDefinition(definitionId);
      if (!isLeavingRef.current) beginOnDraftRef.current(answer, connectedRig);
    } catch (error) {
      updateUnitRun({
        startHold: { kind: "unanswered", error: describeApiError(error, t, locale) },
      });
    } finally {
      setIsAskingDraft(false);
    }
  }

  // The readings are kept whichever way the submission went: a session that reached the
  // end of the bench must never be asked to run the whole sweep again over a failed POST.
  async function startCapture() {
    const subject = runSubject();
    const facts = unitFacts();
    updateUnitRun({
      capturedUnit: { turn, facts, connectionId: connection?.id, reportedSerial },
    });
    const result = await capture.capture({ name: recordName });
    if (result.kind !== "captured" || subject === null) return;

    const request: CreateCalibrationRunBody = {
      ...subject,
      payload: result.payload,
      skippedSeries: result.skipped.length > 0 ? result.skipped : undefined,
      unitName: result.unitName,
    };
    const readings: CapturedRun = { request, facts, device: unitDevice ?? null };
    updateUnitRun({ captured: readings });
    await submitRun(readings);
  }

  const startCaptureRef = useRef(startCapture);
  startCaptureRef.current = startCapture;

  // The rig object is new on every render; the effect below holds the ref instead.
  const rigRef = useRef(rig);
  rigRef.current = rig;

  // The bench has nothing left to do once the session is on record, so its ports go back
  // without waiting for the operator to close the page.
  useEffect(() => {
    if (step !== "done") return;
    void rigRef.current.shutdownAll();
  }, [step]);

  useEffect(() => {
    if (starts === 0) return;
    void startCaptureRef.current();
  }, [starts]);

  function retrySubmit() {
    if (captured === null) return;
    void submitRun(captured);
  }

  async function approve() {
    if (!run) return;
    const calibration = await decision.approve(run.id);
    if (calibration === null) return;

    updateUnitRun({ applied: calibration });
    // An approval asked for again answers with the calibration as it stands, replaced since or not.
    setStep(calibration.supersededAt === null ? "write" : "done");
  }

  async function reject() {
    if (!run) return;
    const rejected = await decision.reject(run.id);
    if (rejected !== null) setStep("done");
  }

  /** The calibration as its device's record has it now, or as the page holds it when that is not to be had. */
  async function calibrationNow(held: DeviceCalibration): Promise<DeviceCalibration> {
    const current = await askCalibration(held.runId).catch(() => undefined);
    return current ?? held;
  }

  /** Written, yet the unit holds coefficients its device's record no longer has in force. */
  function replacedInWords(blocks: string[]): string {
    return t("iot.calibration.write.replacedSince", {
      count: blocks.length,
      blocks: formatList(locale, blocks),
    });
  }

  /** What the writes fell short of: a block in force not verified, a replaced one on the unit, or both. */
  function shortfallInWords(left: CalibrationWriteResults, superseded: string[]): string[] {
    const inForce = withoutBlocks(left, superseded);
    const isConfirmed = Object.values(inForce).every((result) => result.verified);
    const replaced = replacedOnUnit(left, superseded);
    return [
      ...(isConfirmed ? [] : [t("iot.calibration.sitting.notVerified")]),
      ...(replaced.length === 0 ? [] : [replacedInWords(replaced)]),
    ];
  }

  function writtenOutcome(shortfall: string[]): StepOutcome {
    return shortfall.length === 0
      ? { status: "done" }
      : { status: "failed", reason: { source: "bench", headline: shortfall.join(" ") } };
  }

  /** A write that reached nothing on the unit is only an attempt, and is not said to be on it. */
  function unrecordedInWords(results: CalibrationWriteResults): string {
    return writeReach(results) === "notWritten"
      ? t("iot.calibration.write.attemptUnrecorded")
      : t("iot.calibration.write.reportFailed");
  }

  function unrecordedOutcome(
    shortfall: string[],
    results: CalibrationWriteResults,
    refusal: ApiErrorText,
  ): StepOutcome {
    if (shortfall.length === 0) {
      return { status: "failed", reason: { source: "platform", error: refusal } };
    }
    const headline = [...shortfall, unrecordedInWords(results)].join(" ");
    return { status: "failed", reason: { source: "bench", headline, detail: refusal } };
  }

  /**
   * The coefficients are on the hardware by the time this can fail, so it records without writing
   * again. Answers with the calibration as the platform then has it, or null when it was refused.
   */
  async function recordWrite(
    calibration: DeviceCalibration,
    id: string,
    results: CalibrationWriteResults,
    state: Record<string, unknown> | undefined,
    serial: string | undefined,
    checked?: CalibrationRunPayload,
  ): Promise<DeviceCalibration | null> {
    const left = standingWrites(standing, results);
    updateUnitRun({ reportError: null, standing: left });
    try {
      // Matched or not: the backend holds the serial against the device and refuses another unit's.
      const answer = await reportWrite.mutateAsync({
        calibrationId: calibration.id,
        writeId: id,
        ...writeReportOf(results),
        postInfo: state,
        verification: checked,
        reportedSerial: serial,
      });
      updateUnitRun({ isReported: true, applied: answer });
      noteWritten(writtenOutcome(shortfallInWords(left, supersededBlocksOf(answer, null))));
      return answer;
    } catch (error) {
      const refusal = describeApiError(error, t, locale);
      updateUnitRun({ reportError: refusal });
      const superseded = supersededBlocksOf(calibration, refusal);
      noteWritten(unrecordedOutcome(shortfallInWords(left, superseded), results, refusal));
      return null;
    }
  }

  async function write() {
    if (!applied || writableFamily === null || isWriteInFlightRef.current) return;
    // The port can be pulled between approving and writing. Returning quietly here left an
    // enabled button that did nothing at all.
    if (!connection) {
      updateUnitRun({ writeError: t("iot.calibration.write.disconnected") });
      return;
    }

    const serial = reportedSerialOf(writeUnit);
    const id = crypto.randomUUID();
    isWriteInFlightRef.current = true;
    updateUnitRun({ isWriting: true, isReadingBeforeWrite: true, writeError: null });
    try {
      // The page may have been open since long before this click, and approvals made elsewhere.
      const current = await calibrationNow(applied);
      const hasLeft = isLeavingRef.current || isUnmountedRef.current;
      if (hasLeft) return;

      updateUnitRun({ applied: current, isReadingBeforeWrite: false });
      if (current.supersededAt !== null) {
        setStep("done");
        return;
      }
      // The write was confirmed for the unit then on the port; one plugged in since is not it.
      const isUnitGone = connectionRef.current?.id !== connection.id;
      if (isUnitGone) {
        updateUnitRun({ writeError: t("iot.calibration.write.disconnected") });
        return;
      }
      const blocks = blocksInForce(current);
      if (!canWriteCalibration(writableFamily, blocks)) return;

      updateUnitRun({ ...NOTHING_WRITTEN, writtenSerial: serial });
      const { results, postInfo: state } = await writeCalibrationBlocks(
        connection.driver,
        writableFamily,
        blocks,
      );
      updateUnitRun({ writeResults: results, writeId: id, postInfo: state });
      // Before the check starts: a check is operator-paced and the tab may not outlive it.
      const recorded = await recordWrite(current, id, results, state, serial);

      const checked = await verifyOnDevice(results);
      if (checked && recorded !== null) {
        await recordWrite(recorded, id, results, state, serial, checked);
      }
    } finally {
      isWriteInFlightRef.current = false;
      updateUnitRun({ isWriting: false, isReadingBeforeWrite: false });
    }
  }

  /** The procedure's check once something reached the device; a stop keeps what it read, and the write stands. */
  async function verifyOnDevice(
    results: CalibrationWriteResults,
  ): Promise<CalibrationRunPayload | undefined> {
    const hasCheck = (procedure?.verify?.length ?? 0) > 0;
    const wroteSomething = Object.values(results).some((result) => result.verified);
    if (!hasCheck || !wroteSomething) return undefined;

    // Both phases report through one event stream, so the check may only show it once the
    // check is what is producing it. Without this the write step listed the capture's own
    // series under "check with the new coefficients".
    updateUnitRun({ hasChecked: true });
    const outcome = await capture.verify({ name: recordName });
    const readings = readingsOf(outcome);
    updateUnitRun({ verifyOutcome: outcome, verification: readings });

    return Object.keys(readings).length > 0 ? readings : undefined;
  }

  function retryReport() {
    if (applied === null || writeResults === null || writeId === null) return;
    const checked = verification ?? undefined;
    void recordWrite(applied, writeId, writeResults, postInfo, writtenSerial, checked);
  }

  // Awaited: the teardown behind it rests the bench through the device's own driver, and a
  // close that did not wait would pull the port out from under that.
  async function closeWizard() {
    isLeavingRef.current = true;
    const notAtRest = await capture.leave();
    if (notAtRest.length > 0) {
      toast({
        title: t("iot.calibration.capture.restFailed"),
        description: <CalibrationRestFailures failures={notAtRest} />,
        variant: "destructive",
      });
    }
    onClose();
  }

  function describeFailure(): { headline: string; detail?: ApiErrorText } | null {
    const failure = capture.failure;
    if (failure === null) return null;
    switch (failure.kind) {
      case "stopped":
        return { headline: t("iot.calibration.capture.stopped") };
      case "disconnected":
        return { headline: t("iot.calibration.capture.disconnected") };
      case "noProcedure":
        return { headline: t("iot.calibration.loadError") };
      case "failed":
        return {
          headline: t("iot.calibration.capture.aborted"),
          detail: describeRowError(failure.message, failure.reason ?? null, t, locale),
        };
    }
  }

  function stepDescription(): string | undefined {
    switch (step) {
      case "choose":
        return t("iot.calibration.choose.hint");
      case "connect":
        return t("iot.calibration.connect.hint");
      case "capture":
        return t("iot.calibration.capture.hint");
      case "recorded":
        return isRunComputed
          ? t("iot.calibration.sitting.recordedHint")
          : t("iot.calibration.sitting.fitFailedHint");
      case "review":
        return isRunComputed && !isTestRun ? t("iot.calibration.review.hint") : undefined;
      case "write":
        return canWrite ? t("iot.calibration.write.hint") : undefined;
      case "done":
        return undefined;
    }
  }

  function renderCancel() {
    return (
      <Button type="button" variant="outline" onClick={() => void closeWizard()}>
        {t("iot.calibration.cta.cancel")}
      </Button>
    );
  }

  function renderClose() {
    return (
      <Button type="button" onClick={() => void closeWizard()}>
        {t("iot.calibration.done.close")}
      </Button>
    );
  }

  function versionRefusal() {
    if (runsDraft || isWriteOnly || isRouteAnswered) return null;
    return latest.error ?? (isUnitAsked ? fitting.error : null);
  }

  function renderVersionRefusal() {
    const refusal = versionRefusal();
    if (refusal === null) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <ApiErrorDetail error={describeApiError(refusal, t, locale)} />
        </AlertDescription>
      </Alert>
    );
  }

  function renderOutsideRunVersion() {
    if (outsideRunVersion === null) return null;
    const { version: runVersion, firmware } = outsideRunVersion;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t("iot.calibration.connect.outsideVersion", {
            version: runVersion.version,
            range: firmwareRangeInWords(runVersion, t),
            firmware,
          })}
        </AlertDescription>
      </Alert>
    );
  }

  /** Beside every control that starts a run: why it may not start, or why it did not. */
  function renderStartNotice() {
    if (draftRefusal !== null) {
      return (
        <Alert variant="destructive">
          <AlertDescription>{draftRefusal}</AlertDescription>
        </Alert>
      );
    }
    if (startHold === null) return null;
    if (startHold.kind === "rigChanged") {
      return (
        <Alert>
          <AlertDescription>{t("iot.calibration.connect.rigChanged")}</AlertDescription>
        </Alert>
      );
    }
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t("iot.calibration.connect.draftUnchecked")}
          <ApiErrorDetail error={startHold.error} />
        </AlertDescription>
      </Alert>
    );
  }

  /** Nothing more can be done for this unit: the session ends, or a sitting takes the next one. */
  function renderUnitOver() {
    return (
      <CalibrationWizardActions secondary={isSitting && renderMoveOn()} primary={renderClose()} />
    );
  }

  /** Another pass over the bench, which a draft that may no longer run does not get. */
  function renderRetryActions(leave: ReactNode, isUnitReading = false) {
    if (draftRefusal !== null) return renderUnitOver();
    return (
      <CalibrationWizardActions
        secondary={leave}
        primary={
          <Button
            type="button"
            onClick={() => void beginProcedure()}
            disabled={isAskingDraft || isMovingOn || isUnitReading}
          >
            {(isAskingDraft || isUnitReading) && (
              <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
            )}
            {t("iot.calibration.capture.retry")}
          </Button>
        }
      />
    );
  }

  function chooseDefinition(id: string) {
    setDefinitionId(id);
    updateUnitRun({ startHold: null });
  }

  function renderChoose() {
    return (
      <div className="space-y-4">
        <CalibrationDefinitionPicker
          definitions={definitions.data}
          isLoading={definitions.isLoading}
          isError={definitions.isError}
          selectedId={definitionId}
          onSelect={chooseDefinition}
        />
        {renderVersionRefusal()}
      </div>
    );
  }

  function renderChooseActions() {
    return (
      <CalibrationWizardActions
        secondary={renderCancel()}
        primary={
          <Button
            type="button"
            onClick={() => setStep("connect")}
            disabled={definitionId === null || !hasDefinition}
          >
            {t("iot.calibration.cta.next")}
          </Button>
        }
      />
    );
  }

  function choiceCandidates() {
    switch (onPort.kind) {
      case "partial":
        return onPort.fits;
      case "unregistered":
        return onPort.uncomparable;
      default:
        return fleet.data?.filter((device) => device.deviceType === family);
    }
  }

  function nameWithSerial(device: IotDevice): string {
    return `${resolveDeviceLabel(device, t)} (${device.serialNumber})`;
  }

  function choiceHint() {
    switch (onPort.kind) {
      case "partial":
        return t("iot.calibration.sitting.whichDevicePartHint", { reported: onPort.reported });
      case "unregistered":
        return t("iot.calibration.sitting.whichDeviceUncomparableHint", {
          count: onPort.uncomparable.length,
          device: onPort.uncomparable.map(nameWithSerial).at(0),
        });
      default:
        return t("iot.calibration.sitting.whichDeviceHint");
    }
  }

  function chooseDevice(id: string) {
    updateUnitRun({
      chosenDevice: choiceCandidates()?.find((device) => device.id === id) ?? null,
    });
  }

  function renderDeviceChoice() {
    const candidates = choiceCandidates();
    const hint = choiceHint();

    return (
      <div className="space-y-3 rounded-lg border p-4">
        <div className="space-y-1">
          <p className="text-sm font-medium">{t("iot.calibration.sitting.whichDevice")}</p>
          <p className="text-muted-foreground text-sm">{hint}</p>
        </div>
        <CalibrationDevicePicker
          devices={candidates}
          isLoading={isNamedFromFleet && fleet.isLoading}
          isError={isNamedFromFleet && fleet.isError}
          selectedId={pickedDevice?.id ?? null}
          onSelect={chooseDevice}
        />
      </div>
    );
  }

  // The new device is the run's at once; the unit's lookup catches up with it by itself.
  function noteRegistered(device: IotDevice, unitTurn: number) {
    setUnits((done) =>
      withSteps(
        done,
        unitTurn,
        { serial: device.serialNumber, deviceId: device.id, deviceName: device.name },
        { registered: { status: "done" } },
      ),
    );
    void joinGroup(device, unitTurn);
  }

  /** New units follow the organization of the tray's group; the picker stays editable. */
  function followGroupOrganization(groupOrganizationId: string | null) {
    if (groupOrganizationId === null) return;

    const personal = myOrganizations.data?.find((organization) => organization.isPersonal);
    const isPersonal = groupOrganizationId === personal?.id;
    setPickedOrganization({ id: isPersonal ? undefined : groupOrganizationId });
  }

  function pickGroup(groupId: string | null) {
    sittingGroup.pick(groupId);
    const group = sittingGroup.groups?.find((candidate) => candidate.id === groupId);
    followGroupOrganization(group?.organizationId ?? null);
  }

  async function createGroup(name: string): Promise<boolean> {
    const organization =
      sittingOrganization.status === "chosen" ? sittingOrganization.id : undefined;
    const group = await sittingGroup.createGroup(name, organization);
    if (group === null) return false;

    followGroupOrganization(group.organizationId);
    return true;
  }

  /** As soon as the sitting knows which device a unit is, so a closed tab loses no member. */
  async function joinGroup(device: SittingDevice, unitTurn: number) {
    const joined = await sittingGroup.join(device.id);
    if (joined === null) return;

    const outcome: StepOutcome =
      joined.status === "joined"
        ? { status: "done" }
        : { status: "failed", reason: { source: "platform", error: joined.error } };
    setUnits((done) =>
      withSteps(
        done,
        unitTurn,
        {
          serial: device.serialNumber,
          deviceId: device.id,
          deviceName: device.name,
          joined: outcome,
        },
        {},
      ),
    );
  }

  const meetDevice = useEffectEvent((device: string) => {
    if (isPreparing && step === "connect") takeTurn(device);
  });

  useEffect(() => {
    if (runDeviceId !== null) meetDevice(runDeviceId);
  }, [step, runDeviceId]);

  /** The unit is not measured in this sitting, and its row in the tray keeps why. */
  function noteRefusal(refusal: UnitRefusal) {
    setUnits((done) =>
      withSteps(done, turn, unitFacts(), {
        registered: turnRow?.steps.registered ?? { status: "already" },
        recorded: { status: "failed", reason: { source: "refused", refusal } },
      }),
    );
  }

  /**
   * What the port alone settles on the Connect step: a refused device's turn is over, and an
   * admitted one joins the group. A device named by hand can still be changed, so it is settled
   * when the unit moves on.
   */
  const settleUnit = useEffectEvent(() => {
    const isNamedByPort = isPreparing && step === "connect" && onPort.kind === "registered";
    if (!isNamedByPort) return;

    const { device } = onPort;
    const isSwappedIn = isTurnOfAnother(device.id);
    // Still on its port while the next turn starts, a refused unit has its row already.
    const isTurnTheirs = !isSwappedIn && !wasRefused(units, device.id, turn);
    if (turnRefusal !== null && isTurnTheirs) {
      noteRefusal(turnRefusal);
    }
    if (admission.kind === "admitted" && !isSwappedIn) {
      void joinGroup(device, turn);
    }
  });

  useEffect(() => {
    settleUnit();
  }, [step, runDeviceId, turn, admission.kind, turnRefusal?.kind]);

  /**
   * The unit's port goes to the flasher and comes back for capture, on whichever port the unit
   * answered on after its restart.
   */
  async function flashUnit(source: FlashSource, device: IotDevice) {
    const member = flashMemberOf(source, device);
    if (member === null) return;

    const unitTurn = turn;
    updateUnitRun({ isFlashedAsChosen: device.id === chosenDevice?.id, flashTarget: device });
    // On its row before its port goes out, so a unit met meanwhile takes a turn of its own.
    const facts = unitFacts();
    setUnits((done) => withSteps(done, unitTurn, facts, {}));
    void joinGroup(device, unitTurn);
    const handOver: BenchHandOver = {
      isConnected: (unitId) => unitId === source.unitId,
      close: async () => {
        await capture.releaseUnit();
      },
      // Once the wizard has closed, nothing would close a port opened again, so it stays closed.
      reopen: async (_unitId, returned) => {
        if (isUnmountedRef.current) return;
        await capture.connectPort(returned ?? source.port);
      },
      // A unit that did not come back is connected again by the operator.
      remove: () => Promise.resolve(),
    };

    const ended = await sittingFlash.flash(member, handOver);
    if (ended === null) return;

    setUnits((done) => withSteps(done, unitTurn, facts, { flashed: flashOutcome(ended) }));
  }

  /** The unit as the flash takes it, or null while no release is picked for it. */
  function flashMemberOf(source: FlashSource, device: IotDevice): GroupFlashMember | null {
    const { flashFamily, release, isDefaultPick } = sittingFlash;
    if (flashFamily === undefined || release === null) return null;

    const { unitId, port, reported, storage } = source;
    return {
      deviceId: device.id,
      serialNumber: device.serialNumber,
      family: flashFamily,
      unitId,
      unitSerial: portSerial,
      source: { kind: "serial", port },
      release: { kind: "picked", release, isDefault: isDefaultPick },
      reported,
      storage,
    };
  }

  /** The unit's port as a flash takes it: its connection's, or the one read in its bootloader. */
  function flashSourceOf(): FlashSource | null {
    if (connection?.port !== undefined) {
      return {
        unitId: connection.id,
        port: connection.port,
        ...GroupBenchFlashRun.firmwareOf(connection.identity),
      };
    }
    if (bootRead?.status === "read") {
      const { port } = bootRead;
      return { unitId: BOOT_READ_UNIT, port, reported: undefined, storage: { kind: "unknown" } };
    }
    return null;
  }

  function startFlash() {
    const source = flashSourceOf();
    if (source === null || unitDevice === undefined) return;
    void flashUnit(source, unitDevice);
  }

  /** The silent unit's port leaves the capture, and its chip is read in the bootloader. */
  async function readInBootloader() {
    const { flashFamily } = sittingFlash;
    const port =
      capture.connection?.port ?? (bootRead?.status === "refused" ? bootRead.port : undefined);
    if (flashFamily === undefined || port === undefined) return;

    const reading: BootRead = { status: "reading" };
    updateUnitRun({ bootRead: reading });
    await capture.releaseUnit();

    const read = await new SittingUnitRead(flashFamily, port).run();
    // A unit connected meanwhile is another one, which this read says nothing about.
    setUnitRun((current) =>
      current.bootRead === reading ? { ...current, bootRead: read } : current,
    );
  }

  function handleBootRead() {
    void readInBootloader();
  }

  /** What a sitting settles about the unit as it leaves Connect to be measured. */
  function continueToCapture() {
    if (unitDevice === undefined) return;
    void joinGroup(unitDevice, turn);
    noteFlashSkipped();
  }

  /** A unit measured with no flash where one was due says why on its row. */
  function noteFlashSkipped() {
    const reason = flashSkipReason();
    if (reason === null) return;

    setUnits((done) =>
      withSteps(done, turn, unitFacts(), { flashed: { status: "skipped", reason } }),
    );
  }

  function flashSkipReason(): StepReason | null {
    const isFlashDecided = turnFlashed !== undefined || sittingFlash.flashFamily === undefined;
    if (isFlashDecided || !sittingFlash.isReleasesError) return null;

    const productName = getSensorFamilyLabel(family);
    return { source: "flash", reason: { code: "RELEASES_NOT_READ", values: { productName } } };
  }

  /** A unit the operator connects is new until it says otherwise, so no read or pick carries over. */
  function connectNewUnit() {
    updateUnitRun({ bootRead: null, chosenDevice: null, isFlashedAsChosen: false });
    const isNameTaken = registeredName !== null || registration?.status === "registering";
    if (isNameTaken) prepare.resetField("name");
    capture.connect();
  }

  function chooseFlashPortAgain() {
    void sittingFlash.chooseAgain();
  }

  function renderSittingGroup() {
    return (
      <CalibrationSittingGroup
        groups={sittingGroup.groups}
        isError={sittingGroup.isGroupsError}
        onRetry={sittingGroup.retryGroups}
        picked={sittingGroup.pickedId}
        onPick={pickGroup}
        isCreating={sittingGroup.isCreating}
        canCreate={sittingOrganization.status === "chosen"}
        createError={sittingGroup.createError}
        onCreate={createGroup}
      />
    );
  }

  function renderSittingRelease() {
    return (
      <CalibrationSittingRelease
        family={family}
        eligibility={sittingFlash.eligibility}
        releases={sittingFlash.releases}
        isError={sittingFlash.isReleasesError}
        picked={sittingFlash.pickedTag}
        isDefault={sittingFlash.isDefaultPick}
        disabled={sittingFlash.isFlashing}
        onPick={sittingFlash.pickRelease}
        onRetry={sittingFlash.retryReleases}
      />
    );
  }

  function renderFlash() {
    const row = sittingFlash.row;
    if (row === null || flashTarget === null) return null;

    return (
      <div className="space-y-2">
        <ul
          aria-label={t("iot.calibration.sitting.flash.title")}
          className="rounded-lg border px-4"
        >
          <GroupBenchFlashResultRow
            label={flashTarget.name ?? flashTarget.serialNumber}
            row={row}
            isNotOnUnit={false}
            onChooseAgain={chooseFlashPortAgain}
          />
        </ul>
        {isFlashFailed && (
          <p className="text-muted-foreground text-sm">
            {t("iot.calibration.sitting.flash.failedHint")}
          </p>
        )}
      </div>
    );
  }

  /** The port cannot name a unit registered by its typed serial, so it is named by hand. */
  function carryOnWith(device: IotDevice) {
    const unitTurn = takeTurn(device.id);
    updateUnitRun({ chosenDevice: device });
    noteRegistered(device, unitTurn);
  }

  function retryDeviceRead() {
    void deviceDetail.refetch();
  }

  function renderConnect() {
    return (
      <div className="space-y-4">
        {isSitting && !isWriteOnly && (
          <CalibrationSittingPrepare
            form={prepare}
            turnName={turnName}
            organization={sittingOrganization}
            onOrganizationChange={pickOrganization}
            onRetryOrganizations={retryOrganizations}
            registeredName={registeredName}
            group={renderSittingGroup()}
            release={renderSittingRelease()}
          />
        )}
        {/* The commonest mistake in a batch is picking a unit off the wrong side of the
            table, and it is only catchable before the run rather than after it. */}
        {repeated !== undefined && (
          <Alert>
            <AlertDescription>
              {t("iot.calibration.sitting.alreadyDone", {
                unit: repeated.deviceName ?? repeated.serial,
              })}
            </AlertDescription>
          </Alert>
        )}
        <CalibrationConnectStep
          family={family}
          connection={connection}
          unit={capture.unit}
          refusal={connectRefusal}
          isWriteOnly={isWriteOnly}
          isConnecting={capture.isConnecting}
          isUnitPortHeld={isUnitPortHeld}
          error={capture.connectError}
          rig={rig}
          onConnect={connectNewUnit}
          onDisconnect={capture.disconnect}
        />
        <CalibrationStoredConfiguration
          read={configurationRead}
          onRetry={storedConfiguration.retry}
        />
        {isUnitLookupFailed && <UnitLookupFailed onRetry={retryUnitLookup} />}
        {admission.kind === "unread" && (
          <UnitLookupFailed
            message={t("iot.calibration.connect.deviceUnread")}
            onRetry={retryDeviceRead}
          />
        )}
        {isBootReadInView && <CalibrationSittingBootRead read={bootRead} onRead={handleBootRead} />}
        {(isUnitUnnamed || isUncomparableOffered) && renderDeviceChoice()}
        {isUnitHeld && (
          <p className="text-muted-foreground text-sm">
            {t("iot.calibration.sitting.awaitingOrganizations", { serial: spotSerial })}
          </p>
        )}
        {spotRegistration !== null && (
          <CalibrationSpotRegistration
            registration={spotRegistration}
            isPrepared={isPrepared}
            onRegister={registerSpotUnit}
          />
        )}
        {isRegisterOffered && (
          <CalibrationRegisterUnit
            family={family}
            unit={onPort}
            organizationId={
              sittingOrganization.status === "chosen" ? (sittingOrganization.id ?? null) : null
            }
            name={unitName}
            onRegistered={carryOnWith}
          />
        )}
        {sittingFlash.release !== null && unitDevice !== undefined && (
          <CalibrationSittingUnchecked family={family} device={unitDevice} />
        )}
        {renderFlash()}
        {renderVersionRefusal()}
        {renderStartNotice()}
        {renderOutsideRunVersion()}
        {renderNameRefusal()}
        {!runsDraft && isVersionPicked && version !== undefined && (
          <p className="text-muted-foreground text-sm">
            {t("iot.calibration.connect.runsVersion", { version: version.version })}
          </p>
        )}
      </div>
    );
  }

  /** The name is fixed where it is set, on the device page, so that is where this points. */
  function renderNameRefusal() {
    if (nameRule === null) {
      return null;
    }
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t(`iot.calibration.connect.name.${nameRule}`, { max: writtenNameMaxLength })}{" "}
          <IntentLink
            href={`/${locale}/platform/devices/${runDeviceId}`}
            className="font-medium underline underline-offset-4"
          >
            {t("iot.calibration.connect.name.openDevice")}
          </IntentLink>
        </AlertDescription>
      </Alert>
    );
  }

  function renderConnectActions() {
    const back = isProcedureChosen ? (
      renderCancel()
    ) : (
      <Button type="button" variant="outline" onClick={() => setStep("choose")}>
        {t("iot.calibration.cta.back")}
      </Button>
    );
    // The unit stays unregistered, so the sitting can only go on without it.
    const isRegistrationRefused = spotRegistration?.status === "refused";
    const isUnitReady = isBenchReady && isVersionPicked && !isNameRefused;
    // A flash needs only the unit, so the bench's other roles can be bound while it runs.
    const isUnitFlashable = admission.kind === "admitted" && !isConfigurationUnread;
    const isTurnOver =
      isRegistrationRefused || isFlashFailed || isBootRefused || turnRefusal !== null;

    return (
      <CalibrationWizardActions
        secondary={
          <>
            {back}
            {isTurnOver && renderMoveOn()}
          </>
        }
        primary={renderConnectPrimary(isUnitReady, isUnitFlashable)}
      />
    );
  }

  function renderConnectPrimary(isUnitReady: boolean, isUnitFlashable: boolean) {
    if (isWriteOnly) {
      return (
        <Button
          type="button"
          onClick={() => setStep("write")}
          disabled={!isVersionPicked || writeRefusal !== null || isNameRefused}
        >
          {t("iot.calibration.cta.next")}
        </Button>
      );
    }

    if (isFlashDue && sittingFlash.release !== null) {
      const isPortHeld = flashSourceOf() !== null;
      return (
        <Button
          type="button"
          onClick={startFlash}
          disabled={!isUnitFlashable || !isPortHeld || sittingFlash.isFlashing || isReleasesLoading}
        >
          {t("iot.calibration.sitting.flash.start", { version: sittingFlash.release.version })}
        </Button>
      );
    }

    return (
      <Button
        type="button"
        onClick={() => void beginProcedure()}
        disabled={!isUnitReady || isAskingDraft}
      >
        {isAskingDraft && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {t("iot.calibration.cta.next")}
      </Button>
    );
  }

  function renderCaptureFailure() {
    const failure = describeFailure();
    if (failure === null) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {failure.headline}
          {failure.detail !== undefined && <ApiErrorDetail error={failure.detail} />}
        </AlertDescription>
      </Alert>
    );
  }

  /** On whichever step the run leaves the operator, as a light can outlast the run that drove it. */
  function renderRestFailures() {
    const isNamed = rig.restFailures.length > 0 && !capture.isRunning;
    if (!isNamed) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t("iot.calibration.capture.restFailed")}
          <CalibrationRestFailures failures={rig.restFailures} />
        </AlertDescription>
      </Alert>
    );
  }

  function renderCapture() {
    const request = operator.pending;
    return (
      <div className="space-y-6">
        <CalibrationCaptureProgress
          events={capture.events}
          isRunning={capture.isRunning}
          isWaitingOnOperator={request !== null}
        />
        {capture.isRunning && (
          <CalibrationLiveSeries events={capture.events} procedure={procedure} />
        )}
        {request !== null && <CalibrationOperatorPrompt request={request} />}
        {isSubmitting && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("iot.calibration.capture.submitting")}
          </p>
        )}
        {renderCaptureFailure()}
        {canRetryCapture && renderStartNotice()}
        {submitFailure !== null && (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.capture.submitFailed")}
              <ApiErrorDetail error={submitFailure.error} />
            </AlertDescription>
          </Alert>
        )}
        {renderReconnectFailure()}
      </div>
    );
  }

  // A sitting can leave a unit that failed and take the next one, rather than only leaving.
  function renderFailureExits() {
    return (
      <>
        {renderCancel()}
        {isSitting && renderMoveOn()}
      </>
    );
  }

  function renderCaptureActions() {
    // Stopping is the only control while the bench is running, and it has to be there
    // throughout: a sweep with a fault in it is otherwise only escapable by leaving.
    if (capture.isRunning) {
      return (
        <CalibrationWizardActions
          primary={
            <Button type="button" variant="outline" onClick={capture.stop}>
              {t("iot.calibration.capture.stop")}
            </Button>
          }
        />
      );
    }
    if (isSubmitting) return null;

    if (submitFailure?.canSendAgain === false) return renderUnitOver();
    // The readings survived; only recording them failed, so that is all a retry repeats.
    if (submitFailure !== null) {
      return (
        <CalibrationWizardActions
          secondary={renderFailureExits()}
          primary={
            <Button type="button" onClick={retrySubmit} disabled={isMovingOn}>
              {t("iot.calibration.capture.retrySubmit")}
            </Button>
          }
        />
      );
    }
    if (!canRetryCapture) return null;

    const unit = unitAfterCapture();
    // Its port is let go on the way to the next unit, which is no cable to plug back in.
    const isUnplugged = unit === "gone" && !isMovingOn && draftRefusal === null;
    return isUnplugged ? (
      <CalibrationWizardActions secondary={renderFailureExits()} primary={renderReconnect()} />
    ) : (
      renderRetryActions(renderFailureExits(), unit === "reading")
    );
  }

  /** What the run on record holds: its fit, or why there is none. */
  function renderRun() {
    if (!run || !payload) return null;
    return (
      <>
        <CalibrationReview
          run={run}
          payload={payload}
          active={active.data ?? null}
          outputSchema={outputSchema}
          unitCoefficients={unitCoefficients}
        />
        {!isRunComputed && renderStartNotice()}
      </>
    );
  }

  function renderReview() {
    const notJoined = unitsNotJoined(units);
    return (
      <div className="space-y-4">
        {notJoined.length > 0 && (
          <CalibrationSittingNotJoined
            units={notJoined}
            groupName={sittingGroup.picked?.name ?? null}
          />
        )}
        {renderRun()}
      </div>
    );
  }

  function renderReviewActions() {
    if (!run) return null;
    if (!isRunComputed) {
      return renderRetryActions(
        <Button type="button" variant="outline" onClick={() => void closeWizard()}>
          {t("iot.calibration.done.close")}
        </Button>,
      );
    }
    return (
      <CalibrationWizardActions
        secondary={
          <Button
            type="button"
            variant="outline"
            onClick={() => void reject()}
            disabled={decision.isDeciding}
          >
            {decision.isRejecting && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
            {t("iot.calibration.review.reject")}
          </Button>
        }
        primary={renderApprove()}
      />
    );
  }

  function renderApprove() {
    if (isTestRun) {
      return <p className="text-muted-foreground text-sm">{t("iot.calibration.review.testRun")}</p>;
    }
    return (
      <Button type="button" onClick={() => void approve()} disabled={decision.isDeciding}>
        {decision.isApproving && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {t("iot.calibration.review.approve")}
      </Button>
    );
  }

  function renderWrite() {
    if (!applied) return null;
    const leftOut = supersededBlocks.filter((name) => !replacedBlocks.includes(name));
    const isCheckFailure = verifyOutcome !== null && verifyOutcome.kind !== "captured";
    return (
      <div className="space-y-6">
        {operator.pending !== null && <CalibrationOperatorPrompt request={operator.pending} />}
        <CalibrationWriteStep
          applied={applied}
          canWrite={canWrite}
          results={writeResults}
          mayHoldPart={mayHoldPart}
          canWriteAgain={canWriteAgain}
          error={writeError}
          reportFailure={
            reportError === null || writeResults === null
              ? null
              : { headline: unrecordedInWords(writeResults), detail: reportError }
          }
          replacedSince={replacedSince}
          leftOut={leftOut}
          // A write that stopped on the pulled cable has said so already.
          isDisconnected={connection === undefined && writeError === null}
          registeredSerial={targetSerial}
          unit={writeUnit}
          refusal={writeRefusal}
          isSerialUnanswered={isUnanswered}
          namesSerialFirmware={isUnansweredOverInfo}
          verifyEvents={hasChecked ? capture.events : []}
          isVerifying={hasChecked && capture.isRunning}
          verification={verification}
          verificationError={isCheckFailure ? (describeFailure()?.headline ?? null) : null}
        />
        {renderReconnectFailure()}
        {targetName !== undefined && targetSerial !== undefined && (
          <CalibrationWriteConfirmDialog
            open={isConfirmOpen}
            onOpenChange={setConfirmOpen}
            deviceName={targetName}
            serial={targetSerial}
            unchecked={uncheckedReason()}
            onConfirm={confirmWrite}
          />
        )}
      </div>
    );
  }

  function uncheckedReason(): UncheckedReason | undefined {
    if (writableFamily === null) return undefined;
    if (isUnanswered) return { reason: "unanswered", namesSerialFirmware: isUnansweredOverInfo };
    if (isUnitUncomparable) return { reason: "uncomparable" };
    if (isUnitUnchecked) {
      return { reason: "unreadable", family: getSensorFamilyLabel(writableFamily) };
    }
    return undefined;
  }

  function setConfirmOpen(isOpen: boolean) {
    updateUnitRun({ isConfirmOpen: isOpen });
  }

  function confirmWrite() {
    setConfirmOpen(false);
    void write();
  }

  function renderWriteAction() {
    return (
      <Button type="button" onClick={() => setConfirmOpen(true)} disabled={isWriting}>
        {isWriting && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {isWriting ? t("iot.calibration.write.writing") : t("iot.calibration.write.action")}
      </Button>
    );
  }

  // Nothing may write to another unit; the way on is to swap it, then Reconnect.
  function renderSwapUnit() {
    return (
      <Button type="button" variant="outline" onClick={capture.disconnect}>
        {t("iot.calibration.connect.disconnect")}
      </Button>
    );
  }

  function renderReconnect() {
    return (
      <Button type="button" onClick={capture.connect} disabled={capture.isConnecting}>
        {capture.isConnecting && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {t("iot.calibration.write.reconnect")}
      </Button>
    );
  }

  /** Last on the step, over Reconnect. Every attempt clears the reason of the one before it. */
  function renderReconnectFailure() {
    if (connection !== undefined || capture.connectError === null) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>{capture.connectError}</AlertDescription>
      </Alert>
    );
  }

  /** Sends the same coefficients again, to the same unit once it answers. */
  function renderWriteAgain() {
    if (connection === undefined) return renderReconnect();
    if (writeRefusal !== null) return renderSwapUnit();
    return (
      <Button type="button" variant="outline" onClick={() => setConfirmOpen(true)}>
        {t("iot.calibration.write.again")}
      </Button>
    );
  }

  function renderWriteActions() {
    if (!canWrite) {
      return (
        <CalibrationWizardActions
          primary={
            <Button type="button" variant="outline" onClick={() => setStep("done")}>
              {t("iot.calibration.write.skip")}
            </Button>
          }
        />
      );
    }
    if (capture.isRunning) {
      return (
        <CalibrationWizardActions
          primary={
            <Button type="button" variant="outline" onClick={capture.stop}>
              {t("iot.calibration.capture.stop")}
            </Button>
          }
        />
      );
    }
    // The coefficients are on the hardware and only the record is missing; writing again
    // would put them there twice to fix a failure that never involved the device.
    if (isWritten && reportError !== null) {
      return (
        <CalibrationWizardActions
          secondary={
            <Button type="button" variant="outline" onClick={() => setStep("done")}>
              {t("iot.calibration.write.finishUnrecorded")}
            </Button>
          }
          primary={
            !isReportRefusedForGood && (
              <Button type="button" onClick={retryReport} disabled={reportWrite.isPending}>
                {reportWrite.isPending && (
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                )}
                {t("iot.calibration.write.retryReport")}
              </Button>
            )
          }
        />
      );
    }
    const isWriteAhead = !isWritten || isReadingBeforeWrite;
    if (isWriteAhead) {
      // A pulled cable between approving and writing is recoverable here rather than by
      // starting the session again.
      if (connection === undefined) {
        return <CalibrationWizardActions secondary={renderCancel()} primary={renderReconnect()} />;
      }
      // Approving already put the coefficients in force on record; writing them is a separate
      // choice, and an operator may leave the hardware for later. A session opened only to write
      // is cancelled instead, which claims nothing about the device.
      const canSkipWrite = !isWriteOnly;
      return (
        <CalibrationWizardActions
          secondary={
            canSkipWrite ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep("done")}
                disabled={isWriting}
              >
                {t("iot.calibration.write.skip")}
              </Button>
            ) : (
              renderCancel()
            )
          }
          primary={writeRefusal !== null ? renderSwapUnit() : renderWriteAction()}
        />
      );
    }
    // A retried report clears its error while it runs; Done would read its outcome before it settles.
    const isRecording = isWriting || reportWrite.isPending;
    return (
      <CalibrationWizardActions
        secondary={canWriteAgain && !isRecording && renderWriteAgain()}
        primary={
          <Button type="button" onClick={() => setStep("done")} disabled={isRecording}>
            {t("iot.calibration.done.close")}
          </Button>
        }
      />
    );
  }

  /** What the session actually left behind, which is not always what it set out to do. */
  function outcomeOfSession() {
    if (applied === null) return "rejected";
    const isSuperseded = applied.supersededAt !== null || isReportRefusedForGood;
    if (isSuperseded && replacedSince === null) return "superseded";
    if (!isWritten) return canWrite ? "notWritten" : "recordOnly";
    if (isNothingWritten) return "notWritten";
    if (!isReported) return "unrecorded";
    if (!isWriteConfirmed) return "unconfirmed";
    return replacedSince === null ? "confirmed" : "replaced";
  }

  // At a bench the run belongs to a device the operator never opened; on the device's own
  // page it is already where the run is kept, so there is nothing to point at. The link
  // follows the recorded run, not whatever unit is on the port by now.
  function renderWhereKept() {
    if (!isSitting || run === null) {
      return null;
    }
    return (
      <p className="text-muted-foreground text-sm">
        {t("iot.calibration.done.keptOnDevice")}{" "}
        <IntentLink
          href={`/${locale}/platform/devices/${run.deviceId}/calibration`}
          className="text-foreground font-medium underline-offset-4 hover:underline"
        >
          {t("iot.calibration.done.openDevice")}
        </IntentLink>
      </p>
    );
  }

  function renderDone() {
    const outcome = outcomeOfSession();
    const hint = {
      rejected: t("iot.calibration.done.rejectedHint"),
      // What became of the replaced blocks is said below, whatever the outcome.
      replaced: null,
      superseded: t("iot.calibration.done.supersededHint"),
      recordOnly: t("iot.calibration.done.recordOnlyHint"),
      notWritten: t("iot.calibration.done.notWrittenHint"),
      unrecorded: isReportRefusedForGood
        ? t("iot.calibration.write.reportFailed")
        : t("iot.calibration.done.notRecordedHint"),
      confirmed: t("iot.calibration.done.writtenHint"),
      unconfirmed: t("iot.calibration.done.unconfirmedHint"),
    }[outcome];
    const Glyph = {
      rejected: CircleDashed,
      replaced: TriangleAlert,
      superseded: CircleDashed,
      recordOnly: CircleDashed,
      notWritten: CircleDashed,
      unrecorded: TriangleAlert,
      confirmed: CheckCircle2,
      unconfirmed: TriangleAlert,
    }[outcome];
    const isAlarming =
      outcome === "replaced" || outcome === "unrecorded" || outcome === "unconfirmed";

    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <Glyph
            className={cn(
              "mt-0.5 size-5 shrink-0",
              outcome === "confirmed" && "text-status-active",
              isAlarming && "text-destructive",
              !isAlarming && outcome !== "confirmed" && "text-muted-foreground",
            )}
            aria-hidden
          />
          <div className="space-y-2 text-sm">
            {hint !== null && <p>{hint}</p>}
            {mayHoldPart && <p>{t("iot.calibration.write.partial")}</p>}
            {replacedSince !== null && <p>{replacedSince}</p>}
          </div>
        </div>
        {renderWhereKept()}
        <CalibrationDoneSummary
          payload={payload}
          applied={applied}
          results={standing}
          isReported={isReported}
        />
      </div>
    );
  }

  function renderDoneActions() {
    return <CalibrationWizardActions primary={renderClose()} />;
  }

  /** Nothing is decided here: a batch is measured first and reviewed together. */
  function renderRecorded() {
    const unit = turnRow?.deviceName ?? turnRow?.serial ?? "";

    return (
      <div className="space-y-3">
        <p className="text-sm">
          {isRunComputed
            ? t("iot.calibration.sitting.recorded", { unit })
            : t("iot.calibration.sitting.fitFailed", { unit })}
        </p>
        {!isRunComputed && renderRun()}
        <p className="text-muted-foreground text-sm">
          {t("iot.calibration.sitting.rigStaysBound")}
        </p>
      </div>
    );
  }

  /** The rig, procedure and tally outlive a unit; carrying anything else over misattributes its write. */
  function forgetUnit() {
    setUnitRun(INITIAL_UNIT_RUN);
    sittingFlash.forget();
    prepare.resetField("name");
  }

  /**
   * The rig stays bound; only the hardware in the operator's hands changes. The turn stays with
   * its unit until the port has closed, so the step goes on naming it.
   */
  async function nextUnit() {
    setIsMovingOn(true);
    // The next unit on the same firmware is the same question, which nothing else would ask again.
    if (isPickedByRoute) void fitting.refetch();
    await capture.releaseUnit();

    forgetUnit();
    setTurn((current) => current + 1);
    setStep("connect");
    setIsMovingOn(false);
  }

  function unitAfterCapture(): UnitAfterCapture {
    if (connection === undefined) return "gone";
    if (connection.id === capturedUnit?.connectionId) return "same";

    const isSameSerial =
      reportedSerial !== undefined && reportedSerial === capturedUnit?.reportedSerial;
    if (!isSameSerial) return "unsettled";
    if (admission.kind === "admitted" && !isConfigurationUnread) return "same";

    const isLookedUp = !isSitting || onPort.kind !== "unchecked";
    const isReading =
      !isLookedUp || admission.kind === "reading" || configurationRead.kind === "reading";
    return isReading ? "reading" : "unsettled";
  }

  /** On the row of the unit that was measured, whatever its port says of it by now. */
  function noteCaptureFailure() {
    const failure = describeFailure();
    // A capture failure outlives its unit, so a turn that never reached capture failed nothing there.
    const isOfThisTurn = capturedUnit?.turn === turn;
    if (failure === null || !isOfThisTurn) return;

    noteFailure(capturedUnit.facts, { source: "bench", ...failure });
  }

  // The Connect step tells which unit it is and whether it may be measured, and gives a tray's
  // other unit a turn of its own.
  const settleOnConnect = useEffectEvent(() => {
    noteCaptureFailure();
    forgetUnit();
    setStep("connect");
  });

  useEffect(() => {
    if (isUnitUnsettled) settleOnConnect();
  }, [isUnitUnsettled]);

  /** A unit that failed its turn keeps its row and reason; the sitting goes on to the next one. */
  function moveOn() {
    noteCaptureFailure();
    if (turnRefusal !== null) {
      noteRefusal(turnRefusal);
    }
    void nextUnit();
  }

  function renderMoveOn() {
    return (
      <Button type="button" variant="outline" onClick={moveOn} disabled={isMovingOn}>
        {t("iot.calibration.sitting.nextUnit")}
      </Button>
    );
  }

  function renderOpenReview() {
    return (
      <Button
        type="button"
        variant="outline"
        onClick={() => setStep("review")}
        disabled={isMovingOn}
      >
        {t("iot.calibration.sitting.review", { count: recordedCount })}
      </Button>
    );
  }

  function renderRecordedActions() {
    // A run without a fit is not done, so the unit still on the bench is measured again first.
    if (!isRunComputed) {
      return renderRetryActions(
        <>
          {recordedCount > 0 ? renderOpenReview() : renderCancel()}
          {renderMoveOn()}
        </>,
      );
    }
    return (
      <CalibrationWizardActions
        secondary={renderOpenReview()}
        primary={
          <Button type="button" onClick={() => void nextUnit()} disabled={isMovingOn}>
            {t("iot.calibration.sitting.nextUnit")}
          </Button>
        }
      />
    );
  }

  function renderStep() {
    switch (step) {
      case "choose":
        return renderChoose();
      case "connect":
        return renderConnect();
      case "capture":
        return renderCapture();
      case "recorded":
        return renderRecorded();
      case "review":
        return renderReview();
      case "write":
        return renderWrite();
      case "done":
        return renderDone();
    }
  }

  function renderActions() {
    switch (step) {
      case "choose":
        return renderChooseActions();
      case "connect":
        return renderConnectActions();
      case "capture":
        return renderCaptureActions();
      case "recorded":
        return renderRecordedActions();
      case "review":
        return renderReviewActions();
      case "write":
        return renderWriteActions();
      case "done":
        return renderDoneActions();
    }
  }

  // The platform's detail grid: the step's work on the left, the session itself on the right.
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0 space-y-6">
        {/* Over the work it describes rather than over the whole page: across the rail as
            well, three circles sat at the ends of very long connectors. Three short phase
            names also fit a phone where six step names did not, and three unlabelled
            circles tell an operator nothing. */}
        <WizardStepIndicator
          steps={phaseTitles}
          currentIndex={phaseIndex}
          detail={isMobile ? undefined : t(`iot.calibration.steps.${step}`)}
        />
        {isProcedureRefused && (
          <Alert variant="destructive">
            <AlertDescription>{t("iot.calibration.write.procedureUnreadable")}</AlertDescription>
          </Alert>
        )}
        {renderRestFailures()}
        <PanelCard title={t(`iot.calibration.steps.${step}`)} description={stepDescription()}>
          {renderStep()}
        </PanelCard>
        {renderActions()}
      </div>

      {/* The rail is the session, and by Done the session is over: its ports are released,
          so it would show a bench of idle circles beside a summary saying all went well.
          The column stays so the card does not jump width at the last step. */}
      <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
        {step !== "done" && (
          <CalibrationSessionRail
            units={units}
            family={family}
            procedure={procedure}
            connection={connection}
            unit={capture.unit}
            isUnitRefused={connectRefusal !== null}
            roles={rig.roles}
            activeStep={activeStep}
            isComplete={payload !== null && !capture.isRunning}
            isRunning={capture.isRunning}
          />
        )}
      </div>
    </div>
  );
}
