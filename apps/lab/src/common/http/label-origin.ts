export const labOrigins = {
  dev: "https://lab.dev.openjii.org",
  prod: "https://lab.openjii.org",
} as const;

export type LabOrigin = (typeof labOrigins)[keyof typeof labOrigins];

export function hostedLabelOrigin(env: Record<string, string | undefined>): LabOrigin {
  const stage = env.LAB_ENVIRONMENT;
  if (!stage) return labOrigins.prod;
  if ((stage !== "dev" && stage !== "prod") || env.BETTER_AUTH_URL !== labOrigins[stage])
    throw new Error("Label origin does not match LAB_ENVIRONMENT");
  return env.BETTER_AUTH_URL;
}
