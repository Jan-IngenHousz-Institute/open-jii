import { Inject, Injectable } from "@nestjs/common";

import type {
  GlobalSearchQuery,
  SearchResult,
  SearchResultType,
} from "@repo/api/domains/search/search.schema";
import { experimentDashboards, experimentVisualizations, sql } from "@repo/database";
import type { DatabaseInstance, SQL, SQLWrapper } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import { experimentChildListing } from "../../../experiments/core/repositories/experiment-search-scope";
import { ExperimentRepository } from "../../../experiments/core/repositories/experiment.repository";
import {
  IotCalibrationDefinitionRepository,
  validateRawCalibrationSearchFields,
} from "../../../iot/core/repositories/iot-calibration-definition.repository";
import { IotDeviceRepository } from "../../../iot/core/repositories/iot-device.repository";
import { MacroRepository } from "../../../macros/core/repositories/macro.repository";
import { OrganizationRepository } from "../../../organizations/core/repositories/organization.repository";
import { ProtocolRepository } from "../../../protocols/core/repositories/protocol.repository";
import { WorkbookRepository } from "../../../workbooks/core/repositories/workbook.repository";

export type SearchScope = Pick<GlobalSearchQuery, "types" | "excludeTypes">;

type RankedResult = SearchResult & { score: number };

type Candidate = RankedResult & {
  branch_order: number;
  calibration_fields: Omit<
    Parameters<typeof validateRawCalibrationSearchFields>[0],
    "family"
  > | null;
};

interface SearchBranch {
  type: SearchResultType;
  build: () => { limit(size: number): SQLWrapper };
  display?: SQL;
  meta?: SQL;
  parent?: SQL;
  calibrationFields?: SQL;
}

const experimentParent = sql`jsonb_build_object('type', 'experiment', 'id', parent_id, 'title', parent_title)`;

@Injectable()
export class GlobalSearchRepository {
  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly experimentRepository: ExperimentRepository,
    private readonly protocolRepository: ProtocolRepository,
    private readonly macroRepository: MacroRepository,
    private readonly workbookRepository: WorkbookRepository,
    private readonly calibrationDefinitionRepository: IotCalibrationDefinitionRepository,
    private readonly organizationRepository: OrganizationRepository,
    private readonly deviceRepository: IotDeviceRepository,
  ) {}

  async search(
    userId: string,
    query: string,
    limit: number,
    includeCalibrations: boolean,
    { types, excludeTypes }: SearchScope = {},
  ) {
    return tryCatch(async () => {
      const filter = { userId, search: query };
      const branches: SearchBranch[] = [
        { type: "experiment", build: () => this.experimentRepository.listing(filter).rows },
        {
          type: "protocol",
          build: () => this.protocolRepository.listing(filter, {}).rows,
          meta: sql`family`,
        },
        {
          type: "macro",
          build: () => this.macroRepository.listing(filter, {}).rows,
          meta: sql`language`,
        },
        { type: "workbook", build: () => this.workbookRepository.listing(filter).rows },
        {
          type: "calibration_definition",
          build: () => this.calibrationDefinitionRepository.listing(userId, filter),
          meta: sql`family`,
          calibrationFields: sql`jsonb_build_object(
            'captureProcedure', capture_procedure, 'outputSchema', output_schema
          )`,
        },
        {
          type: "organization",
          build: () => this.organizationRepository.directoryListing(userId, filter, {}),
          meta: sql`candidate.type`,
        },
        {
          type: "dashboard",
          build: () => experimentChildListing(this.database, experimentDashboards, filter),
          parent: experimentParent,
        },
        {
          type: "visualization",
          build: () => experimentChildListing(this.database, experimentVisualizations, filter),
          parent: experimentParent,
        },
        {
          type: "device",
          build: () => this.deviceRepository.listing(filter).rows,
          display: sql`coalesce(name,serial_number) as title, case when name is not null then serial_number end as subtitle`,
          meta: sql`device_type`,
        },
      ];
      const selected = branches.filter(
        ({ type }) =>
          (type !== "calibration_definition" || includeCalibrations) &&
          (!types || types.includes(type)) &&
          !excludeTypes?.includes(type),
      );
      if (!selected.length) return [];

      const statement = sql.join(
        selected.map(
          ({ type, build, display, meta, parent, calibrationFields }, index) => sql`
            select ${type}::text as type, id, ${display ?? sql`name as title, description as subtitle`},
                   ${meta ?? sql`null`}::text as meta, ${parent ?? sql`null`}::jsonb as parent,
                   score, ${index}::int as branch_order,
                   ${calibrationFields ?? sql`null`}::jsonb as calibration_fields
            from (${build().limit(limit)}) as candidate
          `,
        ),
        sql` union all `,
      );
      const rows = await this.database.execute<Candidate>(statement);

      // Calibration fields must pass the same checks as the list before the global cutoff.
      for (const { meta, calibration_fields } of rows) {
        if (calibration_fields) {
          validateRawCalibrationSearchFields({ family: meta, ...calibration_fields });
        }
      }

      // Preserve the stable merge order even if two kinds share an ID and score.
      return rows
        .sort(
          (a, b) =>
            b.score - a.score || a.id.localeCompare(b.id) || a.branch_order - b.branch_order,
        )
        .slice(0, limit)
        .map(({ branch_order: _order, calibration_fields: _calibrationFields, ...row }) => row);
    });
  }
}
