import { z } from "zod";

const stockInput = {
  requestId: z.uuid(),
  packetId: z.uuid(),
  amount: z.string().min(1, "Enter an amount").max(24),
  reason: z.string().trim().min(1, "Enter a reason").max(2000),
};
export const recordSeedStockSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...stockInput, kind: z.literal("receipt") }),
  z.strictObject({ ...stockInput, kind: z.literal("withdrawal") }),
  z.strictObject({
    ...stockInput,
    kind: z.literal("correction"),
    correction: z.enum(["delta", "count_reset"]),
    correctsMovementId: z.uuid(),
  }),
]);
export type RecordSeedStockInput = z.infer<typeof recordSeedStockSchema>;
