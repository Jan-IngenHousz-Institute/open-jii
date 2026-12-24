import { z } from "zod";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import {
  zMeasurementDistinctInput,
  zMeasurementGetInput,
  zMeasurementPostInput,
} from "@repo/api/domains/experiment/data/bounded-measurements.schema";
import type { ExperimentDataJoin } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolInput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import type { FetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { zSearchResultType } from "@repo/api/domains/search/search.schema";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";

import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantToolName } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import type { AnswerSources } from "../../core/answer-sources";
import { itemSource, itemTypeOf } from "../../core/item-sources";

type DataSource = Extract<AssistantSource, { kind: "data" }>;
type ItemSource = Extract<AssistantSource, { kind: "item" }>;

export interface CitedResult {
  /** For all of the result. The entries of a list carry their own. */
  source?: number;
  result: unknown;
}

const zWithId = z.object({ id: z.string() });
const zOperationCall = z.object({
  name: z.string(),
  input: z.record(z.string(), z.unknown()).default({}),
});
const zFields = z.record(z.string(), z.unknown());
const zMatched = z.object({ totalRows: z.int(), filterEvaluatedAt: z.string().optional() });
const zRows = zMatched.extend({ rows: z.array(z.unknown()) });
const zQueriedRows = zMatched.extend({ data: zRows.pick({ rows: true }) });
const zDistinctValues = z.object({ values: z.array(z.unknown()) });

// Where the operations put a list that is not the whole result.
const LIST_FIELDS = ["items", "results", "experiments", "organizations", "resources"];

/** Their lists hold items of several kinds, and each says which it is. */
const MIXED_LISTS = ["search.globalSearch", "organizations.listOrganizationResources"];

/** The kinds of item `fetch` can name, by the first word of the operations about them. */
const FETCHED_DOMAINS: Partial<Record<string, FetchItemType>> = {
  experiments: "experiment",
  protocols: "protocol",
  macros: "macro",
  workbooks: "workbook",
};

/** Numbers what one answer's tool results let it cite. */
export class ResultSources {
  private readonly items = new Map<string, ItemSource>();
  /** The names researchers see, by experiment and table identifier. */
  private readonly tables = new Map<string, string>();

  constructor(
    private readonly sources: AnswerSources,
    private readonly fetchItem: (type: FetchItemType, id: string) => Promise<unknown>,
  ) {}

  /** Numbers what the model gets, which can be only a part of what was found. */
  async cite(
    tool: AssistantToolName,
    input: unknown,
    found: unknown,
    result: unknown,
  ): Promise<CitedResult> {
    switch (tool) {
      case "search":
        return this.citeEntries(result);
      case "list_experiments":
        return this.citeEntries(result, "experiment");
      case "fetch":
        return this.whole(this.fetched(result), result);
      case "list_experiment_tables": {
        const id = zWithId.safeParse(input).data?.id;
        if (!id) return { result };
        const { tables } = zListExperimentTablesToolOutput.safeParse(found).data ?? { tables: [] };
        for (const { identifier, displayName } of tables) {
          this.tables.set(`${id}/${identifier}`, displayName);
        }
        return this.whole(await this.item("experiment", id), result);
      }
      case "read_experiment_rows": {
        const read = zReadExperimentRowsToolInput.safeParse(input).data;
        const seen = zRows.safeParse(result).data;
        if (!read || !seen) return { result };
        return this.whole(await this.data({ ...read, ...seen, rows: seen.rows.length }), result);
      }
      case "find_operation":
        return { result };
      case "call_operation":
        return this.citeOperation(input, result);
    }
  }

  private async citeOperation(input: unknown, result: unknown): Promise<CitedResult> {
    const call = zOperationCall.safeParse(input).data;
    if (!call) return { result };

    const type = itemTypeOf(call.name);
    if (type || MIXED_LISTS.includes(call.name)) return this.citeEntries(result, type);

    const read = dataRead(call.name, call.input, result);
    if (read) return this.whole(await this.data(read), result);

    const domain = FETCHED_DOMAINS[call.name.split(".")[0]];
    const id = zWithId.safeParse(call.input).data?.id;
    return this.whole(domain && id ? await this.item(domain, id) : null, result);
  }

  private whole(source: AssistantSource | null, result: unknown): CitedResult {
    return source ? { source: this.sources.add(source), result } : { result };
  }

  /** Numbers each entry of a list, or the result itself when it is one item. */
  private citeEntries(result: unknown, type?: SearchResultType): CitedResult {
    const number = (entry: unknown) => {
      const source = itemSource(entry, type);
      return source ? { source: this.sources.add(source), ...zFields.parse(entry) } : entry;
    };
    if (Array.isArray(result)) return { result: result.map(number) };
    const fields = zFields.safeParse(result).data;
    const whole = itemSource(result, type);
    if (!fields || whole) return this.whole(whole, result);

    // A search in one collection names its kind, and holds the list or a page of it.
    const view = zSearchResultType.safeParse(fields.view).data;
    if (view) return { result: { ...fields, data: this.citeEntries(fields.data, view).result } };
    const field = LIST_FIELDS.find((name) => Array.isArray(fields[name]));
    if (!field) return { result };
    return { result: { ...fields, [field]: this.citeEntries(fields[field], type).result } };
  }

  private async data(read: DataRead): Promise<DataSource | null> {
    const { id, tableName, join, rows, totalRows } = read;
    const experiment = await this.item("experiment", id);
    if (!experiment) return null;
    const nameOf = (table: string) => this.tables.get(`${id}/${table}`) ?? table;
    return {
      kind: "data",
      title: experiment.title,
      path: `${experiment.path}/data`,
      table: nameOf(tableName),
      filters: read.filters ?? [],
      filterEvaluatedAt: read.filterEvaluatedAt ?? null,
      flagged: read.flagged ?? null,
      join: join ? { ...join, tableName: nameOf(join.tableName) } : null,
      column: read.column ?? null,
      ...{ rows, totalRows },
    };
  }

  /** An item by its id, which costs one more read when this answer has not opened it yet. */
  private async item(type: FetchItemType, id: string): Promise<ItemSource | null> {
    const known = this.items.get(`${type}/${id}`);
    if (known) return known;
    try {
      return this.fetched(await this.fetchItem(type, id));
    } catch (error) {
      if (error instanceof AssistantAccessEnded) throw error;
      return null;
    }
  }

  private fetched(result: unknown): ItemSource | null {
    const item = zFetchToolOutput.safeParse(result).data;
    if (!item) return null;
    const { type, id, title, url } = item;
    // The page of an archived experiment has another path than its type and id give.
    const source = { kind: "item", itemType: type, title, path: new URL(url).pathname } as const;
    this.items.set(`${type}/${id}`, source);
    return source;
  }
}

interface DataRead extends Pick<DataSource, "rows" | "totalRows"> {
  id: string;
  tableName: string;
  filters?: DataSource["filters"];
  filterEvaluatedAt?: string;
  flagged?: DataSource["flagged"];
  join?: ExperimentDataJoin;
  column?: string;
}

function dataRead(operation: string, input: unknown, result: unknown): DataRead | null {
  if (operation === "experiments.getDistinctColumnValues") {
    const read = zMeasurementDistinctInput.safeParse(input).data;
    const seen = zDistinctValues.safeParse(result).data;
    return read && seen ? { ...read, rows: seen.values.length, totalRows: null } : null;
  }
  const schemas: Partial<Record<string, z.ZodType<DataQuery>>> = {
    "experiments.getExperimentData": zMeasurementGetInput,
    "experiments.queryExperimentData": zMeasurementPostInput,
  };
  const read = schemas[operation]?.safeParse(input).data;
  const seen = zQueriedRows.safeParse(result).data;
  if (!read || !seen) return null;
  const { data, totalRows, filterEvaluatedAt } = seen;
  // A summary's rows are its groups, so they say nothing about how many rows matched.
  const matched = "aggregation" in read ? null : totalRows;
  return { ...read, filterEvaluatedAt, rows: data.rows.length, totalRows: matched };
}

type DataQuery = z.output<typeof zMeasurementGetInput> | z.output<typeof zMeasurementPostInput>;
