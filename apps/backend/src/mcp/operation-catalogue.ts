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
import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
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

function publishedSchema(inputSchema: z.ZodType) {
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
      return { method: "POST", path, body: serializeDraft(parsed.data) };
    },
  };
}

// A validator must see even deeply nested JSON to return its own depth diagnostic.
export function serializeDraft(body: unknown): string {
  const tokens: string[] = [];
  const stack: (string | { value: unknown })[] = [{ value: body }];
  while (stack.length) {
    const next = stack.pop();
    if (typeof next === "string") {
      tokens.push(next);
      continue;
    }
    const value = next?.value;
    if (value === null || typeof value !== "object") {
      tokens.push(JSON.stringify(value === undefined ? null : value));
      continue;
    }
    const array = Array.isArray(value);
    const fields = value as Record<string, unknown>;
    const keys = array
      ? Array.from({ length: value.length }, (_, index) => String(index))
      : Object.keys(fields).filter((key) => fields[key] !== undefined);
    tokens.push(array ? "[" : "{");
    stack.push(array ? "]" : "}");
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      stack.push({ value: fields[key] });
      if (!array) stack.push(JSON.stringify(key) + ":");
      if (i) stack.push(",");
    }
  }
  return tokens.join("");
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
  body?: string;
}
export interface WriteOperation extends OperationDescription {
  method: WriteRequest["method"];
  keyed: boolean;
  replayAction?: "read" | "update" | "share" | "manage" | "contribute";
  targetKind: AgentWrite["targetKind"];
  request(input: unknown): Promise<{ request: WriteRequest; input: Record<string, unknown> }>;
}

function write<D extends Domain>(
  domain: D,
  procedureName: ProcedureName<D>,
  targetKind: AgentWrite["targetKind"],
  description: string,
  options: {
    replayAction?: WriteOperation["replayAction"];
    keyed?: boolean;
    revision?: "expectedRevision" | "expectedVersionId";
  } = {},
): WriteOperation {
  const name = `${domain}.${procedureName}`;
  const procedure = getContractRouter(contract, [domain, procedureName]);
  if (!isContractProcedure(procedure)) throw new Error(`${name} is not a contract procedure.`);
  const { method, path } = procedure["~orpc"].route;
  if (!path || (method !== "POST" && method !== "PATCH" && method !== "PUT"))
    throw new Error(`Invalid write method for ${name}.`);
  const schema: unknown = procedure["~orpc"].inputSchema;
  if (!(schema instanceof z.ZodType)) throw new Error(`Missing write input for ${name}.`);
  const published = publishedSchema(schema);
  if (!published.properties) throw new Error(`Missing input properties for ${name}.`);
  if (options.revision && !(options.revision in published.properties))
    throw new Error(`${name} lacks ${options.revision}.`);
  return {
    name,
    description: options.keyed
      ? description + " Pass idempotencyKey beside input and reuse it for retries."
      : description,
    targetKind,
    method,
    keyed: options.keyed ?? false,
    replayAction: options.replayAction,
    requiredScope: MCP_SCOPES.write,
    inputSchema: published,
    async request(input) {
      const fields = z.record(z.string(), z.unknown()).safeParse(input);
      if (!fields.success) throw new BadRequestException(`Invalid input for ${name}.`);
      if (options.revision && fields.data[options.revision] === undefined)
        throw new BadRequestException(`Supply ${options.revision} for ${name}.`);
      const parsed = schema.safeParse(fields.data);
      if (!parsed.success)
        throw new BadRequestException(
          `Invalid input for ${name}.\n${z.prettifyError(parsed.error)}`,
        );
      const data = z.record(z.string(), z.unknown()).parse(parsed.data);
      const encoded = await codec.encode([domain, procedureName], data, { context: {} });
      const target = path.replace(/\{([^}]+)\}/g, (_match, field: string) => {
        const value = data[field];
        if (typeof value !== "string" || !/^[a-zA-Z0-9_-]+$/.test(value))
          throw new BadRequestException(`Invalid ${field} for ${name}.`);
        return value;
      });
      if (encoded.url.pathname !== target || encoded.url.search || encoded.method !== method)
        throw new BadRequestException(`Invalid path for ${name}.`);
      return {
        request: { method, path: target, body: JSON.stringify(encoded.body) },
        input: data,
      };
    },
  };
}

export const DOCUMENT_WRITES: readonly WriteOperation[] = [
  write(
    "protocols",
    "createProtocol",
    "protocol",
    "Create or copy a protocol. Visibility defaults to public.",
    { keyed: true, replayAction: "read" },
  ),
  write(
    "macros",
    "createMacro",
    "macro",
    "Create or copy a macro. Visibility defaults to public.",
    { keyed: true, replayAction: "read" },
  ),
  write(
    "workbooks",
    "createWorkbook",
    "workbook",
    "Create or copy a workbook draft. Visibility defaults to public.",
    { keyed: true, replayAction: "read" },
  ),
];

function experimentWrite(
  name: ProcedureName<"experiments">,
  description: string,
  options?: { keyed?: boolean; replayAction?: WriteOperation["replayAction"] },
) {
  return write("experiments", name, "experiment", description, options);
}

export const EXTENDED_WRITES: readonly WriteOperation[] = [
  experimentWrite(
    "createExperiment",
    "Create an experiment. Visibility defaults to public. Review members and any workbook for field devices.",
    { keyed: true, replayAction: "read" },
  ),
  experimentWrite(
    "updateExperiment",
    "Update experiment settings. Review visibility of contributor details and any embargo.",
  ),
  experimentWrite("addExperimentLocations", "Add locations to an experiment.", {
    keyed: true,
    replayAction: "manage",
  }),
  experimentWrite("updateExperimentLocations", "Replace the experiment's locations."),
  experimentWrite("createExperimentMetadata", "Create a metadata table for an experiment.", {
    keyed: true,
    replayAction: "manage",
  }),
  experimentWrite("updateExperimentMetadata", "Edit an experiment metadata table."),
  experimentWrite("createExperimentDashboard", "Create a dashboard for an experiment.", {
    keyed: true,
    replayAction: "manage",
  }),
  experimentWrite("updateExperimentDashboard", "Edit an experiment dashboard."),
  experimentWrite("createExperimentVisualization", "Create a chart for an experiment.", {
    keyed: true,
    replayAction: "manage",
  }),
  experimentWrite("updateExperimentVisualization", "Update a chart for an experiment."),
  experimentWrite("createFlow", "Create the experiment flow.", {
    keyed: true,
    replayAction: "manage",
  }),
  experimentWrite("updateFlow", "Update the experiment flow."),
  experimentWrite("addAnnotation", "Annotate an experiment data row.", {
    keyed: true,
    replayAction: "contribute",
  }),
  experimentWrite("addAnnotationsBulk", "Annotate several experiment data rows.", {
    keyed: true,
    replayAction: "contribute",
  }),
  experimentWrite("updateAnnotation", "Edit an existing measurement annotation."),
  experimentWrite("initiateExport", "Start an experiment data export.", {
    keyed: true,
    replayAction: "read",
  }),
  experimentWrite(
    "attachWorkbook",
    "Attach a workbook to an experiment. This can publish a version and change what field devices run.",
  ),
  experimentWrite(
    "detachWorkbook",
    "Detach the experiment workbook. This changes what field devices run.",
  ),
  write("macros", "addCompatibleProtocols", "macro", "Link compatible protocols to a macro.", {
    keyed: true,
    replayAction: "update",
  }),
  write("protocols", "addCompatibleMacros", "protocol", "Link compatible macros to a protocol.", {
    keyed: true,
    replayAction: "update",
  }),
  experimentWrite("setVisibility", "Publish an experiment. Public visibility cannot be reversed."),
  write(
    "macros",
    "setVisibility",
    "macro",
    "Publish a macro. Public visibility cannot be reversed.",
  ),
  write(
    "protocols",
    "setVisibility",
    "protocol",
    "Publish a protocol. Public visibility cannot be reversed.",
  ),
  write(
    "workbooks",
    "setVisibility",
    "workbook",
    "Publish a workbook. Public visibility cannot be reversed.",
  ),
  write(
    "sharing",
    "createGrant",
    "grant",
    "Grant or change access for a user, team or organization. The grantee may be notified.",
    { keyed: true, replayAction: "share" },
  ),
  write("sharing", "updateGrant", "grant", "Change the role on a direct grant."),
  write(
    "users",
    "createInvitation",
    "invitation",
    "Email an experiment invitation. Confirm the recipient, experiment and access tier before sending.",
    { keyed: true, replayAction: "manage" },
  ),
  experimentWrite(
    "createJoinCode",
    "Issue a join code for the experiment. A new code replaces the existing one.",
    { keyed: true, replayAction: "share" },
  ),
  experimentWrite("redeemJoinCode", "Join an experiment with the provided join code."),
  experimentWrite("createJoinRequest", "Request access to an experiment.", {
    keyed: true,
    replayAction: "read",
  }),
  experimentWrite("approveJoinRequest", "Approve a request to join the experiment."),
  experimentWrite("rejectJoinRequest", "Reject a request to join the experiment."),
  write(
    "organizations",
    "createOrganizationJoinRequest",
    "organization",
    "Request membership in this organization.",
    { keyed: true, replayAction: "read" },
  ),
  write(
    "organizations",
    "decideOrganizationJoinRequest",
    "organization",
    "Approve or reject an organization membership request.",
  ),
];
export const WRITE_OPERATIONS: readonly WriteOperation[] = [...DOCUMENT_WRITES, ...EXTENDED_WRITES];
