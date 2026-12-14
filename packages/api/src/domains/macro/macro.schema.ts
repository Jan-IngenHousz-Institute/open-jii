import { z } from "zod";

import {
  zListFilter,
  zListSort,
  zPaginated,
  zPaginationQuery,
  zResourceScope,
} from "../../shared/listing.ts";
import { zRowRevision, zIdempotencyKey } from "../../shared/revision.ts";
import { zResourceCapabilities } from "../authorization/capabilities.schema.ts";
import { zResourceSeries } from "../metrics/metrics.schema.ts";
import { zVisibility } from "../visibility/visibility.schema.ts";

// ── Helpers ──────────────────────────────────────────────────────────
function jsonStringOrValue<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val): unknown => {
    if (typeof val === "string") {
      try {
        return JSON.parse(val);
      } catch {
        // let downstream schema produce the validation error
        return val;
      }
    }
    return val;
  }, schema);
}

// ── Enums ────────────────────────────────────────────────────────────

export const zMacroLanguage = z.enum(["python", "r", "javascript"]);

// Define Zod schemas for macro models
export const zMacro = z.object({
  id: z.string().guid(),
  name: z.string(),
  filename: z.string(),
  description: z.string().nullable(),
  language: zMacroLanguage,
  code: z.string(),
  sortOrder: z.number().nullish(),
  createdBy: z.string().guid(),
  createdByName: z.string().optional(),
  forkedFrom: z.string().guid().nullish(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  revision: zRowRevision.optional(),
  organizationId: z.string().guid().nullable(),
  /**
   * Display name of the owning organization, `null` for a personal workspace.
   * Populated by the detail read only — the lists have no room for it — which is
   * why it is optional rather than required.
   */
  organizationName: z.string().nullish(),
  visibility: z.enum(["private", "public"]),
});
const zMacroListEntry = zMacro.extend({
  /** Left out when the caller asked for `fields: "summary"`. */
  code: z.string().optional(),
  /** Present on the paginated list, which reads it for the rows it returns. */
  activity: zResourceSeries.nullable().optional(),
  /** Compatible protocols the caller can open. Present on the paginated list only. */
  compatibleProtocolCount: z.number().int().nonnegative().optional(),
});

export const zMacroList = z.array(zMacroListEntry);
export type MacroListEntry = z.infer<typeof zMacroListEntry>;

/**
 * A single macro plus the caller's effective capabilities on it. Only the detail
 * route returns this: capabilities cost one `can()` resolution per resource, so
 * list rows deliberately stay plain `zMacro` rather than paying it per row.
 */
export const zMacroDetail = zMacro.extend({
  capabilities: zResourceCapabilities,
});

export const zMacroSort = zListSort(
  z.enum(["name", "language", "protocols", "updated", "activity"]),
);
export type MacroSort = z.infer<typeof zMacroSort>;

// Query parameters
export const zMacroFilterQuery = z
  .object({
    search: z.string().optional(),
    language: zListFilter(zMacroLanguage)
      .optional()
      .describe("Filter macros by language; several values match either"),
    /** @deprecated Alias for `scope: "related"`, removed once web and mobile have migrated. */
    filter: z.enum(["my"]).optional().describe("Deprecated alias for scope=related"),
    scope: zResourceScope.optional().describe("Which slice of the accessible set to return"),
    sort: zMacroSort.optional().describe("Up to two ordered sort criteria"),
    visibility: zListFilter(zVisibility)
      .optional()
      .describe("Filter macros by visibility; several values match either"),
    fields: z
      .enum(["summary", "full"])
      .optional()
      .describe(
        "`summary` leaves each macro's code out of the rows; `full`, the default, keeps it",
      ),
  })
  .merge(zPaginationQuery);

export const zMacroPaginatedList = zPaginated(zMacroListEntry).extend({
  activityAvailable: z.boolean(),
});

/** Array when the caller sent no `page`, envelope when they did. */
export const zMacroListResponse = z.union([zMacroList, zMacroPaginatedList]);

// Path parameters
export const zMacroIdPathParam = z.object({
  id: z.string().guid(),
});

// Request body schemas - includes code for Databricks processing
export const zCreateMacroRequestBody = z.object({
  idempotencyKey: zIdempotencyKey.optional(),
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(255, "Name must be at most 255 characters"),
  description: z.string().optional(),
  language: zMacroLanguage,
  code: z.string().min(1, "Code file content is required"), // Base64 encoded file content
  // Set when this macro is a fork (copy) of another, to record its lineage.
  forkedFrom: z.string().guid().optional(),
  // Optional target organization to create into; defaults to the creator's
  // personal org. The caller must be a member of the given organization.
  organizationId: z.string().guid().optional(),
  // Visibility at creation: defaults to public. Post-create changes go through the
  // dedicated `setVisibility` route only, which is monotonic (private→public); the
  // update body never carries visibility.
  visibility: zVisibility.optional(),
});

export const zUpdateMacroRequestBody = z.object({
  expectedRevision: zRowRevision.optional(),
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(255, "Name must be at most 255 characters")
    .optional(),
  description: z.string().optional(),
  language: zMacroLanguage.optional(),
  code: z.string().optional(), // Base64 encoded file content
});

// Error response
export const zMacroErrorResponse = z.object({
  message: z.string(),
  statusCode: z.number(),
});

// Macro-Protocol compatibility schemas
export const zCompatibleProtocolSummary = z.object({
  id: z.string().guid(),
  name: z.string(),
  family: z.string(),
  createdBy: z.string().guid(),
});

export const zMacroProtocolEntry = z.object({
  macroId: z.string().guid(),
  protocol: zCompatibleProtocolSummary,
  addedAt: z.string().datetime(),
});

export const zMacroProtocolList = z.array(zMacroProtocolEntry);

export const zAddCompatibleProtocolsBody = z.object({
  // Capped so a single request can't fan out into an unbounded set of per-id
  // authorization checks (each link target is read-access validated server-side).
  protocolIds: z.array(z.string().guid()).min(1).max(100),
});

export const zMacroProtocolPathParams = z.object({
  id: z.string().guid(),
  protocolId: z.string().guid(),
});

// ── Single Macro Execution ───────────────────────────────────────────

export const zMacroExecutionRequestBody = z.object({
  data: jsonStringOrValue(z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])),
  // Upstream cell outputs keyed by canonical name, injected into the sandbox as
  // read-only `ctx`. Additive: `data` still carries the nearest output (`json`).
  context: jsonStringOrValue(z.record(z.string(), z.unknown())).optional(),
  timeout: z.number().int().min(1).max(60).optional(),
});

const MAX_INLINE_SCRIPT_BYTES = 1024 * 1024;
const MAX_INLINE_BASE64_LENGTH = Math.ceil(MAX_INLINE_SCRIPT_BYTES / 3) * 4;

export const zInlineMacroExecutionRequestBody = zMacroExecutionRequestBody.extend({
  language: zMacroLanguage,
  code: z
    .base64()
    .min(1)
    .max(MAX_INLINE_BASE64_LENGTH, "Macro source exceeds 1 MiB")
    .superRefine((code, ctx) => {
      if (code.length > MAX_INLINE_BASE64_LENGTH) return;
      try {
        const binary = atob(code);
        if (binary.length > MAX_INLINE_SCRIPT_BYTES) {
          ctx.addIssue({ code: "custom", message: "Macro source exceeds 1 MiB" });
          return;
        }
        if (btoa(binary) !== code) {
          ctx.addIssue({ code: "custom", message: "Expected canonical base64 encoding" });
          return;
        }
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        ctx.addIssue({ code: "custom", message: "Expected base64-encoded UTF-8 source" });
      }
    })
    .describe("Canonical base64 encoding of up to 1 MiB of UTF-8 macro source"),
});

export const zMacroExecutionErrorKind = z.enum([
  "missing_input",
  "runtime_error",
  "timeout",
  "invalid_output",
  "invocation_failed",
]);

const executionDetails = {
  codeSource: z
    .enum(["inline", "saved", "snapshot"])
    .optional()
    .describe(
      "Code supplied by the caller, a live saved macro or a published snapshot. The editor records a failed by-ID request as saved even when no code ran.",
    ),
  codeHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe("SHA-256 of the decoded source bytes selected for this run, in lowercase hex"),
  updatedAt: z
    .string()
    .datetime()
    .optional()
    .describe("Save time of the live macro, absent for published snapshots"),
  error: z.string().optional(),
  errorKind: zMacroExecutionErrorKind.optional(),
  message: z.string().optional(),
  missingKey: z
    .string()
    .optional()
    .describe("Missing top-level input key confirmed by the runtime"),
  availableInputKeys: z
    .array(z.string())
    .optional()
    .describe("Top-level keys of the normalized input object on failure"),
};

export const zMacroExecutionResponse = z.object({
  macro_id: z.string().guid(),
  success: z.boolean(),
  output: z.record(z.string(), z.unknown()).optional(),
  ...executionDetails,
});

// ── Webhook schemas: Macro Batch Execution ──────────────────────────

export const zMacroBatchExecutionItem = z.object({
  id: z.string(),
  macro_id: z.string().guid(),
  data: jsonStringOrValue(z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])),
  // Published workbook version that owns the exact macro snapshot. Optional
  // for legacy/non-workbook callers, which continue to resolve the live macro.
  workbook_version_id: z.string().guid().optional(),
  context: jsonStringOrValue(z.record(z.string(), z.unknown())).optional(),
});

export const zMacroBatchExecutionRequestBody = z.object({
  items: jsonStringOrValue(z.array(zMacroBatchExecutionItem).min(1).max(5000)),
  timeout: z.number().int().min(1).max(60).optional(),
});

export const zMacroBatchExecutionResultItem = z.object({
  id: z.string(),
  macro_id: z.string(),
  success: z.boolean(),
  output: z.record(z.string(), z.unknown()).optional(),
  ...executionDetails,
});

export const zMacroBatchExecutionResponse = z.object({
  success: z.literal(true),
  results: z.array(zMacroBatchExecutionResultItem),
  errors: z.array(z.string()).optional(),
});

export const zMacroBatchWebhookErrorResponse = z.object({
  error: z.string(),
  message: z.string(),
  statusCode: z.number(),
});

// Infer types from Zod schemas
export type MacroLanguage = z.infer<typeof zMacroLanguage>;
export type Macro = z.infer<typeof zMacro>;
export type MacroDetail = z.infer<typeof zMacroDetail>;
export type MacroListItem = z.infer<typeof zMacroListEntry>;
export type MacroList = z.infer<typeof zMacroList>;
export type MacroFilterQuery = z.infer<typeof zMacroFilterQuery>;
export type MacroFilter = MacroFilterQuery["search"];
export type MacroPaginatedList = z.infer<typeof zMacroPaginatedList>;
export type MacroListResponse = z.infer<typeof zMacroListResponse>;
export type MacroIdPathParam = z.infer<typeof zMacroIdPathParam>;
export type CreateMacroRequestBody = z.infer<typeof zCreateMacroRequestBody>;
export type UpdateMacroRequestBody = z.infer<typeof zUpdateMacroRequestBody>;
export type MacroErrorResponse = z.infer<typeof zMacroErrorResponse>;
export type CompatibleProtocolSummary = z.infer<typeof zCompatibleProtocolSummary>;
export type MacroProtocolEntry = z.infer<typeof zMacroProtocolEntry>;
export type MacroProtocolList = z.infer<typeof zMacroProtocolList>;
export type AddCompatibleProtocolsBody = z.infer<typeof zAddCompatibleProtocolsBody>;
export type MacroBatchExecutionItem = z.infer<typeof zMacroBatchExecutionItem>;
export type MacroBatchExecutionRequestBody = z.infer<typeof zMacroBatchExecutionRequestBody>;
export type MacroBatchExecutionResultItem = z.infer<typeof zMacroBatchExecutionResultItem>;
export type MacroBatchExecutionResponse = z.infer<typeof zMacroBatchExecutionResponse>;
export type MacroBatchWebhookErrorResponse = z.infer<typeof zMacroBatchWebhookErrorResponse>;
export type MacroExecutionRequestBody = z.infer<typeof zMacroExecutionRequestBody>;
export type InlineMacroExecutionRequestBody = z.infer<typeof zInlineMacroExecutionRequestBody>;
export type MacroExecutionResponse = z.infer<typeof zMacroExecutionResponse>;

// Wire-format types: what Databricks actually sends before Zod preprocessing.
// Fields wrapped with jsonStringOrValue may arrive as JSON strings.
export interface MacroBatchExecutionWireBody {
  items: MacroBatchExecutionRequestBody["items"] | string;
  timeout?: number;
}
export interface MacroExecutionWireBody {
  data: MacroExecutionRequestBody["data"] | string;
  context?: MacroExecutionRequestBody["context"] | string;
  timeout?: number;
}
