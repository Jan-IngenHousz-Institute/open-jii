import { Inject, Injectable } from "@nestjs/common";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zAssistantItemType } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantChangeKind,
  AssistantItemType,
} from "@repo/api/domains/assistant/assistant.schema";
import { zSharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import type { ResourceAction } from "@repo/auth/access";

import { ROUTE_ACCESS } from "../../../authorization/native-read-bindings";
import type { RouteAccess } from "../../../authorization/native-read-bindings";
import { OperationCatalogue } from "../../../common/modules/mcp/services/catalogue/operation-catalogue";
import {
  declared,
  OperationGuidance,
} from "../../../common/modules/mcp/services/dispatch/operation-guidance";
import { LINKS, OTHER_READS } from "../../core/change-rules";
import type { CurrentRead, LinkWay } from "../../core/change-rules";
import {
  changeEncoded,
  decodeCode,
  encodeCode,
  hasEncodedCode,
  isEncodedCode,
  withPlainCode,
} from "../../core/macro-code";
import { DEFAULT_VISIBILITY, PART_TYPES } from "../../core/repositories/assistant-item.repository";
import type { ItemTarget } from "../../core/repositories/assistant-item.repository";

type Fields = Record<string, unknown>;

export interface ChangeTarget extends ItemTarget {
  /** What the researcher has to be allowed to do with the item. */
  action: ResourceAction;
  /** The input fields that only say which one it is. */
  namedBy: string[];
}

const zFields = z.record(z.string(), z.unknown());
const zProperties = z.object({
  properties: z.record(z.string(), z.looseObject({ default: z.unknown() }).partial()).default({}),
  required: z.array(z.string()).default([]),
});
const zWordlessSchema = z.union([
  z.object({ enum: z.array(z.unknown()) }),
  z.object({ type: z.enum(["boolean", "integer", "number"]) }),
  z.object({ format: z.literal("date-time") }),
]);
const zIds = z.union([z.guid(), z.array(z.guid())]);
const zShared = z.union([
  z.object({ resourceType: zSharingResourceType, resourceId: z.guid() }).transform((input) => ({
    type: input.resourceType,
    id: input.resourceId,
    field: "resourceId",
  })),
  z
    .object({ resourceType: zSharingResourceType, id: z.guid() })
    .transform((input) => ({ type: input.resourceType, id: input.id, field: "id" })),
]);

const LEAVE_PATH = getOpenAPIMeta(contract.sharing.leaveResource)?.path;

const zPartType = z.enum(PART_TYPES);
const zList = z.object({ type: z.literal("array") });

/** The name in the last part of a path that has one, such as `device_group` for `/device-groups`. */
const typeIn = (path: string) =>
  path
    .split("/")
    .findLast((part) => !part.startsWith("{"))
    ?.replace(/s$/, "")
    .replaceAll("-", "_");

const namesIn = (path: string) => Array.from(path.matchAll(/\{(\w+)\}/g), ([, name]) => name);
const propertiesOf = (schema: unknown) => zProperties.parse(schema).properties;

/** The field that names the organization a new item belongs to. */
export const OWNER = "organizationId";

/** What the contract and the route of a change say about it, so no list here has to. */
@Injectable()
export class ChangeRoutesService {
  constructor(
    private readonly catalogue: OperationCatalogue,
    @Inject(ROUTE_ACCESS) private readonly access: RouteAccess,
  ) {}

  /** What it does, for the researcher. */
  describe(operation: string): string {
    const label = this.catalogue.published(operation)?.entry.label ?? operation;
    const words = label.replace(/\biot /i, "").toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /** What the card needs to know to name it, and to warn that it is final. */
  kindOf(operation: string): AssistantChangeKind {
    const { path = "", inputSchema } = this.catalogue.published(operation) ?? {};
    if (this.deletes(operation)) return "delete";
    const sent = Object.keys(propertiesOf(inputSchema)).filter(
      (name) => !namesIn(path).includes(name),
    );
    if (sent.join() === "visibility") return "visibility";
    return sent.includes("granteeId") ? "share" : "other";
  }

  /** Whether it takes away a thing that was made, and not only a link that can be made again. */
  private deletes(operation: string): boolean {
    const { method, path } = this.catalogue.published(operation) ?? {};
    // The route for many at once takes their ids in a body, so its path says what it does.
    if (method === "POST" && path?.endsWith("/bulk-delete")) return true;
    if (!path || method !== "DELETE") return false;
    const list = path.slice(0, path.lastIndexOf("/"));
    const isThing = this.catalogue.api.some(
      (other) => other.path === path && other.method !== "DELETE",
    );
    return (
      isThing && this.catalogue.api.some((other) => other.path === list && this.isNew(other.name))
    );
  }

  /** Whether it makes something new each time, so that a second one like it is a mistake. */
  isNew(operation: string): boolean {
    const { method, path, status, outputSchema } = this.catalogue.published(operation) ?? {};
    if (!path || method !== "POST") return false;
    const hasOwnPath = this.catalogue.api.some(
      (other) =>
        other.path.startsWith(`${path}/`) && /^\{\w+\}$/.test(other.path.slice(path.length + 1)),
    );
    // A list of links is not new: a link can be removed and made again.
    return hasOwnPath ? !zList.safeParse(outputSchema).success : status === 201;
  }

  /** The type of the item it makes, if that is one a card can show. */
  makes(operation: string): AssistantItemType | null {
    const { path } = this.catalogue.published(operation) ?? {};
    if (!path || !this.isNew(operation)) return null;
    return zAssistantItemType.safeParse(typeIn(path)).data ?? null;
  }

  /** Whether the contract lets the input say which revision was read. */
  takesRevision(operation: string): boolean {
    return declared(this.catalogue.published(operation)?.inputSchema, "expectedRevision");
  }

  /**
   * How a change is undone: by its links, or by the old values of an edit that says which revision
   * it replaces. Null for every other change.
   */
  undoWay(operation: string): LinkWay | { kind: "fields" } | null {
    const { method } = this.catalogue.published(operation) ?? {};
    const isEdit = method === "PUT" || method === "PATCH";
    return (
      LINKS[operation] ?? (isEdit && this.takesRevision(operation) ? { kind: "fields" } : null)
    );
  }

  /** The item the input names, if it is one that has access rules. */
  itemIn(operation: string, input: Fields): ChangeTarget | null {
    const { method, path = "" } = this.catalogue.published(operation) ?? {};
    const access = this.access.get(`${method} ${path}`);
    if (access) {
      const { resource: type, action, param = "id" } = access;
      const id = z.guid().safeParse(input[param]).data;
      if (!id) return null;
      const found = this.isNew(operation) ? null : this.partIn(path, input);
      const { part = null, namedBy = [param] } = found ?? {};
      return { item: { type, id }, part, action, namedBy };
    }
    const shared = zShared.safeParse(input).data;
    if (!shared) return null;
    const { type, id, field } = shared;
    const namedBy = ["resourceType", field];
    // Anyone who sees an item can leave it.
    const isLeaving = path === LEAVE_PATH;
    return { item: { type, id }, part: null, action: isLeaving ? "read" : "share", namedBy };
  }

  /** The longest start of the path that can be read and has a revision, if that is a part. */
  private partIn(path: string, input: Fields): Pick<ChangeTarget, "part" | "namedBy"> | null {
    const read = this.catalogue.api
      .filter(
        (other) =>
          other.method === "GET" &&
          `${path}/`.startsWith(`${other.path}/`) &&
          "revision" in propertiesOf(other.outputSchema),
      )
      .toSorted((a, b) => b.path.length - a.path.length)
      .at(0);
    if (!read) return null;
    const type = zPartType.safeParse(typeIn(read.path)).data;
    const names = namesIn(read.path);
    const name = names.at(-1);
    if (!type || !name) return null;
    const isOnlyOne = !read.path.endsWith("}");
    const id = isOnlyOne ? null : z.guid().parse(input[name]);
    return { part: { type, id }, namedBy: names };
  }

  /** The input without what only says which item it is, and which version of it was seen. */
  shownFields(operation: string, input: Fields): Fields {
    const hidden = ["expectedRevision", ...(this.itemIn(operation, input)?.namedBy ?? [])];
    return Object.fromEntries(Object.entries(input).filter(([name]) => !hidden.includes(name)));
  }

  /** The fields with a choice, a number, a date or ids. Any other can hold what somebody wrote. */
  wordlessFields(operation: string, input: Fields): Fields {
    const properties = propertiesOf(this.catalogue.published(operation)?.inputSchema);
    return Object.fromEntries(
      Object.entries(input).filter(
        ([name, value]) =>
          zIds.safeParse(value).success || zWordlessSchema.safeParse(properties[name]).success,
      ),
    );
  }

  /** The input with what the platform would fill in itself, so the researcher sees it. */
  withDefaults(operation: string, input: Fields): Fields {
    const schema = this.catalogue.published(operation)?.inputSchema;
    const { properties, required } = zProperties.parse(schema);
    const defaults: Fields = {};
    for (const [name, schema] of Object.entries(properties)) {
      if (schema.default !== undefined) defaults[name] = schema.default;
    }
    const newType = this.makes(operation);
    const type = zSharingResourceType.safeParse(newType).data;
    if (type && "visibility" in properties) defaults.visibility = DEFAULT_VISIBILITY[type];
    if (!newType) return { ...defaults, ...input };
    // A new item without a list gets an empty one, so both have to count as the same change.
    const isOptional = (name: string) =>
      name in properties && !(name in defaults) && !required.includes(name);
    const given = Object.entries(input).filter(
      ([name, value]) => !(isOptional(name) && Array.isArray(value) && value.length === 0),
    );
    return { ...defaults, ...Object.fromEntries(given) };
  }

  /** Whether the input leaves out who owns the new item. Then it goes to their personal workspace. */
  isForPersonalWorkspace(operation: string, input: Fields): boolean {
    const schema = this.catalogue.published(operation)?.inputSchema;
    return this.isNew(operation) && declared(schema, OWNER) && !(OWNER in input);
  }

  /** The input with the code the model wrote as plain text encoded, as the API takes it. */
  withEncodedCode(operation: string, input: Fields): Fields {
    return changeEncoded(this.catalogue.published(operation)?.inputSchema, input, (code) => {
      if (!isEncodedCode(code)) return encodeCode(code);
      throw new OperationGuidance(400, "Give the code as plain text, not as base64.");
    });
  }

  /** The same fields as a person reads them. */
  withPlainCode(operation: string, fields: Fields): Fields {
    return changeEncoded(this.catalogue.published(operation)?.inputSchema, fields, decodeCode);
  }

  /** What an operation gave, as the model reads it. */
  plainResult(operation: string, result: unknown): unknown {
    const { outputSchema } = this.catalogue.published(operation) ?? {};
    return hasEncodedCode(outputSchema) ? withPlainCode(result) : result;
  }

  /**
   * The read that gives what this change replaces: the one on the same path. Null for a change that
   * replaces nothing that can be read.
   */
  currentRead(operation: string, input: Fields) {
    const read = OTHER_READS[operation] ?? this.samePath(operation);
    if (!read) return null;
    const notValues = [...read.ids, "metadataId", "expectedRevision"];
    const replaced = Object.keys(input).filter(
      (name) => !notValues.includes(name) && (!read.fields || read.fields.includes(name)),
    );
    if (replaced.length === 0) return null;
    return {
      call: {
        name: read.operation,
        input: Object.fromEntries(read.ids.map((name) => [name, input[name]])),
      },
      replaced,
      /** The replaced values in a result of that read. One that it does not hold is left out. */
      valuesIn: (result: unknown): Fields => {
        const values = zFields.safeParse(read.values(result, input)).data ?? {};
        return Object.fromEntries(
          replaced.flatMap((name) => (name in values ? [[name, values[name]]] : [])),
        );
      },
    };
  }

  private samePath(operation: string): CurrentRead | undefined {
    const { method, path } = this.catalogue.published(operation) ?? {};
    if (method !== "PUT" && method !== "PATCH") return undefined;
    const read = this.catalogue.api.find((other) => other.method === "GET" && other.path === path);
    if (!read) return undefined;
    return {
      operation: read.name,
      ids: namesIn(read.path),
      fields: Object.keys(propertiesOf(read.outputSchema)),
      values: (result) => result,
    };
  }
}
