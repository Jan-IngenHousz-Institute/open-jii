import { getProcedureContractOrThrow } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import { zExperimentDataReadBody } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolInput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import type { FetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { zFetchItemType, zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { zSearchResultType } from "@repo/api/domains/search/search.schema";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";

import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantToolName } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import type { AnswerSources } from "../../core/answer-sources";
import { itemSource, itemTypeNamed, itemTypeOf } from "../../core/item-sources";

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
const zQueriedTable = z.tuple([zMatched.extend({ data: zRows.pick({ rows: true }) })]);
const zDistinctValues = z.object({ values: z.array(z.unknown()) });

/** What the input of every read of one table holds, however its operation takes it. */
const zTableRead = zExperimentDataReadBody
  .pick({ tableName: true, filters: true, flagged: true, join: true, aggregation: true })
  .extend({ id: z.string(), column: z.string().optional() });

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
        return this.citeEntries(result) ?? { result };
      case "list_experiments":
        return this.citeEntries(result, "experiment") ?? { result };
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

    const cited = this.citeEntries(result, itemTypeOf(call.name));
    if (cited) return cited;

    const read = dataRead(call.name, call.input, result);
    if (read) return this.whole(await this.data(read), result);

    const domain = zFetchItemType.safeParse(itemTypeNamed(call.name.split(".")[0])).data;
    const id = zWithId.safeParse(call.input).data?.id;
    return this.whole(domain && id ? await this.item(domain, id) : null, result);
  }

  private whole(source: AssistantSource | null, result: unknown): CitedResult {
    return source ? { source: this.sources.add(source), result } : { result };
  }

  /** Numbers each entry of a list, or the result itself when it is one item. Null without an item. */
  private citeEntries(result: unknown, type?: SearchResultType): CitedResult | null {
    if (Array.isArray(result)) {
      const sources = result.map((entry) => itemSource(entry, type));
      if (!sources.some(Boolean)) return null;
      const number = (source: AssistantSource | null, index: number) => {
        const entry: unknown = result[index];
        return source ? { source: this.sources.add(source), ...zFields.parse(entry) } : entry;
      };
      return { result: sources.map(number) };
    }
    const whole = itemSource(result, type);
    if (whole) return this.whole(whole, result);

    const fields = zFields.safeParse(result).data ?? {};
    // A search in one collection names its kind, and holds the list or a page of it.
    const view = zSearchResultType.safeParse(fields.view).data;
    const lists = Object.entries(fields).flatMap(([name, value]) => {
      const canCite = view !== undefined || Array.isArray(value);
      const list = canCite && this.citeEntries(value, view ?? type ?? itemTypeNamed(name));
      return list ? [[name, list.result] as const] : [];
    });
    return lists.length > 0 ? { result: { ...fields, ...Object.fromEntries(lists) } } : null;
  }

  private async data(read: DataRead): Promise<DataSource | null> {
    const { id, tableName, join, aggregation, rows, totalRows } = read;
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
      aggregation: aggregation
        ? { ...aggregation, functions: aggregation.functions?.map(({ alias: _, ...item }) => item) }
        : null,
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

interface DataRead extends z.infer<typeof zTableRead>, Pick<DataSource, "rows" | "totalRows"> {
  filterEvaluatedAt?: string;
}

/** A read of one table, which its input and its result show. */
function dataRead(operation: string, input: unknown, result: unknown): DataRead | null {
  const read = zTableRead.safeParse(contractInput(operation, input)).data;
  if (!read) return null;

  const values = read.column ? zDistinctValues.safeParse(result).data?.values : undefined;
  if (values) return { ...read, rows: values.length, totalRows: null };

  const [table] = zQueriedTable.safeParse(result).data ?? [];
  if (!table) return null;
  const { data, totalRows, filterEvaluatedAt } = table;
  // A summary's rows are its groups, so they say nothing about how many rows matched.
  const matched = read.aggregation ? null : totalRows;
  return { ...read, filterEvaluatedAt, rows: data.rows.length, totalRows: matched };
}

/** The input as the operation's own schema reads it, with the path and the body in one object. */
function contractInput(operation: string, input: unknown): unknown {
  const procedure = getProcedureContractOrThrow(contract, operation.split("."));
  const schema: unknown = procedure["~orpc"].inputSchemas?.[0];
  const read = schema instanceof z.ZodType ? schema.safeParse(input).data : undefined;
  if (getOpenAPIMeta(procedure)?.inputStructure !== "detailed") return read;
  const { params, body } = z
    .object({ params: zFields, body: zFields })
    .partial()
    .parse(read ?? {});
  return { ...params, ...body };
}
