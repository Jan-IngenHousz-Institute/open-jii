import { z } from "zod";

import { sanitizeQuestionLabel } from "../../../transforms/label-sanitization.ts";
import { RESERVED_EXPERIMENT_COLUMN_NAMES, zLowercaseId } from "../experiment.schema.ts";

/** Measurement columns custom metadata may match against directly. */
export const MATCHABLE_MEASUREMENT_COLUMNS = ["device_id"] as const;
const METADATA_COLUMN_TARGET_PREFIX = "column:";

function isAllowedMetadataColumnChar(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_";
}

// The lakehouse copy binds a sheet as one statement parameter, and the warehouse refuses a
// statement whose parameters together pass 1,048,576 characters.
export const MAX_METADATA_BYTES = 1_000_000;

// Half of a UTF-16 surrogate pair, which Postgres cannot keep in a jsonb document.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function holdsUnstorableText(value: unknown): boolean {
  if (typeof value === "string") {
    return value.includes("\u0000") || LONE_SURROGATE.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(holdsUnstorableText);
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).some(
      ([key, inner]) => holdsUnstorableText(key) || holdsUnstorableText(inner),
    );
  }
  return false;
}

const zMetadataColumnName = z
  .string()
  .min(1, "Column name is required")
  .max(64, "Column name must be 64 characters or less")
  .refine(
    (s) => Array.from(s).every(isAllowedMetadataColumnChar),
    "Column names can only contain letters, digits, and underscores",
  );

const zMetadataColumn = z.object({
  id: z.string().min(1),
  name: zMetadataColumnName,
  type: z.enum(["string", "number", "date"]),
});

const zMetadataRow = z
  .object({
    _id: z.string().min(1),
  })
  .catchall(z.unknown());

// A sheet as the form edits it and as the API takes it, but for its size.
const zCustomMetadataSheet = z
  .object({
    // Empty allowed: the client auto-generates "Untitled Metadata N" when blank.
    name: z.string().max(120),
    columns: z.array(zMetadataColumn).min(1, "At least one column is required"),
    rows: z.array(zMetadataRow),
    identifierColumnId: z
      .string()
      .min(1, "Identifier column is required")
      .max(64, "Identifier column must be 64 characters or less"),
    experimentQuestionId: z
      .string()
      .min(1, "Experiment question is required")
      .max(64, "Experiment question must be 64 characters or less"),
  })
  .superRefine((blob, ctx) => {
    if (blob.experimentQuestionId.startsWith(METADATA_COLUMN_TARGET_PREFIX)) {
      const column = blob.experimentQuestionId.slice(METADATA_COLUMN_TARGET_PREFIX.length);
      if (!MATCHABLE_MEASUREMENT_COLUMNS.some((allowed) => allowed === column)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["experimentQuestionId"],
          message: `Measurement column must be one of: ${MATCHABLE_MEASUREMENT_COLUMNS.join(", ")}`,
        });
      }
    }

    // Reserved names: would collide with system columns once `custom_metadata`
    // is flattened to top-level by an export sink that requires unique columns.
    blob.columns.forEach((col, idx) => {
      const canonicalName = col.name.toLowerCase();
      if (RESERVED_EXPERIMENT_COLUMN_NAMES.has(canonicalName)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["columns", idx, "name"],
          message: `"${col.name}" is a reserved column name`,
        });
      }
    });

    // Duplicate column names within the same blob: at save time the FE remaps
    // row keys by name, so two columns with the same name silently overwrite
    // each other (last write wins, first column's data is lost).
    const seen = new Map<string, number>();
    blob.columns.forEach((col, idx) => {
      const canonicalName = col.name.toLowerCase();
      const prev = seen.get(canonicalName);
      if (prev !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["columns", idx, "name"],
          message: `Column name "${col.name}" is duplicated`,
        });
      } else {
        seen.set(canonicalName, idx);
      }
    });

    // Postgres keeps no NUL character and no half of a character pair in a jsonb document, in a key
    // or in a value. Reported on the field that holds it, so the form can show it there.
    Object.entries(blob).forEach(([field, value]) => {
      if (holdsUnstorableText(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: "A cell holds a character that cannot be saved, such as a hidden null character",
        });
      }
    });

    // identifierColumnId must reference a real column on this blob.
    // Compared against `column.id` so the same schema validates both shapes:
    // FE editing-time (id is `col_X`, identifierColumnId is `col_X`) and
    // on-the-wire (id and name are equal after the col-X to name remap).
    if (!blob.columns.some((c) => c.id === blob.identifierColumnId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identifierColumnId"],
        message: `Identifier column "${blob.identifierColumnId}" is not in columns`,
      });
    }
  });

export const zExperimentMetadata = z.object({
  metadataId: z.string().guid(),
  experimentId: z.string().guid(),
  // Response stays loose: legacy records persisted before validation existed
  // may not match the structured shape.
  metadata: z.record(z.string(), z.unknown()),
  createdBy: z.string().guid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const METADATA_TOO_LARGE = "Metadata cannot be larger than 1 MB";

/** Whether a sheet, as it is sent and stored, is past the size the lakehouse copy can take. */
export function exceedsMetadataSize(sheet: unknown): boolean {
  return new TextEncoder().encode(JSON.stringify(sheet)).length > MAX_METADATA_BYTES;
}

/**
 * Custom metadata payload as stored on the wire and persisted to the lakehouse's
 * `experiment_custom_metadata.metadata` (VARIANT) and Postgres's `experiment_metadata_sheets.metadata`
 * (jsonb).
 */
export const zExperimentCustomMetadataPayload = zCustomMetadataSheet.superRefine((blob, ctx) => {
  // Reported on the rows, which make a sheet large, so the form can show it.
  if (exceedsMetadataSize(blob)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["rows"], message: METADATA_TOO_LARGE });
  }
});

/**
 * Compose the sheet's schema with a flow-aware refinement that rejects
 * any column name that collides with a sanitized question label from the
 * experiment's flow. The collision set must be supplied by the caller (the FE
 * form, which already has the flow loaded), since zod cannot read the DB.
 *
 * The identifier column is exempt: it's the column that joins against a
 * question's answers, the pipeline filters it out of `custom_metadata` before
 * the gold tables, and naming it after the question it matches is natural.
 *
 * It leaves the size out: the form edits rows under other keys than it sends, so it measures what
 * it sends with `exceedsMetadataSize` when it saves.
 */
export function makeCustomMetadataFormSchema(reservedQuestionLabels: ReadonlySet<string>) {
  return zCustomMetadataSheet.superRefine((blob, ctx) => {
    blob.columns.forEach((col, idx) => {
      if (col.id === blob.identifierColumnId) return;
      if (reservedQuestionLabels.has(sanitizeQuestionLabel(col.name))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["columns", idx, "name"],
          message: `Column "${col.name}" collides with an existing question label`,
        });
      }
    });
  });
}

export const zCreateExperimentMetadataBody = z.object({
  metadata: zExperimentCustomMetadataPayload,
});

export const zUpdateExperimentMetadataBody = z.object({
  metadata: zExperimentCustomMetadataPayload,
});

export const zExperimentMetadataExperimentPathParam = z.object({
  id: zLowercaseId.describe("ID of the experiment"),
});

export const zExperimentMetadataPathParam = z.object({
  id: zLowercaseId.describe("ID of the experiment"),
  metadataId: zLowercaseId.describe("ID of the metadata record"),
});

export type ExperimentMetadata = z.infer<typeof zExperimentMetadata>;
export type CreateExperimentMetadataBody = z.infer<typeof zCreateExperimentMetadataBody>;
export type UpdateExperimentMetadataBody = z.infer<typeof zUpdateExperimentMetadataBody>;
export type ExperimentCustomMetadataPayload = z.infer<typeof zExperimentCustomMetadataPayload>;
