import { z } from "zod";

const uuid = z.uuid();
const window = {
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
};
export const requestCommand = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("createRequest"),
    requesterPersonId: uuid,
    projectId: uuid.nullable().default(null),
    typeId: uuid,
    quantity: z.number().int().min(1).max(1000),
    locationId: uuid,
    ...window,
    notes: z.string().max(10000).default(""),
  }),
  z.object({
    action: z.literal("decideRequest"),
    id: uuid,
    decision: z.enum(["approved", "declined", "cancelled"]),
  }),
  z.object({
    action: z.literal("reserve"),
    tag: z.string().min(1),
    personId: uuid,
    projectId: uuid.nullable().default(null),
    locationId: uuid,
    ...window,
    purpose: z.string().max(10000).default(""),
    notes: z.string().max(10000).default(""),
  }),
  z.object({ action: z.literal("cancelReservation"), id: uuid }),
  z.object({
    action: z.literal("checkoutReservation"),
    id: uuid,
    requestId: uuid.nullable().default(null),
  }),
]);
export type RequestCommand = z.input<typeof requestCommand>;
export const capacityQuery = z.object({
  typeId: uuid,
  ...window,
  excludeRequestId: uuid.nullable().default(null),
});
export type RequestCommandData = z.output<typeof requestCommand>;
