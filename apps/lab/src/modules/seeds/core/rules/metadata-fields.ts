import {
	type SeedMetadataField,
	seedMetadataFields,
	seedMetadataSelectionSchema,
} from "../models/metadata";
import { metadataInput } from "./metadata-input";

export function orderedMetadataFields(raw: unknown): SeedMetadataField[] {
	const selected = metadataInput(seedMetadataSelectionSchema, raw);
	return seedMetadataFields.filter((key) => selected.includes(key));
}
