import { z } from "zod";

/** The sign-in client a read-public token is asked for with. */
export interface OrcidClient {
  clientId: string;
  clientSecret: string;
}

export const orcidConfigSchema = z
  .object({
    // Optional together: without a client, public records are read anonymously.
    clientId: z.string().min(1).optional(),
    clientSecret: z.string().min(1).optional(),
    environment: z.enum(["production", "sandbox"]),
  })
  .refine((config) => (config.clientId === undefined) === (config.clientSecret === undefined), {
    message: "AUTH_ORCID_ID and AUTH_ORCID_SECRET are set together or not at all",
  });

export type OrcidConfig = z.infer<typeof orcidConfigSchema>;
