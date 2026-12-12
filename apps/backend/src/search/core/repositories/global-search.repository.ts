import { Inject, Injectable } from "@nestjs/common";

import type { SearchResult, SearchResultType } from "@repo/api/domains/search/search.schema";
import { sql } from "@repo/database";
import type { DatabaseInstance, SQL, SQLWrapper } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import { ExperimentDashboardRepository } from "../../../experiments/core/repositories/experiment-dashboard.repository";
import { ExperimentVisualizationRepository } from "../../../experiments/core/repositories/experiment-visualization.repository";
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
  query: SQLWrapper;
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
    private readonly dashboardRepository: ExperimentDashboardRepository,
    private readonly visualizationRepository: ExperimentVisualizationRepository,
  ) {}

  async search(userId: string, query: string, limit: number, includeCalibrations: boolean) {
    return tryCatch(async () => {
      const branches: SearchBranch[] = [
        {
          type: "experiment",
          query: this.experimentRepository.listing({ userId, search: query }).rows.limit(limit),
        },
        {
          type: "protocol",
          query: this.protocolRepository.listing({ userId, search: query }, {}).rows.limit(limit),
          meta: sql`family`,
        },
        {
          type: "macro",
          query: this.macroRepository.listing({ search: query, userId }, {}).rows.limit(limit),
          meta: sql`language`,
        },
        {
          type: "workbook",
          query: this.workbookRepository.listing({ search: query, userId }).rows.limit(limit),
        },
        ...(includeCalibrations
          ? [
              {
                type: "calibration_definition" as const,
                query: this.calibrationDefinitionRepository.searchQuery(query, userId, limit),
                meta: sql`family`,
                calibrationFields: sql`jsonb_build_object(
                  'captureProcedure', capture_procedure, 'outputSchema', output_schema
                )`,
              },
            ]
          : []),
        {
          type: "organization",
          query: this.organizationRepository.searchDirectoryQuery(userId, query, limit),
          meta: sql`candidate.type`,
        },
        {
          type: "dashboard",
          query: this.dashboardRepository.searchQuery(query, userId, limit),
          parent: experimentParent,
        },
        {
          type: "visualization",
          query: this.visualizationRepository.searchQuery(query, userId, limit),
          parent: experimentParent,
        },
        {
          type: "device",
          query: this.deviceRepository.searchQuery(query, userId, limit),
          meta: sql`device_type`,
        },
      ];

      // The inner queries each apply their own access rule and limit before the union.
      const statement = sql.join(
        branches.map(
          ({ type, query: branchQuery, meta, parent, calibrationFields }, index) => sql`
            select ${type}::text as type, id, name as title, description as subtitle,
                   ${meta ?? sql`null`}::text as meta, ${parent ?? sql`null`}::jsonb as parent,
                   score, ${index}::int as branch_order,
                   ${calibrationFields ?? sql`null`}::jsonb as calibration_fields
            from (${branchQuery}) as candidate
          `,
        ),
        sql` union all `,
      );
      const rows = await this.database.execute<Candidate>(statement);

      // The standalone calibration search validates every candidate before the global limit.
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
