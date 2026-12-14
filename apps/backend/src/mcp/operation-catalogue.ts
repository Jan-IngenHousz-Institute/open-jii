import { BadRequestException, NotFoundException } from "@nestjs/common";
import { getContractRouter, isContractProcedure } from "@orpc/contract";
import {
  StandardBracketNotationSerializer,
  StandardOpenAPIJsonSerializer,
  StandardOpenAPISerializer,
  StandardOpenapiLinkCodec,
} from "@orpc/openapi-client/standard";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zAgentMacroCode } from "@repo/api/domains/agent-change/write.schema";
import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
import { zIdempotencyKey, zRowRevision } from "@repo/api/shared/revision";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

/** The most operations one find_operation call returns, so a broad search cannot pull in every schema. */
export const MAX_OPERATION_MATCHES = 10;
/** The longest request path, query included, a read may send. */
export const MAX_OPERATION_REQUEST_BYTES = 8192;

export interface OperationDescription {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiredScope?: typeof MCP_SCOPES.write;
}

export interface Operation extends OperationDescription {
  /** The request path, query included, that the web client sends for this input. */
  requestPath(input: unknown): Promise<string>;
}

type Domain = keyof typeof contract;
type ProcedureName<D extends Domain> = keyof (typeof contract)[D] & string;

// The web client's own encoder (OpenAPILink), so the backend parses an operation exactly as it
// parses the web's request for the same input.
const serializer = new StandardOpenAPISerializer(
  new StandardOpenAPIJsonSerializer(),
  new StandardBracketNotationSerializer({ maxBracketNotationArrayIndex: 4294967294 }),
);
const codec = new StandardOpenapiLinkCodec(contract, serializer, { url: "http://127.0.0.1" });

function publishedSchema(inputSchema: z.ZodObject) {
  return z.toJSONSchema(inputSchema, {
    io: "input",
    override({ zodSchema, jsonSchema }) {
      // Zod emits both the GUID pattern and the stricter UUID format. Only the pattern applies.
      if ("format" in zodSchema && zodSchema.format === "guid") delete jsonSchema.format;
    },
  });
}

export function enrol<D extends Domain>(
  domain: D,
  procedureName: ProcedureName<D>,
  description: string,
): Operation {
  const name = `${domain}.${procedureName}`;
  const procedure = getContractRouter(contract, [domain, procedureName]);
  if (!isContractProcedure(procedure)) {
    throw new Error(`${name} is not a contract procedure.`);
  }
  const { route } = procedure["~orpc"];
  const inputSchema: unknown = procedure["~orpc"].inputSchema;
  if (route.method !== "GET" || !route.path || !(inputSchema instanceof z.ZodObject)) {
    throw new Error(`${name}: only a GET route with an object input can be enrolled.`);
  }
  const template = route.path;
  const pathPattern = new RegExp(
    `^${template
      .split(/\{[^}]+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/.][^/]*")}$`,
  );

  const published = publishedSchema(inputSchema);
  // The input arrives as JSON, so it is held to the published types before the contract, whose
  // query coercion would otherwise turn a boolean page into 1.
  const asPublished = z.fromJSONSchema(published);
  const invalid = (error: z.ZodError) =>
    new BadRequestException(`Invalid input for ${name}.\n${z.prettifyError(error)}`);

  return {
    name,
    description,
    inputSchema: published,
    async requestPath(input) {
      const typed = asPublished.safeParse(input);
      if (!typed.success) throw invalid(typed.error);
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw invalid(parsed.error);
      // Only the parsed value is sent, so a field the contract does not name never reaches the route.
      const { url } = await codec.encode([domain, procedureName], parsed.data, { context: {} });
      if (!pathPattern.test(url.pathname)) {
        throw new BadRequestException(`Invalid input for ${name}.`);
      }
      const target = `${url.pathname}${url.search}`;
      if (Buffer.byteLength(target) > MAX_OPERATION_REQUEST_BYTES) {
        const field = longestField(url.search);
        throw new BadRequestException(
          `Invalid input for ${name}: the request would be longer than ` +
            `${MAX_OPERATION_REQUEST_BYTES} bytes, most of it \`${field}\`. Shorten \`${field}\`.`,
        );
      }
      return target;
    },
  };
}

export interface ReadPost extends OperationDescription {
  request(input: unknown): { method: "POST"; path: string; body: string };
}

const readPostPaths = new Map([
  ["protocols.validateProtocolJson", "/api/v1/protocols/validate"],
  ["workbooks.validateWorkbookDraft", "/api/v1/workbooks/validate"],
]);

export function enrolReadPost(
  domain: Domain,
  procedureName: string,
  description: string,
): ReadPost {
  const name = `${domain}.${procedureName}`;
  const procedure = getContractRouter(contract, [domain, procedureName]);
  if (!isContractProcedure(procedure)) throw new Error(`${name} is not a contract procedure.`);
  const { route } = procedure["~orpc"];
  const schema: unknown = procedure["~orpc"].inputSchema;
  if (
    route.method !== "POST" ||
    !route.path ||
    readPostPaths.get(name) !== route.path ||
    !(schema instanceof z.ZodObject)
  )
    throw new Error(`${name} is not an allowed read-only POST.`);
  const path = route.path;
  return {
    name,
    description,
    inputSchema: publishedSchema(schema),
    request(input) {
      const parsed = schema.safeParse(input);
      if (!parsed.success)
        throw new BadRequestException(
          `Invalid input for ${name}.\n${z.prettifyError(parsed.error)}`,
        );
      // These routes validate arbitrary nested JSON themselves. Keep it out of the query encoder.
      return { method: "POST", path, body: JSON.stringify(parsed.data) };
    },
  };
}

export const READ_POSTS: readonly ReadPost[] = [];

/** The top-level field that takes the most of an encoded query string. */
function longestField(search: string): string {
  const sizes = new Map<string, number>();
  for (const pair of search.slice(1).split("&")) {
    const field = decodeURIComponent(pair.split("=", 1)[0]).split("[", 1)[0];
    sizes.set(field, (sizes.get(field) ?? 0) + pair.length);
  }
  return [...sizes].sort(([, a], [, b]) => b - a)[0]?.[0] ?? "the path";
}

/**
 * The reads agents may run, by name. Enrol one only with a test that compares its answers and
 * refusals with the web API's, and only once a reviewer has checked that the route writes nothing
 * (no visit, last-opened or analytics write) and reads nothing from the request but the researcher:
 * no session id, active organization, session role or request IP crosses to it. A bridged read
 * arrives from 127.0.0.1, so a route that limits by address must not be enrolled without its own
 * handling.
 */
export const ENROLLED_OPERATIONS: readonly Operation[] = [
  enrol(
    "protocols",
    "listProtocols",
    "List the protocols you can open: your own, your organizations' and public ones. Filter by " +
      "search text, sensor family or visibility; scope `related` keeps only the ones tied to you. " +
      "Send `page` to get one page of `pageSize` rows (default 20, at most 100) with totals; " +
      "without `page` the whole list comes back as an array.",
  ),
  enrol(
    "protocols",
    "listCompatibleMacros",
    "List the macros marked as compatible with a protocol, by the protocol's id. Use it to find " +
      "which macros analyse that protocol's measurements.",
  ),
  enrol(
    "macros",
    "listMacros",
    "List the macros you can open: your own, your organizations' and public ones. Filter by " +
      "search text, language or visibility; scope `related` keeps only the ones tied to you. " +
      "`fields: summary` leaves each macro's code out. Send `page` to get one page of `pageSize` " +
      "rows (default 20, at most 100) with totals; without `page` the whole list comes back.",
  ),
  enrol(
    "macros",
    "listCompatibleProtocols",
    "List the protocols marked as compatible with a macro, by the macro's id. Use it to find " +
      "which protocols produce measurements that macro can analyse.",
  ),
  enrol(
    "workbooks",
    "listWorkbooks",
    "List the workbooks you can open: your own, your organizations' and public ones. Filter by " +
      "search text or visibility; scope `related` keeps only the ones tied to you. Send `page` to " +
      "get one page of `pageSize` rows (default 20, at most 100) with totals; without `page` the " +
      "whole list comes back as an array.",
  ),
  enrol(
    "workbooks",
    "listWorkbookVersions",
    "List the published versions of a workbook, by the workbook's id, with each version's id, " +
      "number and publication time.",
  ),
  enrol(
    "workbooks",
    "getWorkbookVersion",
    "Read one published version of a workbook in full, by the workbook's id and the version's " +
      "id: its cells, metadata and the protocol and macro code it was published with.",
  ),
];

export const READS_WITH_RUN_RESULTS = [
  ...ENROLLED_OPERATIONS,
  enrol(
    "agentChanges",
    "getRunResult",
    "Read your private connected run report by workbookId and optional runId. Omit runId for the latest result. This never runs the workbook.",
  ),
];

function words(value: string): string[] {
  return (
    value
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}

/**
 * An exact name returns that operation alone. Otherwise matches are ranked by how many of the query's
 * words start a word of their name or description; those matching more than half as many as the
 * best are returned, at most {@link MAX_OPERATION_MATCHES}.
 */
export function findOperations(
  query: string,
  operations: readonly OperationDescription[] = ENROLLED_OPERATIONS,
  limit = MAX_OPERATION_MATCHES,
) {
  const exact = operations.find(({ name }) => name === query.trim());
  const terms = [
    ...new Set(words(query).map((term) => (term.length > 3 ? term.replace(/s$/, "") : term))),
  ].filter((term) => term.length > 1);
  const ranked = exact
    ? [exact]
    : operations
        .map((operation) => {
          const index = words(`${operation.name} ${operation.description}`);
          const score = terms.filter((term) => index.some((word) => word.startsWith(term))).length;
          return { operation, score };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .filter(({ score }, _index, [best]) => score * 2 > best.score)
        .map(({ operation }) => operation);

  return ranked.slice(0, limit).map(({ name, description, inputSchema, requiredScope }) => ({
    name,
    description,
    inputSchema,
    ...(requiredScope ? { requiredScope } : {}),
  }));
}

export function enrolledOperation(
  name: string,
  operations: readonly Operation[] = ENROLLED_OPERATIONS,
): Operation {
  const operation = operations.find((candidate) => candidate.name === name);
  if (!operation) {
    throw new NotFoundException(
      `${name} is not a read this tool can run. Use find_operation to find one.`,
    );
  }
  return operation;
}

export interface WriteRequest {
  method: "POST" | "PUT" | "PATCH";
  path: string;
  body: string;
}
export interface WriteOperation extends OperationDescription {
  method: WriteRequest["method"];
  targetKind: AgentWrite["targetKind"];
  request(input: unknown): Promise<{ request: WriteRequest; input: Record<string, unknown> }>;
}

function write<D extends Domain, S extends z.ZodObject>(
  domain: D,
  procedureName: ProcedureName<D>,
  targetKind: AgentWrite["targetKind"],
  schema: S,
  description: string,
): WriteOperation {
  const name = `${domain}.${procedureName}`;
  const procedure = getContractRouter(contract, [domain, procedureName]);
  if (!isContractProcedure(procedure)) throw new Error(`${name} is not a contract procedure.`);
  const { method, path } = procedure["~orpc"].route;
  if (!path || (method !== "POST" && method !== "PATCH" && method !== "PUT"))
    throw new Error(`Invalid write method for ${name}.`);
  return {
    name,
    description,
    targetKind,
    method,
    requiredScope: MCP_SCOPES.write,
    inputSchema: publishedSchema(schema),
    async request(input) {
      const parsed = schema.safeParse(input);
      if (!parsed.success)
        throw new BadRequestException(
          `Invalid input for ${name}.\n${z.prettifyError(parsed.error)}`,
        );
      const data: Record<string, unknown> = parsed.data;
      const body = { ...data };
      delete body.idempotencyKey;
      const encoded = await codec.encode([domain, procedureName], body, { context: {} });
      const target = path.replace("{id}", String(data.id));
      if (encoded.url.pathname !== target || encoded.url.search || encoded.method !== method)
        throw new BadRequestException(`Invalid path for ${name}.`);
      return { request: { method, path: target, body: JSON.stringify(encoded.body) }, input: data };
    },
  };
}

function input<S extends z.ZodObject>(schema: S | undefined): S {
  if (!schema) throw new Error("Missing operation input schema");
  return schema;
}

const createProtocol = input(contract.protocols.createProtocol["~orpc"].inputSchema?.out)
  .extend({ idempotencyKey: zIdempotencyKey })
  .strict();
const updateProtocol = input(contract.protocols.updateProtocol["~orpc"].inputSchema?.out)
  .extend({ expectedRevision: zRowRevision })
  .strict();
const createMacro = input(contract.macros.createMacro["~orpc"].inputSchema?.out)
  .extend({ idempotencyKey: zIdempotencyKey })
  .extend({ code: zAgentMacroCode })
  .strict();
const updateMacro = input(contract.macros.updateMacro["~orpc"].inputSchema?.out)
  .extend({ expectedRevision: zRowRevision })
  .extend({ code: zAgentMacroCode.optional() })
  .strict();
const createWorkbook = input(contract.workbooks.createWorkbook["~orpc"].inputSchema?.out)
  .extend({ idempotencyKey: zIdempotencyKey })
  .strict();
const updateWorkbook = input(contract.workbooks.updateWorkbook["~orpc"].inputSchema?.out)
  .extend({ expectedRevision: zRowRevision })
  .strict();
const publishVersion = input(contract.workbooks.publishWorkbookVersion["~orpc"].inputSchema?.out)
  .extend({ expectedRevision: zRowRevision, idempotencyKey: zIdempotencyKey })
  .strict();
const pinVersion = input(contract.experiments.setWorkbookVersion["~orpc"].inputSchema?.out)
  .extend({ expectedVersionId: z.guid() })
  .strict();

export const WRITE_OPERATIONS: readonly WriteOperation[] = [
  write(
    "protocols",
    "createProtocol",
    "protocol",
    createProtocol,
    "Create or copy a protocol. Visibility defaults to public. Reuse the same idempotencyKey for retries.",
  ),
  write(
    "protocols",
    "updateProtocol",
    "protocol",
    updateProtocol,
    "Edit a protocol at expectedRevision.",
  ),
  write(
    "macros",
    "createMacro",
    "macro",
    createMacro,
    "Create or copy a macro with base64-encoded UTF-8 code and a unique idempotencyKey. Visibility defaults to public.",
  ),
  write(
    "macros",
    "updateMacro",
    "macro",
    updateMacro,
    "Edit a macro at expectedRevision. Send code as base64-encoded UTF-8.",
  ),
  write(
    "workbooks",
    "createWorkbook",
    "workbook",
    createWorkbook,
    "Create or copy a workbook draft with an idempotencyKey. Visibility defaults to public.",
  ),
  write(
    "workbooks",
    "updateWorkbook",
    "workbook",
    updateWorkbook,
    "Edit a workbook draft at expectedRevision. This leaves experiment pins unchanged.",
  ),
  write(
    "workbooks",
    "publishWorkbookVersion",
    "workbook",
    publishVersion,
    "Publish an immutable version of this revision. Existing experiment pins stay unchanged.",
  ),
  write(
    "experiments",
    "setWorkbookVersion",
    "experiment",
    pinVersion,
    "Change the experiment from expectedVersionId to versionId. This changes what field devices run.",
  ),
];
