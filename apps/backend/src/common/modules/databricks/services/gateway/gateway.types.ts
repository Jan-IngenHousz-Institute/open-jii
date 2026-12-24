import { z } from "zod";

export const embeddingsResponseSchema = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()) })),
});

/** Who a request to the gateway was made for. */
export interface RequestTags {
  turnId: string;
  userId: string;
  organizationId: string | null;
}

/** The gateway stores the tags with its count of what the request used. */
export function tagHeader({ turnId, userId, organizationId }: RequestTags) {
  const tags = {
    ...{ turn_id: turnId, user_id: userId },
    ...(organizationId && { organization_id: organizationId }),
  };
  return { "Databricks-Ai-Gateway-Request-Tags": JSON.stringify(tags) };
}

/** Only these say something about the text that was sent. Every other status is a fault in between. */
export const isRefusal = (status: number | null | undefined) =>
  status === 400 || status === 413 || status === 422;
