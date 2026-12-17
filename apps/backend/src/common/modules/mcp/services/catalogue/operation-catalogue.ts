import type { McpServer } from "@modelcontextprotocol/server";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { McpServing } from "@nestjs/mcp";
import { getRouterContract } from "@orpc/contract";
import type { RouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { OpenAPILinkCodec } from "@orpc/openapi/standard";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type { MeasurementProjection } from "@repo/api/shared/basic-read";
import { isPublished } from "@repo/api/shared/publication";

import type { apiGrant } from "../auth/api-grant";
import { MCP_READ_BINDINGS } from "../auth/mcp-tokens";
import type { OperationPrincipal } from "../auth/operation-principal";
import {
  InternalOperationDispatch,
  OperationCancelledException,
} from "../dispatch/internal-operation-dispatch";
import type { OperationCall } from "../dispatch/internal-operation-dispatch";
import { checkedTarget, invalidInput, OperationGuidance } from "../dispatch/operation-guidance";
import { contractOperations, publishSchema } from "./contract-operations";
import type { ContractOperation } from "./contract-operations";
import { operationToolName } from "./operation-name";
import { portableInput, UnsupportedInputShape } from "./portable-input";
import { publishedOperations } from "./published-api";
import type { PublishedOperation } from "./published-api";
import { protectedFields, readPolicy } from "./read-policy";

export interface StreamTool {
  name: string;
  register(
    server: McpServer,
    serving: McpServing,
    grant: Awaited<ReturnType<typeof apiGrant>>,
  ): void;
}

/** The most reads one find_operation call returns, so a broad search cannot pull in every schema. */
export const MAX_OPERATION_MATCHES = 10;

export interface Operation {
  template: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  /** The request path, query included, that the web client sends for this input. */
  requestPath(input: unknown): Promise<string>;
}

export interface ProjectedRead {
  name: string;
  description: string;
  method: "GET" | "POST";
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  run(input: unknown, principal: OperationPrincipal, signal: AbortSignal): Promise<unknown>;
}

export type ProjectRead = (
  name: string,
  procedure: ContractOperation["procedure"],
  description: string,
  projection: MeasurementProjection,
) => ProjectedRead | string;
export type EnrolledRead = Operation | ProjectedRead;

function inputIssue(published: Record<string, unknown>, name: string) {
  try {
    portableInput(published, name);
  } catch (error) {
    if (error instanceof UnsupportedInputShape) return error.message;
    throw error;
  }
}

/** The reason is for local coverage checks, never authorization or client-facing discovery. */
export function assessRead(
  entry: ContractOperation,
  codec: OpenAPILinkCodec<Record<string, never>>,
  project: ProjectRead | undefined,
  router: RouterContract,
): EnrolledRead | string {
  const { name, keys, procedure } = entry;
  if (!isPublished(procedure)) return "Unpublished operation";
  if ("excludedFromBasicReads" in procedure["~orpc"].meta) return "Excluded from basic reads";
  const decision = readPolicy(entry);
  if (typeof decision === "string") return decision;
  const { description } = decision;
  if (decision.projection) {
    if (getRouterContract(router, keys) !== procedure) return "Changed measurement contract";
    if (!project) return "No projection provider";
    const bounded = project(name, procedure, description, decision.projection);
    if (typeof bounded === "string") return bounded;
    if (protectedFields(bounded.inputSchema, true) || protectedFields(bounded.outputSchema, false))
      return "Protected fields";
    return inputIssue(bounded.inputSchema, name) ?? bounded;
  }
  const { input: inputSchema, output } = decision;
  const template = getOpenAPIMeta(procedure)?.path;
  if (!template) return "Missing path";
  const pathPattern = new RegExp(
    `^${template
      .split(/\{[^}]+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/.][^/]*")}$`,
  );

  let published: Record<string, unknown>,
    outputSchema: Record<string, unknown>,
    asPublished: z.ZodType;
  try {
    published = publishSchema(inputSchema, "input");
    outputSchema = publishSchema(output, "output");
    if (protectedFields(published, true) || protectedFields(outputSchema, false))
      return "Protected fields";
    asPublished = z.fromJSONSchema(published);
  } catch {
    return "Not representable as JSON Schema";
  }
  const issue = inputIssue(published, name);
  if (issue) return issue;
  return {
    name,
    template,
    description,
    inputSchema: published,
    outputSchema,
    async requestPath(input) {
      const typed = asPublished.safeParse(input);
      if (!typed.success) throw invalidInput(published, typed.error);
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw invalidInput(published, parsed.error);
      // Only the parsed value is sent, so a field the contract does not name never reaches the route.
      const encoded = await codec
        .encodeInput(parsed.data, keys, { context: {} })
        .catch((error: unknown) => {
          if (
            error instanceof TypeError &&
            (error.message.startsWith('Path params cannot form "." or ".." segments') ||
              /^Path param "[^"]+" cannot be empty /.test(error.message))
          )
            throw new OperationGuidance(400, "Invalid input. Check the request path.");
          throw error;
        });
      const url = new URL(String(encoded.url), "http://127.0.0.1");
      if (encoded.method !== "GET" || url.origin !== "http://127.0.0.1" || url.hash)
        throw new Error("Invalid operation target.");
      if (!pathPattern.test(url.pathname)) {
        throw new OperationGuidance(400, "Invalid input. Check the request path.");
      }
      return checkedTarget(url, published);
    },
  };
}

export function buildReadCatalogue(
  router: RouterContract,
  project?: ProjectRead,
  entries = contractOperations(router),
): readonly EnrolledRead[] {
  const codec = new OpenAPILinkCodec<Record<string, never>>(router);
  const reads: EnrolledRead[] = [];
  for (const entry of entries) {
    const decision = assessRead(entry, codec, project, router);
    if (typeof decision !== "string") reads.push(decision);
  }
  return reads;
}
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
  operations: readonly (EnrolledRead | PublishedOperation)[],
  limit = MAX_OPERATION_MATCHES,
) {
  const exact = operations.find(({ name }) => name === query.trim());
  const queryWords = words(query);
  const terms = [
    ...new Set(queryWords.map((term) => (term.length > 3 ? term.replace(/s$/, "") : term))),
  ].filter((term) => term.length > 1);
  const ranked = exact
    ? [exact]
    : operations
        .map((operation) => {
          const index = words(`${operation.name} ${operation.description}`);
          const score = terms.filter((term) => index.some((word) => word.startsWith(term))).length;
          // Prefer the requested resource in the procedure name, e.g. compatible
          // macros vs compatible protocols. Domain names occur in both directions.
          const procedure = words(operation.name.split(".").at(-1) ?? "");
          const direct = procedure.filter((word) => queryWords.includes(word)).length;
          return { operation, score, direct };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.direct - a.direct || b.score - a.score)
        .filter(
          ({ score, direct }, _index, [best]) => (score + direct) * 2 > best.score + best.direct,
        )
        .map(({ operation }) => operation);

  return ranked.slice(0, limit).map((operation) => ({
    name: operation.name,
    description: operation.description,
    inputSchema: operation.inputSchema,
    outputSchema: operation.outputSchema,
    ...("requiredScope" in operation ? { requiredScope: operation.requiredScope } : {}),
  }));
}

@Injectable()
export class OperationCatalogue {
  private initialized = false;
  private project?: ProjectRead;
  private readonly byName = new Map<string, EnrolledRead>();
  private readonly names = new Map<string, string>();
  private readonly methods = new Map<string, string>();
  private readonly entries = contractOperations();
  readonly api = publishedOperations(contract, this.entries);
  private readonly byApiName = new Map(this.api.map((op) => [op.name, op]));
  stream?: StreamTool;
  published(name: string) {
    return this.byApiName.get(name);
  }

  constructor(
    @Inject(MCP_READ_BINDINGS) private readonly bindings: ReadonlyMap<string, boolean>,
    private readonly dispatch: InternalOperationDispatch,
  ) {}

  registerProjection(project: ProjectRead) {
    if (this.initialized) throw new Error("Read catalogue already initialized");
    if (this.project) throw new Error("Duplicate read projection provider");
    this.project = project;
  }

  // Domains contribute their providers during module initialization. Freeze the
  // exposed set only once all modules have initialized, before the first call.
  initialize() {
    if (this.initialized) throw new Error("Read catalogue already initialized");
    this.initialized = true;
    const candidates = buildReadCatalogue(contract, this.project, this.entries);
    for (const read of candidates) {
      if ("run" in read || this.bindings.get(read.template)) this.byName.set(read.name, read);
    }
    for (const op of [...this.reads, ...this.api]) {
      this.names.set(operationToolName(op.name), op.name);
      this.methods.set(op.name, "method" in op ? op.method : "GET");
    }
    if (this.stream) {
      this.names.set(operationToolName(this.stream.name), this.stream.name);
      this.methods.set(this.stream.name, "GET");
    }
  }
  get reads(): readonly EnrolledRead[] {
    return Array.from(this.byName.values());
  }
  get logNames(): { tools: ReadonlyMap<string, string>; methods: ReadonlyMap<string, string> } {
    return { tools: this.names, methods: this.methods };
  }
  toolOperation(tool: string) {
    return this.names.get(tool);
  }
  method(name: string) {
    return this.methods.get(name);
  }
  find(query: string, grant?: { write: boolean }) {
    return findOperations(
      query,
      grant ? this.api.filter((op) => grant.write || !op.mutation) : this.reads,
    );
  }
  read(name: string) {
    return lookupRead(name, this.byName);
  }
  async send(
    operation: EnrolledRead,
    input: unknown,
    principal: OperationPrincipal,
    caller: OperationCall & { signal: AbortSignal },
  ) {
    if ("run" in operation) {
      const result = await operation.run(input, principal, caller.signal);
      if (caller.signal.aborted) throw new OperationCancelledException();
      return result;
    }
    const path = await operation.requestPath(input);
    if (caller.signal.aborted) throw new OperationCancelledException();
    return this.dispatch.get(path, principal, caller);
  }
}

export function lookupRead(name: string, reads: ReadonlyMap<string, EnrolledRead>) {
  const operation = reads.get(name);
  if (!operation) {
    throw new NotFoundException(
      "That is not a read this tool can run. Use find_operation to find one.",
    );
  }
  return operation;
}
