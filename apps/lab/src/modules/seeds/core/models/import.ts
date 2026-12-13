import { z } from "zod";

export const SEED_IMPORT_FORMAT = "seed-csv-v1";
export const SEED_IMPORT_BYTES = 256 * 1024;
export const SEED_IMPORT_ROWS = 1000;
export const seedImportColumns = [
  "genotype_code",
  "genotype_name",
  "lot_code",
  "packet_code",
  "unit",
  "opening_amount",
  "origin_trial",
  "origin_year",
  "origin_site",
  "origin_plot",
  "origin_replicate",
  "agreement_summary",
  "agreement_url",
  "storage_room",
  "storage_cabinet",
  "storage_box",
] as const;
export type SeedImportColumn = (typeof seedImportColumns)[number];
export type SeedImportCells = Record<SeedImportColumn, string>;
export interface SeedImportFields {
  genotypeCode: string | null;
  genotypeName: string | null;
  lotCode: string;
  packetCode: string;
  unit: "grams" | "seeds";
  amount: string | null;
  originTrial: string | null;
  originYear: number | null;
  originSite: string | null;
  originPlot: string | null;
  originReplicate: string | null;
  agreementSummary: string | null;
  agreementUrl: string | null;
  room: string | null;
  cabinet: string | null;
  box: string | null;
}
export interface ParsedSeedImportRow {
  row: number;
  cells: SeedImportCells;
  errors: string[];
  fields: SeedImportFields | null;
}
export type SeedImportPreviewRow = Omit<ParsedSeedImportRow, "fields"> & {
  state: "new" | "matching" | "error";
  genotypeId: string | null;
  lotId: string | null;
  packetId: string | null;
  placeId: string | null;
};
export interface SeedImportPreview {
  digest: string;
  previewHash: string;
  errors: string[];
  rows: SeedImportPreviewRow[];
  alreadyImported: boolean;
  importId: string | null;
}
export const previewSeedImportSchema = z
  .object({ text: z.string().max(SEED_IMPORT_BYTES) })
  .strict();
export const commitSeedImportSchema = previewSeedImportSchema
  .extend({
    requestId: z.uuid(),
    previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type CommitSeedImport = z.infer<typeof commitSeedImportSchema>;

export const seedImportTemplate = `${[
  "# Provisional Seeds CSV v1: units are grams or seeds; grams allow 3 decimals; seeds require whole numbers.",
  "# Explicit lot/packet codes; preserve codes/plots as text. Blank = unknown; 0 = known empty. Existing lots: leave opening amount blank. Existing exact storage paths only.",
  seedImportColumns.join(","),
].join("\n")}\n`;
