import { z } from "zod";

const id = z.uuid().transform((value) => value.toLowerCase());
export const createSeedPlaceSchema = z.strictObject({
  requestId: id,
  name: z
    .string()
    .min(1)
    .max(200)
    .refine((value) => value === value.trim(), "Use a name without surrounding spaces"),
  kind: z.enum(["room", "cabinet", "box"]),
  parentId: id.nullable(),
});
export const removeSeedPlaceSchema = z.strictObject({
  requestId: id,
  placeId: id,
});
export const moveSeedPacketSchema = z.strictObject({
  requestId: id,
  packetId: id,
  toPlaceId: id.nullable(),
  reason: z.string().trim().min(1).max(2000),
});
export type CreateSeedPlaceInput = z.input<typeof createSeedPlaceSchema>;
export type RemoveSeedPlaceInput = z.input<typeof removeSeedPlaceSchema>;
export type MoveSeedPacketInput = z.input<typeof moveSeedPacketSchema>;
