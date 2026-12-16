import { registerAs } from "@nestjs/config";

/**
 * ORCID configuration: the sign-in client, which the record reads also use for a
 * read-public token. All optional: without a client, public records are read anonymously.
 */
export default registerAs("orcid", () => ({
  clientId: process.env.AUTH_ORCID_ID,
  clientSecret: process.env.AUTH_ORCID_SECRET,
  environment: process.env.AUTH_ORCID_ENVIRONMENT === "sandbox" ? "sandbox" : "production",
}));
