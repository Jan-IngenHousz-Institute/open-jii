import { expect, it } from "vitest";

import { hostedLabelOrigin } from "../../../../common/http/label-origin.ts";
import { seedLabelCode, seedLabelSource } from "../models/label.ts";
import { addSeedLabelPackets, seedLabelUrl } from "./label.ts";

it("encodes only the permanent opaque Crockford code at the canonical Lab host", () => {
  expect(seedLabelUrl("S0123ABYZ", hostedLabelOrigin({}))).toBe(
    "https://lab.openjii.org/l/S0123ABYZ",
  );
  for (const [stage, url] of [
    ["dev", "https://lab.dev.openjii.org"],
    ["prod", "https://lab.openjii.org"],
  ]) {
    const env = { LAB_ENVIRONMENT: stage, BETTER_AUTH_URL: url };
    expect(seedLabelUrl("S0123ABYZ", hostedLabelOrigin(env))).toBe(url + "/l/S0123ABYZ");
    expect(() => hostedLabelOrigin({ ...env, BETTER_AUTH_URL: "https://other.invalid" })).toThrow();
  }
  expect(() => hostedLabelOrigin({ LAB_ENVIRONMENT: "other" })).toThrow();
  for (const code of [
    "L-000001",
    "S0123ABIY",
    "S0123ABOY",
    "S0123ABUY",
    "s0123abyz",
    "S0123ABYZ/extra",
    "S0123ABYZ?x=1",
  ])
    expect(seedLabelCode.safeParse(code).success).toBe(false);
});
it("deduplicates queued packets in first-added order and refuses overflow without changing the queue", () => {
  const first = "1e801ce0-7f4f-4c62-b6c0-652d98c06b48",
    second = "376b0d50-41ce-46dd-b058-47e809a289cc";
  const queue = [first];
  expect(addSeedLabelPackets(queue, [second, first, second])).toEqual([first, second]);
  expect(queue).toEqual([first]);
  const full = Array.from(
    { length: 250 },
    (_, i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`,
  );
  expect(() => addSeedLabelPackets(full, [first])).toThrow("250");
  expect(full).toHaveLength(250);
});
it("accepts structural sources without trusting browser ownership or admitting arbitrary fields", () => {
  const id = "1e801ce0-7f4f-4c62-b6c0-652d98c06b48";
  expect(seedLabelSource.parse({ kind: "packets", packetIds: [id] })).toEqual({
    kind: "packets",
    packetIds: [id],
  });
  for (const value of [
    { kind: "packets", packetIds: ["bad"] },
    { kind: "packets", packetIds: [id], organizationId: "other" },
    { kind: "lot", id, collectionId: id },
  ])
    expect(seedLabelSource.safeParse(value).success).toBe(false);
});
