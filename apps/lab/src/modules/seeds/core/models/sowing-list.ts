import { z } from "zod";

export const SOWING_LIST_MAX_ROWS = 200;

export const SOWING_LIST_MAX_BYTES = 200_000;

export const sowingListInput = z
  .object({
    trialId: z.uuid(),
    sownOn: z.iso.date(),
    csv: z.string().min(1).max(SOWING_LIST_MAX_BYTES),
  })
  .strict();

export type SowingListInput = z.infer<typeof sowingListInput>;

export interface SowingListRow {
  row: number;
  identifier: string;
  replicate: string;
  lotCode: string;
  packetCode: string;
  amount: string;
}

export type SowingListPreviewRow = SowingListRow & {
  id: string;
  unit: string | null;
  errors: string[];
};

export interface SowingListPreview {
  rows: SowingListPreviewRow[];
  alreadyImported: boolean;
  canConfirm: boolean;
}
