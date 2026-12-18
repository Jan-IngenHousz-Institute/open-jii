import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";

import { zAgentSearchInput, zAgentSearchOutput, zSearchInput } from "./search.contract.ts";
import { zSearchToolInput } from "./search.tools.schema.ts";

type Input = z.input<typeof zSearchInput>;
type SortField<V extends Input["view"]> = NonNullable<
  Extract<Input, { view?: V }>["sort"]
>[number]["field"];

describe("resource search views", () => {
  it("keeps the full device list inside the web API", () => {
    const devices = { view: "device", status: "registered" };
    expect(zSearchInput.safeParse(devices).success).toBe(true);
    expect(zAgentSearchInput.safeParse(devices).success).toBe(false);
    expect(zAgentSearchOutput.safeParse({ view: "device", data: [] }).success).toBe(false);
    const global = { query: "sensor", types: ["device"] };
    expect(zAgentSearchInput.parse(global)).toEqual(zSearchInput.parse(global));
  });

  it("narrows sort options by view at compile time", () => {
    expectTypeOf<SortField<"global">>().toEqualTypeOf<"name">();
    expectTypeOf<SortField<"macro">>().toEqualTypeOf<
      "name" | "language" | "protocols" | "activity" | "updated"
    >();
    expectTypeOf<"language">().not.toMatchTypeOf<SortField<"experiment">>();
    expectTypeOf<Extract<Input, { view: "experiment" }>>().not.toHaveProperty("filter");
    expectTypeOf<Extract<Input, { view: "device" }>>().not.toHaveProperty("visibility");
    expectTypeOf<Extract<Input, { view: "organization" }>>().not.toHaveProperty("page");
  });

  it.each([
    ["global", "name"],
    ["experiment", "members"],
    ["macro", "language"],
    ["protocol", "family"],
    ["workbook", "usedBy"],
    ["device", "registered"],
    ["organization", "resources"],
  ])("accepts name and %s-specific ordering, rejecting foreign fields", (view, field) => {
    const input = (key: string) => ({
      view,
      query: "leaf",
      sort: [{ field: key, direction: "asc" }],
    });
    expect(zSearchInput.safeParse(input("name")).success).toBe(true);
    expect(zSearchInput.safeParse(input(field)).success).toBe(true);
    expect(zSearchInput.safeParse(input(view === "macro" ? "members" : "language")).success).toBe(
      false,
    );
  });

  it.each([undefined, "", "   "])("treats %j as browsing only for list views", (query) => {
    expect(zSearchInput.parse({ view: "experiment", query, page: 2 }).query).toBeUndefined();
    expect(zSearchInput.safeParse({ query }).success).toBe(false);
    expect(zSearchInput.safeParse({ view: "global", query }).success).toBe(false);
    expect(zSearchToolInput.safeParse({ query }).success).toBe(false);
  });

  it("uses the same global options for the palette and the agent tool", () => {
    const input = {
      query: "leaf",
      types: ["experiment", "protocol"],
      excludeTypes: ["protocol"],
      sort: [{ field: "name", direction: "desc" }],
    };
    expect(zSearchToolInput.parse(input)).toEqual(zSearchInput.parse(input));
    expect(zSearchToolInput.safeParse({ ...input, view: "experiment" }).success).toBe(false);
    expect(zSearchToolInput.safeParse({ ...input, types: "device" }).success).toBe(false);
    expect(zSearchInput.parse({ query: "leaf", types: "device" })).toEqual({
      query: "leaf",
      types: ["device"],
      limit: 20,
    });
  });

  it.each([
    { view: "experiment", filter: "member" },
    { view: "protocol", filter: "my" },
    { view: "macro", filter: "my" },
    { view: "workbook", filter: "my" },
    { view: "experiment", language: "python" },
    { view: "macro", types: ["experiment"] },
    { view: "organization", page: 1 },
    { view: "device", visibility: "public" },
    { view: "organization", query: "a".repeat(201) },
    {
      view: "protocol",
      sort: [
        { field: "name", direction: "asc" },
        { field: "name", direction: "desc" },
      ],
    },
    { view: "unknown" },
    { types: [] },
    { types: ["person"] },
    { sort: [{ field: "description", direction: "asc" }] },
  ])("rejects mismatched or invalid options %o", (options) => {
    expect(zSearchInput.safeParse({ query: "leaf", ...options }).success).toBe(false);
  });
});
