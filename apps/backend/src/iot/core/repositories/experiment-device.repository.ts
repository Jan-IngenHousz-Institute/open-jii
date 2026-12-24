import { Injectable, Inject, Logger } from "@nestjs/common";

import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
import { zEntitySnapshots } from "@repo/api/domains/workbook/workbook-version.schema";
import {
  and,
  count,
  desc,
  eq,
  experimentDevices,
  experiments,
  inArray,
  iotDevices,
  workbookVersions,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import type {
  DeviceExperimentDto,
  DeviceOnboardingExperimentDto,
  ExperimentDeviceDto,
} from "../models/experiment-device.model";

@Injectable()
export class ExperimentDeviceRepository {
  private readonly logger = new Logger(ExperimentDeviceRepository.name);

  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  // Bind one device to several experiments. Re-binding an existing pair is a
  // no-op, so onboarding a device already serving some experiments succeeds.
  async addExperiments(
    deviceId: string,
    experimentIds: string[],
    addedBy: string,
  ): Promise<Result<void>> {
    return tryCatch(async () => {
      if (experimentIds.length === 0) {
        return;
      }
      await this.database
        .insert(experimentDevices)
        .values(experimentIds.map((experimentId) => ({ experimentId, deviceId, addedBy })))
        .onConflictDoNothing();
    });
  }

  async listByExperiment(experimentId: string): Promise<Result<ExperimentDeviceDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          device: {
            id: iotDevices.id,
            thingName: iotDevices.thingName,
            serialNumber: iotDevices.serialNumber,
            name: iotDevices.name,
            deviceType: iotDevices.deviceType,
            status: iotDevices.status,
          },
          registeredAt: iotDevices.createdAt,
          addedBy: experimentDevices.addedBy,
          addedAt: experimentDevices.createdAt,
        })
        .from(experimentDevices)
        .innerJoin(iotDevices, eq(experimentDevices.deviceId, iotDevices.id))
        .where(eq(experimentDevices.experimentId, experimentId))
        .orderBy(desc(experimentDevices.createdAt), experimentDevices.deviceId);
      return rows;
    });
  }

  // One round-trip: null means the device does not exist, an empty list means
  // it exists with no bindings. Who may see it is the caller's (guard's) job.
  /** Bindings per device, in one query; a device with none is absent from the map. */
  async countByDevices(deviceIds: string[]): Promise<Result<Map<string, number>>> {
    return tryCatch(async () => {
      if (deviceIds.length === 0) {
        return new Map<string, number>();
      }
      const rows = await this.database
        .select({ deviceId: experimentDevices.deviceId, bindings: count() })
        .from(experimentDevices)
        .where(inArray(experimentDevices.deviceId, deviceIds))
        .groupBy(experimentDevices.deviceId);
      return new Map(rows.map((row) => [row.deviceId, row.bindings]));
    });
  }

  async listExperimentsByDevice(deviceId: string): Promise<Result<DeviceExperimentDto[] | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: experiments.id,
          name: experiments.name,
          status: experiments.status,
          organizationId: experiments.organizationId,
          addedAt: experimentDevices.createdAt,
        })
        .from(iotDevices)
        .leftJoin(experimentDevices, eq(experimentDevices.deviceId, iotDevices.id))
        .leftJoin(experiments, eq(experimentDevices.experimentId, experiments.id))
        .where(eq(iotDevices.id, deviceId))
        .orderBy(desc(experimentDevices.createdAt));

      if (rows.length === 0) {
        return null;
      }

      const bindings: DeviceExperimentDto[] = [];
      for (const row of rows) {
        if (row.id !== null && row.name !== null && row.status !== null && row.addedAt !== null) {
          bindings.push({
            id: row.id,
            name: row.name,
            status: row.status,
            organizationId: row.organizationId,
            addedAt: row.addedAt,
          });
        }
      }
      return bindings;
    });
  }

  async removeDevice(experimentId: string, deviceId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const deleted = await this.database
        .delete(experimentDevices)
        .where(
          and(
            eq(experimentDevices.experimentId, experimentId),
            eq(experimentDevices.deviceId, deviceId),
          ),
        )
        .returning();
      return deleted.length > 0;
    });
  }

  // Each bound experiment with its pinned workbook version, for the onboarding
  // config. Left join keeps experiments with no pinned version (null workbook).
  async listOnboardingExperiments(
    deviceId: string,
  ): Promise<Result<DeviceOnboardingExperimentDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          experimentId: experiments.id,
          experimentName: experiments.name,
          version: workbookVersions.version,
          cells: workbookVersions.cells,
          entitySnapshots: workbookVersions.entitySnapshots,
        })
        .from(experimentDevices)
        .innerJoin(experiments, eq(experimentDevices.experimentId, experiments.id))
        .leftJoin(workbookVersions, eq(experiments.workbookVersionId, workbookVersions.id))
        .where(eq(experimentDevices.deviceId, deviceId))
        .orderBy(desc(experimentDevices.createdAt));

      return rows.map((row) => ({
        experimentId: row.experimentId,
        experimentName: row.experimentName,
        workbook:
          row.version === null ? null : this.parseWorkbook(row.experimentId, row.version, row),
      }));
    });
  }

  // Parse (not cast) the jsonb into the typed procedure. A version that no
  // longer conforms (written before a schema change) degrades to a null
  // workbook instead of failing the device's whole config; the warn log is the
  // only way to tell that apart from an experiment with no pinned version.
  private parseWorkbook(
    experimentId: string,
    version: number,
    row: { cells: unknown; entitySnapshots: unknown },
  ): DeviceOnboardingExperimentDto["workbook"] {
    const cells = zWorkbookCellArray.safeParse(row.cells);
    const entitySnapshots = zEntitySnapshots.safeParse(row.entitySnapshots);

    if (!cells.success || !entitySnapshots.success) {
      this.logger.warn({
        msg: "Pinned workbook version no longer matches the cell schema; onboarding config degrades to a null workbook",
        experimentId,
        version,
      });
      return null;
    }

    return { version, cells: cells.data, entitySnapshots: entitySnapshots.data };
  }
}
