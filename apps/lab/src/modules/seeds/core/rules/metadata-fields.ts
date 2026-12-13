import { seedMetadataFields, seedMetadataSelectionSchema } from "../models/metadata.ts";
import type { SeedMetadataField } from "../models/metadata.ts";
import { metadataInput } from "./metadata-input.ts";

export function orderedMetadataFields(raw: unknown): SeedMetadataField[] {
  const selected = metadataInput(seedMetadataSelectionSchema, raw);
  return seedMetadataFields.filter((key) => selected.includes(key));
}
