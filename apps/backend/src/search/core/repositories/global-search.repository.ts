import { Inject, Injectable } from "@nestjs/common";

import type {
  GlobalSearchQuery,
  SearchResult,
  SearchResultType,
} from "@repo/api/domains/search/search.schema";
import { asc, desc, experimentDashboards, experimentVisualizations, sql } from "@repo/database";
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

export type SearchScope = Pick<GlobalSearchQuery, "types" | "excludeTypes" | "sort">;

type RankedResult = SearchResult & { score: number };

type Candidate = RankedResult & {
  branch_order: number;
  calibration_fields: Omit<
    Parameters<typeof validateRawCalibrationSearchFields>[0],
    "family"
  > | null;
};

interface Limitable {
  limit(size: number): SQLWrapper;
}

interface SearchBranch {
  type: SearchResultType;
  build: () => Limitable & { $dynamic(): { orderBy(...columns: SQL[]): Limitable } };
  title?: SQL;
  subtitle?: SQL;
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
    { types, excludeTypes, sort }: SearchScope = {},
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
          title: sql`coalesce(name, serial_number)`,
          subtitle: sql`case when name is not null then serial_number end`,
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

      const order = sort?.[0];
      const byName = order?.direction === "desc" ? desc : asc;
      const candidates = sql.join(
        selected.map(
          (
            {
              type,
              build,
              title = sql`name`,
              subtitle = sql`description`,
              meta,
              parent,
              calibrationFields,
            },
            index,
          ) => {
            const listing = build();
            // The same collation and tie-breaks must determine which rows survive both limits.
            const rows = order ? listing.$dynamic().orderBy(byName(title), sql`id`) : listing;
            return sql`
              select ${type}::text as type, id, ${title} as title, ${subtitle} as subtitle,
                     ${meta ?? sql`null`}::text as meta, ${parent ?? sql`null`}::jsonb as parent,
                     score, ${index}::int as branch_order,
                     ${calibrationFields ?? sql`null`}::jsonb as calibration_fields
              from (${rows.limit(limit)}) as candidate
            `;
          },
        ),
        sql` union all `,
      );
      const sortKey = order ? byName(sql`title`) : sql`score desc`;
      const rows = await this.database.execute<Candidate>(
        sql`${candidates} order by ${sortKey}, id, branch_order`,
      );

      // Calibration fields must pass the same checks as the calibration's own read before the global cutoff.
      for (const { meta, calibration_fields } of rows) {
        if (calibration_fields) {
          validateRawCalibrationSearchFields({ family: meta, ...calibration_fields });
        }
      }

      return rows
        .slice(0, limit)
        .map(({ branch_order: _order, calibration_fields: _calibrationFields, ...row }) => row);
    });
  }
}
