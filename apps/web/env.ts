import { z } from "zod";

const labOrigin =
  process.env.NEXT_PUBLIC_ENVIRONMENT === "prod"
    ? "https://lab.openjii.org"
    : process.env.NEXT_PUBLIC_ENVIRONMENT === "dev"
      ? "https://lab.dev.openjii.org"
      : "http://localhost:3100";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  NEXT_PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_API_URL: z.string().url().default("http://localhost:3020"),
  NEXT_PUBLIC_DOCS_URL: z.string().url().default("http://localhost:3010"),
  NEXT_PUBLIC_STATUS_URL: z.string().url().default("http://localhost:3030"),
  NEXT_PUBLIC_EQUIPMENT_URL: z.string().url().default(labOrigin),
  // The ORCID site record links point at; set to the sandbox when sign-in uses it.
  NEXT_PUBLIC_ORCID_URL: z.string().url().default("https://orcid.org"),
  // Devices this organization owns link to Lab; unset hides the link.
  NEXT_PUBLIC_JII_ORGANIZATION_ID: z.string().uuid().optional(),
  NEXT_PUBLIC_ENABLE_DEVTOOLS: z.enum(["true", "false"]).default("true"),
  // Allows ?mockDevices=1 to offer fake IoT devices outside dev builds (e2e).
  NEXT_PUBLIC_ENABLE_MOCK_DEVICES: z.enum(["true", "false"]).default("false"),
  // Dev and prod builds are both production builds, so NODE_ENV cannot tell them apart.
  NEXT_PUBLIC_ENVIRONMENT: z.enum(["local", "dev", "prod"]).default("local"),
  // PostHog configuration - Optional for development
  NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
  NEXT_PUBLIC_POSTHOG_HOST: z.string().url().optional().default("https://eu.i.posthog.com"),
  NEXT_PUBLIC_POSTHOG_UI_HOST: z.string().url().optional().default("https://eu.posthog.com"),
  CONTENTFUL_SPACE_ID: z.string().optional(),
  CONTENTFUL_ACCESS_TOKEN: z.string().optional(),
  CONTENTFUL_PREVIEW_ACCESS_TOKEN: z.string().optional(),
  CONTENTFUL_PREVIEW_SECRET: z.string().optional(),
  CONTENTFUL_SPACE_ENVIRONMENT: z.string().optional().default("master"),
  VERCEL_AUTOMATION_BYPASS_SECRET: z.string().optional(),
});

const parseEnv = () => {
  try {
    // In client components, process.env.NEXT_PUBLIC_* is replaced at build time
    // We need to access it directly to ensure proper bundling
    const rawEnv = {
      NODE_ENV: process.env.NODE_ENV,
      NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
      NEXT_PUBLIC_BASE_URL: process.env.NEXT_PUBLIC_BASE_URL,
      NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
      NEXT_PUBLIC_STATUS_URL: process.env.NEXT_PUBLIC_STATUS_URL,
      NEXT_PUBLIC_EQUIPMENT_URL: process.env.NEXT_PUBLIC_EQUIPMENT_URL,
      NEXT_PUBLIC_ORCID_URL: process.env.NEXT_PUBLIC_ORCID_URL,
      NEXT_PUBLIC_JII_ORGANIZATION_ID: process.env.NEXT_PUBLIC_JII_ORGANIZATION_ID,
      NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
      NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      NEXT_PUBLIC_POSTHOG_UI_HOST: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST,
      VERCEL_AUTOMATION_BYPASS_SECRET: process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
      CONTENTFUL_SPACE_ID: process.env.CONTENTFUL_SPACE_ID,
      CONTENTFUL_ACCESS_TOKEN: process.env.CONTENTFUL_ACCESS_TOKEN,
      CONTENTFUL_PREVIEW_ACCESS_TOKEN: process.env.CONTENTFUL_PREVIEW_ACCESS_TOKEN,
      CONTENTFUL_PREVIEW_SECRET: process.env.CONTENTFUL_PREVIEW_SECRET,
      CONTENTFUL_SPACE_ENVIRONMENT: process.env.CONTENTFUL_SPACE_ENVIRONMENT,
      NEXT_PUBLIC_ENABLE_DEVTOOLS: process.env.NEXT_PUBLIC_ENABLE_DEVTOOLS,
      NEXT_PUBLIC_ENABLE_MOCK_DEVICES: process.env.NEXT_PUBLIC_ENABLE_MOCK_DEVICES,
      NEXT_PUBLIC_ENVIRONMENT: process.env.NEXT_PUBLIC_ENVIRONMENT,
    };

    return envSchema.parse(rawEnv);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const missingKeys = error.issues.map((err) => err.path.join(".")).join(", ");
      throw new Error(`Invalid environment variables: ${missingKeys}`);
    }
    throw error;
  }
};

export const env = parseEnv();
