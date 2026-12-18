import { z } from "zod";

import { portableInput } from "./portable-input";

const name = "samples.observe";
const record = z.object({ id: z.string().describe("Sample identifier") });
const modes = z.union([
  z.object({ mode: z.literal("plot"), x: z.number() }),
  z.object({ mode: z.literal("page"), page: z.number() }),
]);

it("projects an intersection of object unions without multiplying their branches", () => {
  const input = z.intersection(z.union([record, z.object({ id: z.number() })]), modes);
  const schema = z.toJSONSchema(input, { io: "input" });
  expect(schema).toHaveProperty("allOf");
  const document = portableInput(schema, name);
  expect(document).toMatchObject({ type: "object", required: ["id", "mode"] });
  expect(document).not.toHaveProperty("allOf");
  const wire = z.fromJSONSchema(document);
  expect(wire.parse({ id: 2, mode: "plot", x: 1 })).toEqual({ id: 2, mode: "plot", x: 1 });
  expect(wire.parse({ id: "s", mode: "page", page: 4 })).toEqual({
    id: "s",
    mode: "page",
    page: 4,
  });
  expect(wire.safeParse({ mode: "plot" }).success).toBe(false);
  expect(input.safeParse({ id: 2, mode: "plot", page: 4 }).success).toBe(false);
});

it("resolves local object branches but leaves recursive property references in the document", () => {
  const node = { $ref: "#/$defs/node" };
  const schema = {
    allOf: [{ $ref: "#/$defs/sample" }, z.toJSONSchema(modes, { io: "input" })],
    $defs: {
      sample: { type: "object", properties: { root: node }, required: ["root"] },
      node: {
        type: "object",
        properties: { child: node, label: { type: "string" } },
        required: ["label"],
      },
    },
  };
  const document = portableInput(schema, name);
  expect(document).toMatchObject({ $defs: schema.$defs, properties: { root: node } });
  const wire = z.fromJSONSchema(document);
  expect(
    wire.safeParse({ root: { label: "a", child: { label: "b" } }, mode: "plot" }).success,
  ).toBe(true);
});

it.each([
  { type: "string" },
  { anyOf: [{ type: "string" }] },
  { properties: { id: { type: "string" } }, anyOf: [{ type: "object", properties: {} }] },
  { oneOf: [{ $ref: "#/$defs/missing" }] },
  { allOf: [{ $ref: "https://example.invalid/object" }] },
  { $ref: "#/$defs/loop", $defs: { loop: { allOf: [{ $ref: "#/$defs/loop" }] } } },
])("names the affected operation for an unsupported object shape", (schema) => {
  expect(() => portableInput(schema, name)).toThrow(name);
});

it("hides only optional impossible fields without mutating native input schemas", () => {
  const schema = z.toJSONSchema(
    z.object({ note: z.string().optional(), blocked: z.never().optional() }),
    { io: "input" },
  );
  const listed = portableInput(schema, name);
  expect(listed).not.toHaveProperty("properties.blocked");
  expect(listed).toHaveProperty("properties.note.type", "string");
  expect(schema).toHaveProperty("properties.blocked.not", {});
  expect(z.fromJSONSchema(schema).safeParse({ blocked: [] }).success).toBe(false);
});
