import { Injectable, Logger } from "@nestjs/common";

import { rigDeclarationRefs } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { isFirmwareRangeOrdered } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { UpdateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionDto } from "../../../core/models/iot-calibration.model";
import {
  IotBenchInstrumentDeclarationRepository,
  RIG_DECLARATION_OUTSIDE_ORGANIZATION_MESSAGE,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/**
 * Edits a draft in place. Its runs are test runs, which nothing relies on, so a draft stays
 * editable after any number of them. Once released, the version runs rely on is closed to
 * edits rather than quietly rewriting their history.
 */
@Injectable()
export class UpdateCalibrationDefinitionUseCase {
  private readonly logger = new Logger(UpdateCalibrationDefinitionUseCase.name);

  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
  ) {}

  async execute(
    definitionId: string,
    body: UpdateCalibrationDefinitionBody,
    userId: string,
  ): Promise<Result<CalibrationDefinitionDto>> {
    this.logger.log({
      msg: "Updating calibration definition",
      operation: "updateCalibrationDefinition",
      definitionId,
      userId,
    });

    const family = await this.checkFamily(definitionId, body);
    if (family.isFailure()) {
      return failure(family.error);
    }

    const range = await this.checkFirmwareRange(definitionId, body);
    if (range.isFailure()) {
      return failure(range.error);
    }

    const refs = body.captureProcedure ? rigDeclarationRefs(body.captureProcedure) : [];
    if (refs.length > 0) {
      const refused = await this.refuseOutsideOrganization(definitionId, refs, userId);
      if (refused) {
        return failure(refused);
      }
    }

    // The repository refuses the edit in the same statement that checks for a release, so
    // a release that lands while this request is in flight still freezes the definition.
    const updated = await this.definitionRepository.update(definitionId, body);
    if (updated.isFailure()) {
      return failure(updated.error);
    }
    if (updated.value) {
      return success(updated.value);
    }

    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (!existing.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }
    return failure(
      AppError.badRequest(
        "This calibration is released and cannot be edited; open a new version to change it",
      ),
    );
  }

  /** Released versions and their runs name no family of their own, so the first release fixes it. */
  private async checkFamily(
    definitionId: string,
    body: UpdateCalibrationDefinitionBody,
  ): Promise<Result<void>> {
    if (body.family === undefined) {
      return success(undefined);
    }

    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (!existing.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    if (body.family === existing.value.family) {
      return success(undefined);
    }

    const released = await this.definitionRepository.findLatestReleasedVersion(definitionId);
    if (released.isFailure()) {
      return failure(released.error);
    }
    return released.value === null
      ? success(undefined)
      : failure(
          AppError.badRequest(
            "The device family cannot change once a version is released; duplicate this calibration to make one for another family",
          ),
        );
  }

  /** The contract checks the body's own range; an end the body leaves out keeps its stored value. */
  private async checkFirmwareRange(
    definitionId: string,
    body: UpdateCalibrationDefinitionBody,
  ): Promise<Result<void>> {
    const editsRange =
      body.minFirmwareVersion !== undefined || body.maxFirmwareVersion !== undefined;
    if (!editsRange) {
      return success(undefined);
    }

    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (!existing.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    const oldest =
      body.minFirmwareVersion === undefined
        ? existing.value.minFirmwareVersion
        : body.minFirmwareVersion;
    const newest =
      body.maxFirmwareVersion === undefined
        ? existing.value.maxFirmwareVersion
        : body.maxFirmwareVersion;
    if (isFirmwareRangeOrdered({ minFirmwareVersion: oldest, maxFirmwareVersion: newest })) {
      return success(undefined);
    }
    return failure(
      AppError.badRequest(`The newest firmware ${newest} must not be below the oldest ${oldest}`),
    );
  }

  /**
   * A rig names only declared instruments of the calibration's own organization, chosen by its
   * members. A revision the stored rig already names passes, so an editor outside the
   * organization can still change the steps.
   */
  private async refuseOutsideOrganization(
    definitionId: string,
    refs: ReturnType<typeof rigDeclarationRefs>,
    userId: string,
  ): Promise<AppError | null> {
    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return existing.error;
    }
    if (!existing.value) {
      return AppError.notFound("Calibration definition not found");
    }

    const stored = rigDeclarationRefs(existing.value.captureProcedure);
    const added = refs.filter(
      ({ declaration }) =>
        !stored.some(
          (named) =>
            named.declaration.id === declaration.id &&
            named.declaration.revision === declaration.revision,
        ),
    );

    const outside = await this.declarationRepository.rolesOutsideOrganization(
      added,
      existing.value.organizationId,
      userId,
    );
    if (outside.isFailure()) {
      return outside.error;
    }

    return outside.value.length > 0
      ? AppError.badRequest(
          `${RIG_DECLARATION_OUTSIDE_ORGANIZATION_MESSAGE}: ${outside.value.join(", ")}`,
        )
      : null;
  }
}
