import { BadGatewayException, BadRequestException, NotFoundException } from "@nestjs/common";
import { getContractRouter, isContractProcedure } from "@orpc/contract";
import type { Route } from "@orpc/contract";
import {
  StandardBracketNotationSerializer,
  StandardOpenAPIJsonSerializer,
  StandardOpenAPISerializer,
  StandardOpenapiLinkCodec,
} from "@orpc/openapi-client/standard";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zMacroFilterQuery } from "@repo/api/domains/macro/macro.schema";
import { zProtocolFilterQuery } from "@repo/api/domains/protocol/protocol.schema";
import { zWorkbookFilterQuery } from "@repo/api/domains/workbook/workbook.schema";

/** The most reads one find_operation call returns, so a broad search cannot pull in every schema. */
export const MAX_OPERATION_MATCHES = 10;
/** The longest request path, query included, a read may send. */
export const MAX_OPERATION_REQUEST_BYTES = 8192;

export interface Operation {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The request path, query included, that the web client sends for this input. */
  requestPath(input: unknown): Promise<string>;
  unwrapResult?: (body: unknown) => unknown;
}

type Domain = keyof typeof contract;
type ProcedureName<D extends Domain> = keyof (typeof contract)[D] & string;

// The web client's own encoder (OpenAPILink), so the backend parses a dispatched read exactly as it
// parses the web's request for the same input.
const serializer = new StandardOpenAPISerializer(
  new StandardOpenAPIJsonSerializer(),
  new StandardBracketNotationSerializer({ maxBracketNotationArrayIndex: 4294967294 }),
);
const codec = new StandardOpenapiLinkCodec(contract, serializer, { url: "http://127.0.0.1" });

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
  const inputSchema: unknown = procedure["~orpc"].inputSchema;
  if (!(inputSchema instanceof z.ZodObject)) {
    throw new Error(`${name}: only a GET route with an object input can be enrolled.`);
  }
  return readOperation(name, description, inputSchema, procedure["~orpc"].route, [
    domain,
    procedureName,
  ]);
}

function readOperation<S extends z.ZodObject>(
  name: string,
  description: string,
  inputSchema: S,
  route: Route,
  contractPath: string[],
  adapter?: {
    routeInput(input: z.output<S>): unknown;
    inputField(field: string): string;
  },
): Operation {
  if (route.method !== "GET" || !route.path) {
    throw new Error(`${name}: only a GET route with an object input can be enrolled.`);
  }
  const template = route.path;
  const pathPattern = new RegExp(
    `^${template
      .split(/\{[^}]+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/.][^/]*")}$`,
  );

  const published = z.toJSONSchema(inputSchema, {
    io: "input",
    override({ zodSchema, jsonSchema }) {
      // Zod emits both the GUID pattern and the stricter UUID format. Only the pattern applies.
      if ("format" in zodSchema && zodSchema.format === "guid") delete jsonSchema.format;
    },
  });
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
      const routeInput = adapter ? adapter.routeInput(parsed.data) : parsed.data;
      const { url } = await codec.encode(contractPath, routeInput, { context: {} });
      if (!pathPattern.test(url.pathname)) {
        throw new BadRequestException(`Invalid input for ${name}.`);
      }
      const target = `${url.pathname}${url.search}`;
      if (Buffer.byteLength(target) > MAX_OPERATION_REQUEST_BYTES) {
        const queryField = longestField(url.search);
        const field = adapter ? adapter.inputField(queryField) : queryField;
        throw new BadRequestException(
          `Invalid input for ${name}: the request would be longer than ` +
            `${MAX_OPERATION_REQUEST_BYTES} bytes, most of it \`${field}\`. Shorten \`${field}\`.`,
        );
      }
      return target;
    },
  };
}

const listOperations = {
  protocol: { name: "protocols.listProtocols", schema: zProtocolFilterQuery },
  macro: { name: "macros.listMacros", schema: zMacroFilterQuery },
  workbook: { name: "workbooks.listWorkbooks", schema: zWorkbookFilterQuery },
};

function enrolList(view: keyof typeof listOperations, description: string): Operation {
  const { name, schema } = listOperations[view];
  // The tool keeps the input its callers discovered before the collection GET was retired.
  const input = schema.extend({
    filter: z.enum(["my"]).optional().describe("Deprecated alias for scope=related"),
  });
  const operation = readOperation(
    name,
    description,
    input,
    contract.search.globalSearch["~orpc"].route,
    ["search", "globalSearch"],
    {
      routeInput({ search, filter, scope, ...fields }) {
        return { ...fields, view, query: search, scope: scope ?? (filter ? "related" : undefined) };
      },
      inputField: (field) => (field === "query" ? "search" : field),
    },
  );
  return {
    ...operation,
    unwrapResult(body) {
      if (
        body &&
        typeof body === "object" &&
        "view" in body &&
        body.view === view &&
        "data" in body
      ) {
        return body.data;
      }
      throw new BadGatewayException("The read did not return the expected list.");
    },
  };
}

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
  enrolList(
    "protocol",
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
  enrolList(
    "macro",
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
  enrolList(
    "workbook",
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
 * An exact name returns that read alone. Otherwise reads are ranked by how many of the query's
 * words start a word of their name or description; those matching more than half as many as the
 * best are returned, at most {@link MAX_OPERATION_MATCHES}.
 */
export function findOperations(
  query: string,
  operations: readonly Operation[] = ENROLLED_OPERATIONS,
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

  return ranked
    .slice(0, limit)
    .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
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
