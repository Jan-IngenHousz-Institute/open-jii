import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { ExperimentTableName } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, success, failure, AppError } from "../../../../common/utils/fp-utils";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import {
  MACRO_TABLE_CONFIG,
  STATIC_TABLE_CONFIG,
  UPLOAD_TABLE_CONFIG,
} from "../../../core/models/experiment-data.model";
import type {
  ExperimentDataSource,
  ExperimentTableMetadata,
  ExperimentTableType,
} from "../../../core/models/experiment-data.model";
import { ExperimentDataRepository } from "../../../core/repositories/experiment-data.repository";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";

export interface TableMetadataDto {
  identifier: string;
  tableType: ExperimentTableType;
  displayName: string;
  totalRows: number;
  latestRowAt: string | null;
  schemaRevision: string | null;
  contentRevision?: string | null;
  defaultSortColumn?: string;
  errorColumn?: string;
}

export type ExperimentTablesMetadataDto = TableMetadataDto[];

@Injectable()
export class GetExperimentTablesUseCase {
  private readonly logger = new Logger(GetExperimentTablesUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly experimentDataRepository: ExperimentDataRepository,
    private readonly macroRepository: MacroRepository,
  ) {}

  async execute(
    experimentId: string,
    userId: string,
    source: ExperimentDataSource,
  ): Promise<Result<ExperimentTablesMetadataDto>> {
    this.logger.log({
      msg: "Getting experiment tables metadata",
      operation: "getExperimentTables",
      experimentId,
      userId,
    });

    const experimentResult = await this.experimentRepository.findOne(experimentId);
    if (experimentResult.isFailure()) {
      return failure(experimentResult.error);
    }
    if (!experimentResult.value) {
      this.logger.warn({
        msg: "Experiment not found",
        errorCode: ErrorCodes.EXPERIMENT_NOT_FOUND,
        operation: "getExperimentTables",
        experimentId,
      });
      return failure(AppError.notFound(`Experiment with ID ${experimentId} not found`));
    }

    // Read authorization is enforced by the `@CanAccess({ resource: "experiment",
    // action: "read" })` route guard.
    const metadataResult = await this.experimentDataRepository.listedTablesMetadata(
      experimentId,
      source,
    );

    if (metadataResult.isFailure()) {
      this.logger.error({
        msg: "Failed to get experiment table metadata",
        operation: "getExperimentTables",
        experimentId,
        errorCode: metadataResult.error.code,
      });
      return failure(AppError.internal("Failed to retrieve table metadata"));
    }

    // Device metadata is no longer browsable here: the experiment's Devices tab
    // shows it per device, alongside registry identity and live connectivity.
    // The table itself stays queryable, it is just not offered as a data tab.
    const staticMetadata = metadataResult.value.filter(
      (m) => m.tableType === "static" && m.identifier !== ExperimentTableName.DEVICE,
    );
    const macroMetadata = metadataResult.value.filter((m) => m.tableType === "macro");
    const uploadMetadata = metadataResult.value.filter((m) => m.tableType === "upload");

    const macroNamesMap = await this.resolveMacroNames(experimentId, macroMetadata);

    const tables = [
      ...staticMetadata.map((m) => this.mapStaticTable(m)),
      ...macroMetadata.map((m) => this.mapMacroTable(m, macroNamesMap)),
      ...uploadMetadata.map((m) => this.mapUploadTable(m)),
    ];

    return success(tables);
  }

  private mapStaticTable({
    identifier,
    tableType,
    rowCount,
    latestRowAt,
    schemaRevision,
    contentRevision,
  }: ExperimentTableMetadata): TableMetadataDto {
    const config = STATIC_TABLE_CONFIG[identifier];
    return {
      identifier,
      tableType,
      displayName: config?.displayName ?? identifier,
      totalRows: rowCount,
      latestRowAt,
      schemaRevision,
      contentRevision,
      defaultSortColumn: config?.defaultSortColumn,
      errorColumn: config?.errorColumn,
    };
  }

  private mapMacroTable(
    {
      identifier,
      tableType,
      rowCount,
      latestRowAt,
      schemaRevision,
      contentRevision,
    }: ExperimentTableMetadata,
    macroNamesMap: Map<string, { name: string; filename: string }>,
  ): TableMetadataDto {
    const macroInfo = macroNamesMap.get(identifier);
    const displayName = macroInfo
      ? `${MACRO_TABLE_CONFIG.displayName} (${macroInfo.name})`
      : `${MACRO_TABLE_CONFIG.displayName} (${identifier})`;

    return {
      identifier,
      tableType,
      displayName,
      totalRows: rowCount,
      latestRowAt,
      schemaRevision,
      contentRevision,
      defaultSortColumn: MACRO_TABLE_CONFIG.defaultSortColumn,
      errorColumn: MACRO_TABLE_CONFIG.errorColumn,
    };
  }

  private mapUploadTable({
    identifier,
    tableType,
    displayName,
    rowCount,
    latestRowAt,
    schemaRevision,
    contentRevision,
  }: ExperimentTableMetadata): TableMetadataDto {
    return {
      identifier,
      tableType,
      displayName: displayName ?? identifier,
      totalRows: rowCount,
      latestRowAt,
      schemaRevision,
      contentRevision,
      defaultSortColumn: UPLOAD_TABLE_CONFIG.defaultSortColumn,
      errorColumn: UPLOAD_TABLE_CONFIG.errorColumn,
    };
  }

  private async resolveMacroNames(
    experimentId: string,
    macroMetadata: ExperimentTableMetadata[],
  ): Promise<Map<string, { name: string; filename: string }>> {
    if (macroMetadata.length === 0) {
      return new Map();
    }

    const isUuid = z.string().guid();
    const macroIds = macroMetadata
      .map((m) => m.identifier)
      .filter((id) => isUuid.safeParse(id).success);

    if (macroIds.length === 0) {
      return new Map();
    }

    const result = await this.macroRepository.findNamesByIds(macroIds);

    if (result.isFailure()) {
      this.logger.warn({
        msg: "Failed to resolve macro display names, falling back to IDs",
        operation: "getExperimentTables",
        experimentId,
        errorCode: result.error.code,
      });
      return new Map();
    }

    return result.value;
  }
}
