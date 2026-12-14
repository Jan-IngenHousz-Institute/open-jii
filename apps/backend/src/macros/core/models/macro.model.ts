import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { createHash } from "node:crypto";
import { z } from "zod";

import { zRowRevision } from "@repo/api/shared/revision";
import { macros } from "@repo/database";

export function macroCodeHash(base64Code: string): string {
  return createHash("sha256").update(base64Code, "base64").digest("hex");
}

/**
 * Generate a hashed filename based on the macro ID
 */
export function generateHashedFilename(macroId: string): string {
  const hash = createHash("sha256").update(macroId).digest("hex");
  // Use first 12 characters for a reasonable length filename
  return `macro_${hash.substring(0, 12)}`;
}

export const createMacroSchema = createInsertSchema(macros).omit({
  id: true,
  filename: true, // filename is derived from name
  createdAt: true,
  updatedAt: true,
  revision: true,
  createdBy: true,
});

export const updateMacroSchema = createInsertSchema(macros)
  .partial()
  .omit({
    id: true,
    filename: true, // filename is derived from name
    createdAt: true,
    updatedAt: true,
    revision: true,
    createdBy: true,
  })
  .extend({ expectedRevision: zRowRevision.optional() });

export const selectMacroSchema = createSelectSchema(macros).omit({ searchVector: true }).extend({
  revision: zRowRevision.optional(),
  createdByName: z.string().optional(),
  /** Display name of the owning organization; `null` for a personal workspace. */
  organizationName: z.string().nullish(),
});

export type CreateMacroDto = z.infer<typeof createMacroSchema>;
export type UpdateMacroDto = z.infer<typeof updateMacroSchema>;
export type MacroDto = z.infer<typeof selectMacroSchema>;

/** Lean projection for Lambda execution — only the columns needed to run a script. */
export type MacroScript = Pick<MacroDto, "id" | "name" | "language" | "code"> &
  Partial<Pick<MacroDto, "updatedAt">>;
