import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS, flagPersonProperties } from "./feature-flags.ts";

// Named so a failure says where to look: the flags PostHog holds are managed in OpenTofu.
const managedFlagsPath = "infrastructure/modules/posthog/flags.json";
const managedFlags: unknown = JSON.parse(
  readFileSync(join(resolve(import.meta.dirname, "../../.."), managedFlagsPath), "utf8"),
);

function keysOf(value: unknown): string[] {
  if (typeof value !== "object" || value === null) {
    throw new Error(`${managedFlagsPath} is not an object of flags`);
  }
  return Object.keys(value);
}

describe("feature flags", () => {
  // A key the code checks but PostHog lacks is a flag that can never switch on.
  it(`checks exactly the flags ${managedFlagsPath} manages`, () => {
    expect(keysOf(managedFlags).sort()).toEqual(Object.values(FEATURE_FLAGS).sort());
  });

  it("requires each external-agent rollout group to target one environment", () => {
    const rollout = z.object({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: z.object({
        filters: z.object({
          groups: z
            .array(
              z.object({
                properties: z.tuple([
                  z.object({
                    key: z.literal("environment"),
                    type: z.literal("person"),
                    value: z.enum(["dev", "prod", "dr", "local"]),
                    operator: z.literal("exact"),
                  }),
                ]),
                rollout_percentage: z.literal(100),
              }),
            )
            .min(1),
        }),
      }),
    });

    expect(rollout.safeParse(managedFlags).error).toBeUndefined();
  });

  it("defaults external agent access to off", () => {
    expect(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]).toBe(false);
  });
});

describe("flagPersonProperties", () => {
  it("joins the organization ids into one string a 'contains' condition can match", () => {
    expect(
      flagPersonProperties({
        email: "ana@example.com",
        organizationIds: ["org-qa", "org-lab"],
        environment: "dev",
      }),
    ).toEqual({ email: "ana@example.com", organization_ids: "org-qa,org-lab", environment: "dev" });
  });

  it("leaves the email out when there is none to send", () => {
    expect(flagPersonProperties({ organizationIds: ["org-qa"], environment: "prod" })).toEqual({
      organization_ids: "org-qa",
      environment: "prod",
    });
  });
});
