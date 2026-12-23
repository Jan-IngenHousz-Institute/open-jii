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

  it("keeps dev access and requires the consent-capable backend for any prod rollout", () => {
    const rollout = z.object({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: z.object({
        filters: z.object({ groups: z.array(z.unknown()) }),
      }),
    });
    const flags = rollout.parse(managedFlags);
    const { groups } = flags[FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS].filters;
    const exact = (key: string, value: string) => ({
      key,
      type: "person",
      value,
      operator: "exact",
    });
    const dev = { properties: [exact("environment", "dev")], rollout_percentage: 100 };
    const prod = {
      properties: [exact("environment", "prod"), exact("backend_capability", "mcp-api-consent-v1")],
      rollout_percentage: 100,
    };

    // Rolling back to just the dev group must stay possible.
    expect(groups).toContainEqual(dev);
    for (const group of groups) expect([dev, prod]).toContainEqual(group);
  });

  it("defaults external agent access to off", () => {
    expect(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]).toBe(false);
  });

  it("defaults the public assistant page to off, on a flag of its own", () => {
    expect(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PUBLIC_ASSISTANT_PAGE]).toBe(false);
    expect(FEATURE_FLAGS.PUBLIC_ASSISTANT_PAGE).not.toBe(FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS);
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
