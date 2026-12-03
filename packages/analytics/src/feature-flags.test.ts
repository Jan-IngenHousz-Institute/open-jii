import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { FEATURE_FLAGS, flagPersonProperties } from "./feature-flags.ts";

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

  it("keeps the first MCP rollout disabled with a single dev condition", () => {
    expect(managedFlags).toMatchObject({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: {
        active: false,
        filters: {
          groups: [
            {
              properties: [{ key: "environment", type: "person", value: "dev", operator: "exact" }],
              rollout_percentage: 100,
            },
          ],
        },
      },
    });
  });
});

describe("flagPersonProperties", () => {
  it("joins the organization ids into one string a 'contains' condition can match", () => {
    expect(
      flagPersonProperties({ email: "ana@example.com", organizationIds: ["org-qa", "org-lab"] }),
    ).toEqual({ email: "ana@example.com", organization_ids: "org-qa,org-lab" });
  });

  it("leaves the email out when there is none to send", () => {
    expect(flagPersonProperties({ organizationIds: ["org-qa"] })).toEqual({
      organization_ids: "org-qa",
    });
  });
});
