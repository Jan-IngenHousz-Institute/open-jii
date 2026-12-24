import { Injectable, Logger, Inject } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import {
  RETAKEN_SERIES_SUFFIX,
  payloadSeriesIssue,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  CaptureProcedure,
  RigDeclarationRef,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  firmwareRangeIssue,
  hasComputedBlock,
  serialsMatch,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationOutputSchema,
  CalibrationRunPayload,
  CreateCalibrationRunBody,
  FirmwareRange,
  RecordedBenchInstrumentList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type {
  CalibrationDefinitionDto,
  CalibrationDefinitionVersionDto,
  CalibrationRunWithVersionDto,
  CalibrationSandboxResponse,
} from "../../../core/models/iot-calibration.model";
import { zCalibrationSandboxResponse } from "../../../core/models/iot-calibration.model";
import type { IotDeviceDto } from "../../../core/models/iot-device.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort } from "../../../core/ports/aws.port";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { CalibrationRunNotifier } from "../../services/calibration-run-notifier";
import { CalibrationVersionResolver } from "../../services/calibration-version-resolver";

/** What a run executes: a released version, or the draft's own row for a test run. */
interface RunnableCalibration extends FirmwareRange {
  versionId: string | null;
  captureProcedure: CaptureProcedure;
  script: string;
  outputSchema: CalibrationOutputSchema;
}

@Injectable()
export class CreateCalibrationRunUseCase {
  private readonly logger = new Logger(CreateCalibrationRunUseCase.name);

  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly authz: AuthorizationService,
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly notifier: CalibrationRunNotifier,
    private readonly versionResolver: CalibrationVersionResolver,
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
  ) {}

  async execute(
    body: CreateCalibrationRunBody,
    userId: string,
  ): Promise<Result<CalibrationRunWithVersionDto>> {
    this.logger.log({
      msg: "Creating calibration run",
      operation: "createCalibrationRun",
      deviceId: body.deviceId,
      definitionId: body.definitionId,
      userId,
    });

    const context = await this.resolveContext(body.deviceId, body.definitionId, userId);
    if (context.isFailure()) {
      return failure(context.error);
    }
    const { definition, device } = context.value;

    const isBenchReference = device.benchReferenceAt !== null;
    if (isBenchReference) {
      return failure(
        AppError.reason(
          `Device "${device.serialNumber}" is marked as a bench reference and cannot be calibrated`,
          "BENCH_REFERENCE",
          { deviceSerial: device.serialNumber },
          StatusCodes.CONFLICT,
        ),
      );
    }

    const runnable = await this.resolveRunnable(definition, body);
    if (runnable.isFailure()) {
      return failure(runnable.error);
    }

    // The unit on the port said who it is. A session on another unit is refused here rather
    // than recorded, and later written, against this device.
    if (
      body.reportedSerial !== undefined &&
      isComparableSerial(device.serialNumber, device.deviceType) &&
      !serialsMatch(body.reportedSerial, device.serialNumber, device.deviceType)
    ) {
      return failure(
        AppError.reason(
          `The connected device reports serial "${body.reportedSerial}", not this device's "${device.serialNumber}"`,
          "UNIT_MISMATCH",
          { deviceSerial: device.serialNumber, reportedSerial: body.reportedSerial },
        ),
      );
    }

    const rig = await this.checkDeclaredInstruments(
      runnable.value.captureProcedure,
      body.instruments ?? [],
      userId,
    );
    if (rig.isFailure()) {
      return failure(rig.error);
    }

    const seriesIssue = payloadSeriesIssue(runnable.value.captureProcedure, body.payload);
    if (seriesIssue) {
      return failure(AppError.badRequest(seriesIssue));
    }

    const run = await this.runRepository.create({
      definitionId: body.definitionId,
      definitionVersionId: runnable.value.versionId,
      deviceId: body.deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
      payload: body.payload,
      params: body.params,
      skippedSeries: body.skippedSeries,
      instruments: body.instruments,
      unitName: body.unitName,
      preInfo: body.preInfo,
      firmwareVersion: body.firmwareVersion,
      sittingId: body.sittingId,
    });
    if (run.isFailure()) {
      return failure(run.error);
    }

    return this.invokeAndSave(run.value.id, runnable.value, body);
  }

  private async resolveContext(
    deviceId: string,
    definitionId: string,
    userId: string,
  ): Promise<
    Result<{
      definition: CalibrationDefinitionDto;
      device: IotDeviceDto;
    }>
  > {
    const definition = await this.definitionRepository.findById(definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    // The route guard authorizes the device; the definition is named in the
    // body, so running one the caller cannot read is refused here.
    const readable = await this.authz.can(userId, {
      resourceType: "calibration_definition",
      resourceId: definitionId,
      action: "read",
    });
    if (!readable.allow) {
      return failure(AppError.forbidden("Running a calibration requires read access to it"));
    }

    const device = await this.deviceRepository.findById(deviceId);
    if (device.isFailure()) {
      return failure(device.error);
    }
    if (!device.value) {
      return failure(AppError.notFound("Device not found"));
    }
    if (device.value.deviceType !== definition.value.family) {
      return failure(
        AppError.badRequest(
          `Definition targets family "${definition.value.family}" but the device is a "${device.value.deviceType}"`,
        ),
      );
    }

    return success({ definition: definition.value, device: device.value });
  }

  /**
   * A numbered run is the version the version route picked for the unit's firmware. Without a
   * number it is a test run of the open draft, which records no version and can never be approved.
   */
  private async resolveRunnable(
    definition: CalibrationDefinitionDto,
    body: CreateCalibrationRunBody,
  ): Promise<Result<RunnableCalibration>> {
    if (body.definitionVersion !== undefined) {
      const release = await this.versionResolver.byNumber(
        definition.id,
        body.definitionVersion,
        body.firmwareVersion,
      );
      if (release.isFailure()) {
        return failure(release.error);
      }
      return success(this.runnableRelease(release.value));
    }

    const current = await this.definitionRepository.findCurrentRelease(definition.id);
    if (current.isFailure()) {
      return failure(current.error);
    }
    // Readings taken with a draft's steps are never recorded against a release, whose steps may
    // have changed since.
    if (current.value) {
      return failure(
        AppError.reason(
          "This calibration has no open draft to test, so a run has to name a released version",
          "NO_OPEN_DRAFT",
          { definitionName: definition.name },
        ),
      );
    }

    const firmwareIssue = firmwareRangeIssue(definition, body.firmwareVersion);
    if (firmwareIssue) {
      const { name, minFirmwareVersion, maxFirmwareVersion } = definition;
      return failure(
        AppError.reason(firmwareIssue, "DRAFT_OUT_OF_RANGE", {
          definitionName: name,
          range: { minFirmwareVersion, maxFirmwareVersion },
        }),
      );
    }
    return success({ ...definition, versionId: null });
  }

  private runnableRelease(release: CalibrationDefinitionVersionDto): RunnableCalibration {
    return { ...release, versionId: release.id };
  }

  /**
   * The record names the commands a run sent, so each role's declared revision is held against
   * the version that ran. A role left open by its author takes any instrument, declared by one of
   * the operator's own organizations, as the bench offers it.
   */
  private async checkDeclaredInstruments(
    procedure: CaptureProcedure,
    instruments: RecordedBenchInstrumentList,
    userId: string,
  ): Promise<Result<void>> {
    const chosenAtTheBench: { role: string; declaration: RigDeclarationRef }[] = [];

    for (const instrument of instruments) {
      if (!instrument.connected) {
        continue;
      }

      const { role, declaration } = instrument;
      const named = procedure.instruments.find((candidate) => candidate.role === role);
      const auxiliary = named && "handshake" in named ? named : undefined;
      const isAsNamed =
        declaration?.id === auxiliary?.declaration?.id &&
        declaration?.revision === auxiliary?.declaration?.revision;
      if (isAsNamed) {
        continue;
      }

      const isOpenRole =
        auxiliary !== undefined &&
        auxiliary.declaration === undefined &&
        auxiliary.model === undefined;
      if (!isOpenRole || declaration === undefined) {
        return failure(
          AppError.reason(
            `The calibration names another instrument for role "${role}" than the run recorded`,
            "RIG_INSTRUMENT_MISMATCH",
            { role },
          ),
        );
      }
      chosenAtTheBench.push({ role, declaration });
    }

    const refused = await this.declarationRepository.rolesOutsideMemberships(
      chosenAtTheBench,
      userId,
    );
    if (refused.isFailure()) {
      return failure(refused.error);
    }
    if (refused.value.length > 0) {
      return failure(
        AppError.badRequest(
          `No organization of yours declared the instrument recorded for: ${refused.value.join(", ")}`,
        ),
      );
    }
    return success(undefined);
  }

  private async invokeAndSave(
    runId: string,
    runnable: RunnableCalibration,
    body: CreateCalibrationRunBody,
  ): Promise<Result<CalibrationRunWithVersionDto>> {
    const invoke = await this.awsPort.invokeLambda(
      this.awsPort.getCalibrationSandboxFunctionName(),
      {
        script: runnable.script,
        series: this.seriesForTheFit(body.payload),
        params: body.params ?? {},
        outputSchema: runnable.outputSchema,
      },
      this.awsPort.getCalibrationSandboxEndpoint(),
    );

    if (invoke.isFailure()) {
      this.logger.error({
        msg: "Calibration sandbox invoke failed",
        operation: "createCalibrationRun",
        runId,
        error: invoke.error.message,
      });
      return this.runRepository.saveResult(runId, {
        status: "error",
        errorMessage: invoke.error.message,
      });
    }

    const parsed = zCalibrationSandboxResponse.safeParse(invoke.value.payload);
    if (!parsed.success) {
      this.logger.error({
        msg: "Calibration sandbox returned an unrecognized payload",
        operation: "createCalibrationRun",
        runId,
      });
      return this.runRepository.saveResult(runId, {
        status: "error",
        errorMessage: "Calibration sandbox returned an unrecognized payload",
      });
    }

    const response = parsed.data;
    if (response.status === "computed") {
      // Every block rejected or skipped leaves nothing to apply: a failure, with the blocks kept for review.
      if (!hasComputedBlock(response.blocks)) {
        return this.runRepository.saveResult(runId, {
          status: "compute_failed",
          blocks: response.blocks,
          errorMessage: "No block produced coefficients",
        });
      }
      const saved = await this.runRepository.saveResult(runId, {
        status: "computed",
        blocks: response.blocks,
      });
      // A test run cannot be approved, so nobody is asked to.
      const isApprovable = saved.isSuccess() && saved.value.definitionVersionId !== null;
      if (isApprovable) {
        await this.notifier.runAwaitingApproval("createCalibrationRun", saved.value);
      }
      return saved;
    }

    return this.runRepository.saveResult(runId, {
      status: response.status,
      errorMessage: this.describeFailure(response),
    });
  }

  /** The fit never sees a reading the operator took again; those stay on the record only. */
  private seriesForTheFit(payload: CalibrationRunPayload): CalibrationRunPayload {
    const series: CalibrationRunPayload = {};
    for (const [name, rows] of Object.entries(payload)) {
      if (!name.endsWith(RETAKEN_SERIES_SUFFIX)) {
        series[name] = rows;
      }
    }
    return series;
  }

  /**
   * What the script's author needs to see: the reasons a gate gave, and the lines the
   * script failed on. A released definition cannot be edited, so this record is the
   * only place the failing line ever appears.
   */
  private describeFailure(
    response: Exclude<CalibrationSandboxResponse, { status: "computed" }>,
  ): string {
    if (response.status !== "compute_failed") {
      return response.error;
    }
    const summary = response.reasons
      ? `${response.error}: ${response.reasons.join("; ")}`
      : response.error;
    return response.traceback && response.traceback.length > 0
      ? `${summary}\n${response.traceback.join("\n")}`
      : summary;
  }
}
