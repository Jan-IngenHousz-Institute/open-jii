import { Injectable } from "@nestjs/common";
import type { OnModuleInit } from "@nestjs/common";
import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import type { z } from "zod";

import type { FlagUser } from "@repo/analytics";
import {
  zMeasurementColumnsOutput,
  zMeasurementColumnsQueryInput,
  zMeasurementDistinctInput,
  zMeasurementDistinctOutput,
  zMeasurementGetInput,
  zMeasurementPostInput,
  zMeasurementQueryOutput,
} from "@repo/api/domains/experiment/data/bounded-measurements.schema";
import type { MeasurementProjection } from "@repo/api/shared/basic-read";

import { McpCaller } from "../../authorization/mcp-caller";
import { ApiGrantService } from "../../common/modules/mcp/services/auth/api-grant";
import { McpCalls } from "../../common/modules/mcp/services/calls/mcp-calls";
import { publishSchema } from "../../common/modules/mcp/services/catalogue/contract-operations";
import { OperationCatalogue } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import type {
  ProjectRead,
  ProjectedRead,
} from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { OperationGuidance } from "../../common/modules/mcp/services/dispatch/operation-guidance";
import type { Result } from "../../common/utils/fp-utils";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { ReadAgentExperimentDataUseCase } from "../application/use-cases/experiment-data/read-agent-experiment-data";
import { WatchExperimentTablesUseCase } from "../application/use-cases/experiment-data/watch-experiment-tables";
import { measurementResult } from "./measurement-result";
import { registerTableWatch } from "./table-watch";

// A bounded measurement has no dispatch URL. Only the measurement service may execute it.
const bounds =
  " Use only tables from getExperimentTables, including for joins. Send page and pageSize for rows or limit alone with aggregation (at most 100). Returns one table with only reported columns and no storage metadata. For aggregates check data.truncated. For rows, follow nextPage until null, even if cached or separately counted totals suggest otherwise. A full final page leads to an empty page. Pages use the table's default sort column in descending order unless specified. Each call reads current data. Use read_experiment_rows for exact column names containing commas or leading or trailing spaces.";

export function measurementProjection(
  service: Pick<ReadAgentExperimentDataUseCase, "query" | "columns" | "distinct">,
): ProjectRead {
  return function measurementOperation(
    name: string,
    procedure: AnyProcedureContract,
    description: string,
    projection: MeasurementProjection,
  ) {
    const { method, deprecated, inputStructure } = getOpenAPIMeta(procedure) ?? {};
    if (
      deprecated ||
      (method === "GET"
        ? inputStructure === "detailed"
        : method !== "POST" || projection !== "query" || inputStructure !== "detailed")
    )
      return "Unsupported measurement route";

    function bind<I>(
      input: z.ZodType<I>,
      output: z.ZodType,
      execute: (
        reader: typeof service,
        input: I,
        user: FlagUser,
        signal: AbortSignal,
      ) => Promise<Result<unknown>>,
    ): ProjectedRead {
      return {
        name,
        method: method === "POST" ? "POST" : "GET",
        description: projection === "query" ? description + bounds : description,
        inputSchema: publishSchema(input, "input"),
        outputSchema: publishSchema(output, "output"),
        async run(args, user, signal) {
          const parsed = input.safeParse(args);
          if (!parsed.success)
            throw new OperationGuidance(
              400,
              `Invalid input for ${name}. Check the published schema.`,
            );
          return measurementResult(await execute(service, parsed.data, user, signal));
        },
      };
    }
    switch (projection) {
      case "query":
        return bind(
          method === "GET" ? zMeasurementGetInput : zMeasurementPostInput,
          zMeasurementQueryOutput,
          (reader, query, user, signal) => reader.query(query, user, signal),
        );
      case "columns":
        return bind(
          zMeasurementColumnsQueryInput,
          zMeasurementColumnsOutput,
          (reader, query, user, signal) => reader.columns(query, user, signal),
        );
      case "distinct":
        return bind(
          zMeasurementDistinctInput,
          zMeasurementDistinctOutput,
          (reader, query, user, signal) => reader.distinct(query, user, signal),
        );
    }
  };
}
@Injectable()
export class MeasurementTools implements OnModuleInit {
  constructor(
    private readonly catalogue: OperationCatalogue,
    private readonly reader: ReadAgentExperimentDataUseCase,
    private readonly caller: McpCaller,
    private readonly grants: ApiGrantService,
    private readonly calls: McpCalls,
    private readonly dataSource: ExperimentDataSourceService,
    private readonly watch: WatchExperimentTablesUseCase,
  ) {}
  onModuleInit() {
    this.catalogue.registerProjection(measurementProjection(this.reader));
    this.catalogue.stream = {
      name: "experiments.watchExperimentTables",
      register: (server, serving, grant) =>
        registerTableWatch(
          server,
          serving,
          {
            calls: this.calls,
            grants: this.grants,
            caller: this.caller,
            dataSource: this.dataSource,
            watch: this.watch,
          },
          grant,
        ),
    };
  }
}
