import { SHA256, enc } from "crypto-js";

// Mirrors backend generateHashedFilename (macros/core/models/macro.model.ts):
// The backend hashes a lowercase UUID even when the workbook spells it differently.
export function deriveMacroFilename(macroId: string): string {
  return `macro_${SHA256(macroId.toLowerCase()).toString(enc.Hex).substring(0, 12)}`;
}
