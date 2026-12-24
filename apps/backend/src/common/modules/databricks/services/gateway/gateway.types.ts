import { z } from "zod";

export const embeddingsResponseSchema = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()) })),
});

/** Only these say something about the text that was sent. Every other status is a fault in between. */
export const isRefusal = (status: number | null | undefined) =>
  status === 400 || status === 413 || status === 422;
