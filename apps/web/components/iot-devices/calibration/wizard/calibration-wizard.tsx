"use client";

import { CalibrationDevicePicker } from "@/components/calibrations/calibration-device-picker";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { UnitLookupFailed } from "@/components/iot-devices/unit-lookup-failed";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { useAmbitStoredConfiguration } from "@/hooks/iot/useAmbitStoredConfiguration/useAmbitStoredConfiguration";
import { useApproveCalibrationRun } from "@/hooks/iot/useApproveCalibrationRun/useApproveCalibrationRun";
import type { PhaseResult } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import {
  identifyUnit,
  reportedSerialOf,
  useCalibrationCapture,
} from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { useCalibrationDefinitionVersion } from "@/hooks/iot/useCalibrationDefinitionVersion/useCalibrationDefinitionVersion";
import { useCalibrationDefinitions } from "@/hooks/iot/useCalibrationDefinitions/useCalibrationDefinitions";
import { useCalibrationVersionForFirmware } from "@/hooks/iot/useCalibrationVersionForFirmware/useCalibrationVersionForFirmware";
import { useCreateCalibrationRun } from "@/hooks/iot/useCreateCalibrationRun/useCreateCalibrationRun";
import { useIotDevices } from "@/hooks/iot/useIotDevices/useIotDevices";
import { useRejectCalibrationRun } from "@/hooks/iot/useRejectCalibrationRun/useRejectCalibrationRun";
import { useReportDeviceCalibrationWrite } from "@/hooks/iot/useReportDeviceCalibrationWrite/useReportDeviceCalibrationWrite";
import { useUnitCoefficients } from "@/hooks/iot/useUnitCoefficients/useUnitCoefficients";
import { useUnitOnPort } from "@/hooks/iot/useUnitOnPort/useUnitOnPort";
import { useLocale } from "@/hooks/useLocale";
import type { ApiErrorText } from "@/util/apiError";
import {
  describeApiError,
  describeOutputSchemaChecks,
  firmwareRangeInWords,
} from "@/util/apiError";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { CheckCircle2, CircleDashed, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type {
  CalibrationFamily,
  CalibrationRun,
  CalibrationRunPayload,
  DeviceCalibration,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  firmwareRangeIssue,
  zReportedFirmwareVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import type { CalibrationWriteResults, CommandResult, IDeviceDriver } from "@repo/iot";
import {
  AMBIT_COMMANDS,
  AmbitDriver,
  canReadSerialOverInfo,
  canWriteCalibration,
  isSensorFamily,
  readSerialOverInfo,
  readsSerialOnIdentify,
  writeCalibrationBlocks,
} from "@repo/iot";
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
import { CalibrationReview } from "./calibration-review";
import { CalibrationSessionRail } from "./calibration-session-rail";
import { CalibrationStoredConfiguration } from "./calibration-stored-configuration";
import { CalibrationWizardActions } from "./calibration-wizard-actions";
import type { UncheckedReason } from "./calibration-write-confirm-dialog";
import { CalibrationWriteConfirmDialog } from "./calibration-write-confirm-dialog";
import type { SerialAsk } from "./calibration-write-step";
import { CalibrationWriteStep } from "./calibration-write-step";
import type { SessionUnit } from "./session-unit";
import { unitAlreadyDone } from "./session-unit";
import { mayBeUncomparableDevice } from "./unit-on-port";
import { writeReportOf } from "./write-report";

type WizardStep = "choose" | "connect" | "capture" | "recorded" | "review" | "write" | "done";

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
  /** What the operator calls this device, named back to them before a write. */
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

/**
 * A device that does not answer leaves postInfo out rather than failing a write that succeeded.
 * An Ambit's state comes from the restart the write's readback already spent. One that failed
 * is not tried again, and only a write that reached no readback restarts the unit for it.
 */
async function readPostWriteInfo(
  driver: IDeviceDriver,
  readbackRestart: CommandResult<unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  try {
    if (driver instanceof AmbitDriver) {
      if (readbackRestart === undefined) {
        return { ...(await driver.readDeviceState()) };
      }
      if (!readbackRestart.success || typeof readbackRestart.data !== "string") {
        return undefined;
      }
      return { ...(await driver.readDeviceState(readbackRestart.data)) };
    }
    if (!driver.getDeviceIdentity) return undefined;
    const identity = await driver.getDeviceIdentity();
    return { ...identity.raw };
  } catch {
    return undefined;
  }
}

/** Whatever the phase read, whether it finished or was cut short. */
function readingsOf(result: PhaseResult): CalibrationRunPayload {
  if (result.kind === "captured") return result.payload;
  return "partial" in result ? result.partial : {};
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  const [payload, setPayload] = useState<CalibrationRunPayload | null>(null);
  const [skipped, setSkipped] = useState<SkippedSeriesList>([]);
  const [submitError, setSubmitError] = useState<ApiErrorText | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [run, setRun] = useState<CalibrationRun | null>(null);
  const [applied, setApplied] = useState<DeviceCalibration | null>(
    writeSession?.calibration ?? null,
  );
  const [writeResults, setWriteResults] = useState<CalibrationWriteResults | null>(null);
  // Names the write to the unit, so every report of it, a retry included, is logged once.
  const [writeId, setWriteId] = useState<string | null>(null);
  const [postInfo, setPostInfo] = useState<Record<string, unknown> | undefined>(undefined);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [isWriting, setIsWriting] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  // The unit that took the write, so a retried report names it and not the unit on the port now.
  const [writtenSerial, setWrittenSerial] = useState<string | undefined>(undefined);
  // What a unit whose handshake named no serial answered when asked, per connection.
  const [askedSerial, setAskedSerial] = useState<{
    connectionId: string;
    serial: string | undefined;
  } | null>(null);
  const [reportError, setReportError] = useState<ApiErrorText | null>(null);
  const [isReported, setIsReported] = useState(false);
  const [verification, setVerification] = useState<CalibrationRunPayload | null>(null);
  const [verifyOutcome, setVerifyOutcome] = useState<PhaseResult | null>(null);
  const [hasChecked, setHasChecked] = useState(false);
  const [units, setUnits] = useState<SessionUnit[]>([]);
  // An Ambit's MAC is only in its boot dump, which costs a reboot, so that family is named
  // by the operator rather than by the port.
  const [chosenDeviceId, setChosenDeviceId] = useState<string | null>(null);
  // What the version was last asked for. A unit taken off the port leaves it, so a sitting
  // keeps its rig from one unit to the next on the same firmware.
  const [askedFirmware, setAskedFirmware] = useState<string | undefined>(undefined);
  // The readings belong to the version whose procedure took them, whatever shows by the time
  // they are recorded. A draft's run names none and is a test run.
  const runVersionRef = useRef<number | undefined>(undefined);

  // A draft is never offered on a device; it runs as a test run from its own page.
  const definitions = useCalibrationDefinitions(family, { releasedOnly: true });
  const draft = useCalibrationDefinition(runsDraft ? definitionId : null);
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
  const procedure = runsDraft ? draft.data?.captureProcedure : version?.captureProcedure;
  const outputSchema = runsDraft ? draft.data?.outputSchema : version?.outputSchema;
  const capture = useCalibrationCapture(procedure, family, serialNumber ?? null);
  // A write-only session creates no run, so there is no state before it to record.
  const storedConfiguration = useAmbitStoredConfiguration(capture.connection?.driver, !isWriteOnly);

  // Nobody named a device, so this is a bench working through whatever is put on it.
  const isSitting = deviceId === undefined;
  // Every run of the sitting carries it, so the calibration is put up for approval once.
  const [sittingId] = useState(() => (isSitting ? crypto.randomUUID() : undefined));
  // Told which device, or left to find out. A bench looks the unit up by the family and serial
  // it reported; the fleet is what the operator names a unit from when it reports none.
  const fleet = useIotDevices({ enabled: isSitting });
  // A connected unit whose identity carries no serial reported an empty one.
  const portSerial =
    capture.connection === undefined ? undefined : (capture.connection.identity.deviceId ?? "");
  const { unit: onPort, retry: retryUnitLookup } = useUnitOnPort(portSerial, family, {
    enabled: isSitting,
  });
  const resolved = onPort.kind === "registered" ? onPort.device.id : null;
  // One device whose address holds a MultispeQ's four bytes is offered ready to confirm with
  // Next; the bytes alone never decide.
  const soleFit = onPort.kind === "partial" && onPort.fits.length === 1 ? onPort.fits[0].id : null;
  const pickedDeviceId = chosenDeviceId ?? soleFit;
  const runDeviceId = deviceId ?? resolved ?? pickedDeviceId;
  /** The port said nothing that names it, so the operator names it from the fleet. */
  const isUnitUnnamed =
    isSitting &&
    capture.connection !== undefined &&
    (onPort.kind === "unnamed" || onPort.kind === "partial");
  // A unit the lookup missed may be a device registered under a serial it cannot be held
  // against, which the operator names by hand.
  const isUncomparableOffered = isSitting && mayBeUncomparableDevice(onPort);
  // Only a bench that measures registers a unit; a write's device is already on record.
  const isRegisterInView = isSitting && !isWriteOnly && capture.connection?.family === family;
  const isUnitLookupFailed = isSitting && onPort.kind === "failed";
  // The device this unit is recorded against, however it was named: by its port or by hand.
  const unitDevice = isSitting
    ? fleet.data?.find((device) => device.id === runDeviceId)
    : undefined;
  const repeated = unitDevice === undefined ? undefined : unitAlreadyDone(units, unitDevice.id);
  const active = useActiveDeviceCalibration(runDeviceId);
  const { operator, rig } = capture;
  const createRun = useCreateCalibrationRun();
  const approveRun = useApproveCalibrationRun();
  const rejectRun = useRejectCalibrationRun();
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
  // A version the contract would refuse is left out rather than failing the submission.
  const parsedFirmware =
    connection?.identity.firmwareVersion === undefined
      ? undefined
      : zReportedFirmwareVersion.safeParse(connection.identity.firmwareVersion);
  const reportedFirmware = parsedFirmware?.success === true ? parsedFirmware.data : undefined;
  const isFirmwareAsked = askedFirmware !== undefined;
  // The version shown was picked for the unit on the port, not for the one before it.
  const isRouteAnswered =
    connection !== undefined &&
    askedFirmware === reportedFirmware &&
    (isFirmwareAsked ? fitting.isSuccess && !fitting.isPlaceholderData : latest.isSuccess);
  // A write holds the unit to its run's version. One that reports no firmware goes ahead, as the
  // version route lets it.
  const outsideRunVersion =
    isWriteOnly &&
    version !== undefined &&
    reportedFirmware !== undefined &&
    firmwareRangeIssue(version, reportedFirmware) !== null
      ? { version, firmware: reportedFirmware }
      : null;
  const isRunVersionHeld =
    connection !== undefined && recorded.isSuccess && outsideRunVersion === null;
  const isVersionPicked = isWriteOnly ? isRunVersionHeld : runsDraft || isRouteAnswered;

  useEffect(() => {
    if (connection === undefined) return;
    setAskedFirmware(reportedFirmware);
  }, [connection, reportedFirmware]);

  // The device package drives fewer families than the platform registers, so writing back is offered only where a driver exists.
  const writableFamily = isSensorFamily(family) ? family : null;
  // A write-only session and a sitting never reach a Review, so they do not ask the unit.
  const isReviewed = !isWriteOnly && !isSitting;
  // Asked as the family it identified as, which can differ from the one the wizard opened for.
  const unitCoefficients = useUnitCoefficients(isReviewed ? connection : undefined);
  // A write-only session never measures anything, so its rail is the two phases it has.
  const phases = isWriteOnly ? PHASE_ORDER.filter((name) => name !== "measure") : PHASE_ORDER;
  const phaseIndex = phases.indexOf(PHASE_OF[step]);
  const phaseTitles = phases.map((name) => t(`iot.calibration.phase.${name}`));
  // The step the interpreter is on, which is also where the rail marks its place.
  const runningStep = capture.events.findLast((event) => event.kind === "step");
  const activeStep = capture.isRunning && runningStep?.kind === "step" ? runningStep.index : null;
  const isRunComputed = run?.status === "computed";
  // A test run tried a draft; its fit is shown, but only a released calibration's run is approved.
  const isTestRun = run?.definitionVersionId === null;
  const isDeciding = approveRun.isPending || rejectRun.isPending;
  const isWritten = writeResults !== null;
  // A later approval replaced the calibration, so the same report is refused however often it is sent.
  const isReportRefusedForGood =
    reportError?.kind === "reason" && reportError.code === "CALIBRATION_SUPERSEDED";
  const canWrite =
    applied !== null &&
    isProcedureReadable &&
    writableFamily !== null &&
    canWriteCalibration(writableFamily, applied.blocks);
  // Whatever the unit said it is goes with the run, however its device was found, so the server
  // holds it to that device and the run records which unit was on the port. A family that
  // reports none leaves the field out rather than claiming the platform's serial as the device's.
  const reportedSerial = reportedSerialOf(capture.unit);
  // The approved calibration belongs to one device, however it was named: by the page, by
  // the port or by hand at a bench. Only that device's unit may take it.
  const appliedDevice = isSitting
    ? fleet.data?.find((device) => device.id === applied?.deviceId)
    : undefined;
  const targetSerial = isSitting ? appliedDevice?.serialNumber : serialNumber;
  const targetName = (isSitting ? appliedDevice?.name : deviceName) ?? targetSerial;
  // A family that names no serial when its port opens but answers INFO is asked once a write
  // is in view, and nothing is written until it has answered.
  const askConnection =
    applied !== null &&
    connection !== undefined &&
    connection.identity.deviceId === undefined &&
    writableFamily !== null &&
    canReadSerialOverInfo(writableFamily)
      ? connection
      : undefined;
  const isAnswered = askedSerial !== null && askedSerial.connectionId === connection?.id;
  const isAskingSerial = askConnection !== undefined && !isAnswered;
  // A family asked for its serial while its port opened has already had its answer.
  const isUnansweredOnConnect =
    connection !== undefined &&
    connection.identity.deviceId === undefined &&
    writableFamily !== null &&
    readsSerialOnIdentify(writableFamily);
  // Firmware answers INFO from a release on, which the operator is told when a unit did not.
  const isUnansweredOverInfo =
    askConnection !== undefined && isAnswered && askedSerial.serial === undefined;
  const isUnanswered = isUnansweredOnConnect || isUnansweredOverInfo;
  const unitSerial = connection?.identity.deviceId ?? (isAnswered ? askedSerial.serial : undefined);
  const writeUnit =
    connection === undefined ? undefined : identifyUnit(unitSerial, targetSerial ?? null, family);
  const isWrongUnit = writeUnit?.kind === "mismatch";
  const isUnitUnchecked = writeUnit?.kind === "unnamed";
  const isUnitUncomparable = writeUnit?.kind === "uncomparable";
  const serialAsk: SerialAsk | undefined = isAskingSerial
    ? "asking"
    : isUnanswered
      ? "unanswered"
      : undefined;
  // Nothing is said about the unit in a session opened to write until it has been asked.
  const connectUnit = isWriteOnly ? (isAskingSerial ? undefined : writeUnit) : capture.unit;

  useEffect(() => {
    if (askConnection === undefined || isAnswered || writableFamily === null) return;
    const { id, driver } = askConnection;
    void readSerialOverInfo(driver, writableFamily)
      .catch(() => undefined)
      .then((serial) => setAskedSerial({ connectionId: id, serial }));
  }, [askConnection, isAnswered, writableFamily]);

  async function submitRun(readings: CalibrationRunPayload, notRun: SkippedSeriesList) {
    // A run records which device it was taken on, so a unit the fleet does not hold has
    // nowhere to be recorded and the bench says so rather than posting it somewhere.
    if (definitionId === null || !connection || runDeviceId === null) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createRun.mutateAsync({
        deviceId: runDeviceId,
        definitionId,
        definitionVersion: runVersionRef.current,
        payload: readings,
        skippedSeries: notRun.length > 0 ? notRun : undefined,
        firmwareVersion: reportedFirmware,
        reportedSerial,
        preInfo:
          configurationRead.kind === "read"
            ? { ...configurationRead.state }
            : { ...connection.identity.raw },
        instruments: rig.instruments.length > 0 ? rig.instruments : undefined,
        sittingId,
      });
      setRun(created);
      // A unit named by hand counts like one its port named. It keeps the serial it reported,
      // when it reported one; otherwise its registered serial stands in.
      if (unitDevice !== undefined) {
        setUnits((done) => [
          ...done,
          {
            serial: "serial" in onPort ? onPort.serial : unitDevice.serialNumber,
            deviceId: unitDevice.id,
            deviceName: unitDevice.name,
            runId: created.id,
            outcome: "recorded",
          },
        ]);
      }
      setStep(isSitting ? "recorded" : "review");
    } catch (error) {
      setSubmitError(describeApiError(error, t, locale));
    } finally {
      setIsSubmitting(false);
    }
  }

  // The readings are kept whichever way the submission went: a session that reached the
  // end of the bench must never be asked to run the whole sweep again over a failed POST.
  async function startCapture() {
    runVersionRef.current = runsDraft ? undefined : version?.version;
    const result = await capture.capture();
    if (result.kind !== "captured") return;

    setPayload(result.payload);
    setSkipped(result.skipped);
    await submitRun(result.payload, result.skipped);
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
    void rigRef.current.shutdownAll().catch((error: unknown) => {
      console.error("The bench could not be returned to rest:", error);
    });
  }, [step]);

  // A retry stays on the step, so it starts the procedure itself; the effect would not re-fire for an unchanged step.
  const captureStartedRef = useRef(false);
  useEffect(() => {
    if (step !== "capture" || captureStartedRef.current) return;
    captureStartedRef.current = true;
    void startCaptureRef.current();
  }, [step]);

  function retryCapture() {
    void startCapture();
  }

  function retrySubmit() {
    if (!payload) return;
    void submitRun(payload, skipped);
  }

  // A run that computed nothing leaves the bench as it stands, so another pass starts at once.
  function runAgain() {
    setPayload(null);
    setStep("capture");
    void startCapture();
  }

  async function approve() {
    if (!run) return;
    try {
      const calibration = await approveRun.mutateAsync({ runId: run.id });
      setApplied(calibration);
      setStep("write");
    } catch (error) {
      // A refusal by the output schema names each check it failed; anything else says its reason.
      const checks = describeOutputSchemaChecks(error, t, locale);
      const isSchemaRefusal = checks.length > 0;
      const refusal = describeApiError(error, t, locale);
      toast({
        title: isSchemaRefusal ? refusal.text : t("iot.calibration.review.approveFailed"),
        description: isSchemaRefusal ? checks.join(" ") : <ApiErrorDetail error={refusal} />,
        variant: "destructive",
      });
    }
  }

  async function reject() {
    if (!run) return;
    try {
      await rejectRun.mutateAsync({ runId: run.id });
      setStep("done");
    } catch {
      toast({ title: t("iot.calibration.review.rejectFailed"), variant: "destructive" });
    }
  }

  /** The coefficients are on the hardware by the time this can fail, so it records without writing again. */
  async function recordWrite(
    id: string,
    results: CalibrationWriteResults,
    state: Record<string, unknown> | undefined,
    serial: string | undefined,
    checked?: CalibrationRunPayload,
  ): Promise<boolean> {
    if (!applied) return false;

    setReportError(null);
    try {
      // Matched or not: the backend holds the serial against the device and refuses another unit's.
      await reportWrite.mutateAsync({
        calibrationId: applied.id,
        writeId: id,
        ...writeReportOf(results),
        postInfo: state,
        verification: checked,
        reportedSerial: serial,
      });
      setIsReported(true);
      return true;
    } catch (error) {
      setReportError(describeApiError(error, t, locale));
      return false;
    }
  }

  async function write() {
    if (!applied || writableFamily === null) return;
    // The port can be pulled between approving and writing. Returning quietly here left an
    // enabled button that did nothing at all.
    if (!connection) {
      setWriteError(t("iot.calibration.write.disconnected"));
      return;
    }

    const serial = reportedSerialOf(writeUnit);
    const id = crypto.randomUUID();
    setWrittenSerial(serial);
    setIsWriting(true);
    setWriteError(null);
    try {
      let readbackRestart: CommandResult<unknown> | undefined;
      const keepReadbackRestart = (command: string, result: CommandResult<unknown>) => {
        if (command === AMBIT_COMMANDS.REBOOT) readbackRestart = result;
      };
      const results = await writeCalibrationBlocks(
        connection.driver,
        writableFamily,
        applied.blocks,
        { onSharedReadback: keepReadbackRestart },
      );
      setWriteResults(results);
      setWriteId(id);

      // Read before the check starts: a check is operator-paced and the tab may not outlive it.
      const state = await readPostWriteInfo(connection.driver, readbackRestart);
      setPostInfo(state);
      const recorded = await recordWrite(id, results, state, serial);

      const checked = await verifyOnDevice(results);
      if (checked && recorded) {
        await recordWrite(id, results, state, serial, checked);
      }
    } catch (error) {
      setWriteError(messageOf(error));
    } finally {
      setIsWriting(false);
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
    setHasChecked(true);
    const outcome = await capture.verify();
    const readings = readingsOf(outcome);
    setVerifyOutcome(outcome);
    setVerification(readings);

    return Object.keys(readings).length > 0 ? readings : undefined;
  }

  function retryReport() {
    if (!writeResults || writeId === null) return;
    void recordWrite(writeId, writeResults, postInfo, writtenSerial, verification ?? undefined);
  }

  // Awaited: the teardown behind it rests the bench through the device's own driver, and a
  // close that did not wait would pull the port out from under that.
  async function closeWizard() {
    const notAtRest = await capture.leave();
    if (notAtRest !== null) {
      toast({
        title: t("iot.calibration.capture.restFailed"),
        description: notAtRest,
        variant: "destructive",
      });
    }
    onClose();
  }

  function describeFailure(): { headline: string; detail?: string } | null {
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
        return { headline: t("iot.calibration.capture.aborted"), detail: failure.message };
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
        return t("iot.calibration.sitting.recordedHint");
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
    if (runsDraft || isWriteOnly) return null;
    return (
      latest.error ?? (isFirmwareAsked && askedFirmware === reportedFirmware ? fitting.error : null)
    );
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

  function renderChoose() {
    return (
      <div className="space-y-4">
        <CalibrationDefinitionPicker
          definitions={definitions.data}
          isLoading={definitions.isLoading}
          isError={definitions.isError}
          selectedId={definitionId}
          onSelect={setDefinitionId}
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

  function choiceHint() {
    switch (onPort.kind) {
      case "partial":
        return t("iot.calibration.sitting.whichDevicePartHint", { reported: onPort.reported });
      case "unregistered":
        return t("iot.calibration.sitting.whichDeviceUncomparableHint");
      default:
        return t("iot.calibration.sitting.whichDeviceHint");
    }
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
          isLoading={fleet.isLoading}
          isError={fleet.isError}
          selectedId={pickedDeviceId}
          onSelect={setChosenDeviceId}
        />
      </div>
    );
  }

  // The new device is the run's at once; the unit's lookup catches up with it by itself.
  function carryOnWith(device: IotDevice) {
    setChosenDeviceId(device.id);
  }

  function renderConnect() {
    return (
      <div className="space-y-4">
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
          unit={connectUnit}
          isWriteOnly={isWriteOnly}
          isConnecting={capture.isConnecting}
          error={capture.connectError}
          rig={rig}
          onConnect={capture.connect}
          onDisconnect={capture.disconnect}
        />
        <CalibrationStoredConfiguration
          read={configurationRead}
          onRetry={storedConfiguration.retry}
        />
        {isUnitLookupFailed && <UnitLookupFailed onRetry={retryUnitLookup} />}
        {(isUnitUnnamed || isUncomparableOffered) && renderDeviceChoice()}
        {isRegisterInView && (
          <CalibrationRegisterUnit
            family={family}
            unit={onPort}
            organizationId={organizationId}
            onRegistered={carryOnWith}
          />
        )}
        {renderVersionRefusal()}
        {renderOutsideRunVersion()}
        {!runsDraft && isVersionPicked && version !== undefined && (
          <p className="text-muted-foreground text-sm">
            {t("iot.calibration.connect.runsVersion", { version: version.version })}
          </p>
        )}
      </div>
    );
  }

  function renderConnectActions() {
    const secondary = isProcedureChosen ? (
      renderCancel()
    ) : (
      <Button type="button" variant="outline" onClick={() => setStep("choose")}>
        {t("iot.calibration.cta.back")}
      </Button>
    );

    return (
      <CalibrationWizardActions
        secondary={secondary}
        primary={
          <Button
            type="button"
            onClick={() => setStep(isWriteOnly ? "write" : "capture")}
            disabled={
              isWriteOnly
                ? !isVersionPicked || isAskingSerial || isWrongUnit
                : !capture.canStart ||
                  runDeviceId === null ||
                  isConfigurationUnread ||
                  !isVersionPicked
            }
          >
            {t("iot.calibration.cta.next")}
          </Button>
        }
      />
    );
  }

  function renderCaptureFailure() {
    const failure = describeFailure();
    if (failure === null) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {failure.headline}
          {failure.detail !== undefined && (
            <span className="mt-1 block font-mono text-xs">{failure.detail}</span>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  function renderRestFailure() {
    if (capture.restFailure === null) return null;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t("iot.calibration.capture.restFailed")}
          <span className="mt-1 block font-mono text-xs">{capture.restFailure}</span>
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
        {renderRestFailure()}
        {submitError !== null && (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.capture.submitFailed")}
              <ApiErrorDetail error={submitError} />
            </AlertDescription>
          </Alert>
        )}
      </div>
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

    // The readings survived; only recording them failed, so that is all a retry repeats.
    if (submitError !== null) {
      return (
        <CalibrationWizardActions
          secondary={renderCancel()}
          primary={
            <Button type="button" onClick={retrySubmit}>
              {t("iot.calibration.capture.retrySubmit")}
            </Button>
          }
        />
      );
    }
    if (capture.failure === null) return null;

    return (
      <CalibrationWizardActions
        secondary={renderCancel()}
        primary={
          <Button type="button" onClick={retryCapture}>
            {t("iot.calibration.capture.retry")}
          </Button>
        }
      />
    );
  }

  function renderReview() {
    if (!run || !payload) return null;
    return (
      <CalibrationReview
        run={run}
        payload={payload}
        active={active.data ?? null}
        outputSchema={outputSchema}
        unitCoefficients={unitCoefficients}
      />
    );
  }

  function renderReviewActions() {
    if (!run) return null;
    if (!isRunComputed) {
      return (
        <CalibrationWizardActions
          secondary={
            <Button type="button" variant="outline" onClick={() => void closeWizard()}>
              {t("iot.calibration.done.close")}
            </Button>
          }
          primary={
            <Button type="button" onClick={runAgain}>
              {t("iot.calibration.capture.retry")}
            </Button>
          }
        />
      );
    }
    return (
      <CalibrationWizardActions
        secondary={
          <Button
            type="button"
            variant="outline"
            onClick={() => void reject()}
            disabled={isDeciding}
          >
            {rejectRun.isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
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
      <Button type="button" onClick={() => void approve()} disabled={isDeciding}>
        {approveRun.isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {t("iot.calibration.review.approve")}
      </Button>
    );
  }

  function renderWrite() {
    if (!applied) return null;
    const isCheckFailure = verifyOutcome !== null && verifyOutcome.kind !== "captured";
    return (
      <div className="space-y-6">
        {operator.pending !== null && <CalibrationOperatorPrompt request={operator.pending} />}
        <CalibrationWriteStep
          applied={applied}
          canWrite={canWrite}
          results={writeResults}
          error={writeError}
          reportError={reportError}
          isDisconnected={connection === undefined}
          registeredSerial={targetSerial}
          unit={writeUnit}
          serialAsk={serialAsk}
          namesSerialFirmware={isUnansweredOverInfo}
          verifyEvents={hasChecked ? capture.events : []}
          isVerifying={hasChecked && capture.isRunning}
          verification={verification}
          verificationError={isCheckFailure ? (describeFailure()?.headline ?? null) : null}
        />
        {renderRestFailure()}
        {targetName !== undefined && targetSerial !== undefined && (
          <CalibrationWriteConfirmDialog
            open={isConfirmOpen}
            onOpenChange={setIsConfirmOpen}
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

  function confirmWrite() {
    setIsConfirmOpen(false);
    void write();
  }

  function renderWriteAction() {
    return (
      <Button
        type="button"
        onClick={() => setIsConfirmOpen(true)}
        disabled={isWriting || isAskingSerial}
      >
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
    if (!isWritten) {
      // A pulled cable between approving and writing is recoverable here rather than by
      // starting the session again.
      if (connection === undefined) {
        return (
          <CalibrationWizardActions
            secondary={renderCancel()}
            primary={
              <Button type="button" onClick={capture.connect} disabled={capture.isConnecting}>
                {capture.isConnecting && (
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                )}
                {t("iot.calibration.write.reconnect")}
              </Button>
            }
          />
        );
      }
      // Approving already put the coefficients in force on record; writing them is a separate
      // choice, and an operator may leave the hardware for later. Not in a session opened only
      // to write, and not once a write broke off, which may have reached the device in part:
      // there the way out is to cancel, which claims nothing about the device.
      const canSkipWrite = !isWriteOnly && writeError === null;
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
          primary={isWrongUnit ? renderSwapUnit() : renderWriteAction()}
        />
      );
    }
    // A retried report clears its error while it runs; Done would read its outcome before it settles.
    const isRecording = isWriting || reportWrite.isPending;
    return (
      <CalibrationWizardActions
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
    if (!isWritten) return canWrite ? "notWritten" : "recordOnly";
    if (!isReported) return "unrecorded";
    const isConfirmed = Object.values(writeResults).every((result) => result.verified);
    return isConfirmed ? "confirmed" : "unconfirmed";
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
      recordOnly: t("iot.calibration.done.recordOnlyHint"),
      notWritten: t("iot.calibration.done.notWrittenHint"),
      unrecorded: t("iot.calibration.done.notRecordedHint"),
      confirmed: t("iot.calibration.done.writtenHint"),
      unconfirmed: t("iot.calibration.done.unconfirmedHint"),
    }[outcome];
    const Glyph = {
      rejected: CircleDashed,
      recordOnly: CircleDashed,
      notWritten: CircleDashed,
      unrecorded: TriangleAlert,
      confirmed: CheckCircle2,
      unconfirmed: TriangleAlert,
    }[outcome];
    const isAlarming = outcome === "unrecorded" || outcome === "unconfirmed";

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
          <p className="text-sm">{hint}</p>
        </div>
        {renderWhereKept()}
        <CalibrationDoneSummary
          payload={payload}
          applied={applied}
          results={writeResults}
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
    const just = units.at(-1);

    return (
      <div className="space-y-3">
        <p className="text-sm">
          {t("iot.calibration.sitting.recorded", {
            unit: just?.deviceName ?? just?.serial ?? "",
          })}
        </p>
        <p className="text-muted-foreground text-sm">
          {t("iot.calibration.sitting.rigStaysBound")}
        </p>
      </div>
    );
  }

  /** The rig, procedure and tally outlive a unit; carrying anything else over misattributes its write. */
  function forgetUnit() {
    setRun(null);
    setPayload(null);
    setSkipped([]);
    setSubmitError(null);
    setApplied(null);
    setWriteResults(null);
    setWriteId(null);
    setPostInfo(undefined);
    setWriteError(null);
    setWrittenSerial(undefined);
    setReportError(null);
    setIsReported(false);
    setVerification(null);
    setVerifyOutcome(null);
    setHasChecked(false);
    setChosenDeviceId(null);
    captureStartedRef.current = false;
  }

  /** The rig stays bound; only the hardware in the operator's hands changes. */
  async function nextUnit() {
    forgetUnit();
    await capture.releaseUnit();
    setStep("connect");
  }

  function renderRecordedActions() {
    return (
      <CalibrationWizardActions
        secondary={
          <Button type="button" variant="outline" onClick={() => setStep("review")}>
            {t("iot.calibration.sitting.review", { count: units.length })}
          </Button>
        }
        primary={
          <Button type="button" onClick={() => void nextUnit()}>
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
        <PanelCard title={t(`iot.calibration.steps.${step}`)} description={stepDescription()}>
          {renderStep()}
        </PanelCard>
        {renderActions()}
      </div>

      {/* The rail is the session, and by Done the session is over: its ports are released,
          so it would show a bench of idle circles beside a summary saying all went well.
          The column stays so the card does not jump width at the last step. */}
      <div className="lg:sticky lg:top-20 lg:self-start">
        {step !== "done" && (
          <CalibrationSessionRail
            units={units}
            family={family}
            procedure={procedure}
            connection={connection}
            unit={capture.unit}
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
