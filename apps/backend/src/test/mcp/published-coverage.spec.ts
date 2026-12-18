import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import { basicReads, checkInventory, published } from "./published-coverage";

it("requires review when a basic read disappears from the public API", () => {
  const [removed] = basicReads(published);
  expect(() => basicReads(published.filter(({ name }) => name !== removed.name))).toThrow(
    removed.name,
  );
});

it("catches missing and additional tools when the public API evolves", () => {
  const domain = "sample" + crypto.randomUUID().slice(0, 8);
  const name = domain + ".observations.list";
  const wire = domain + "_observations_list";
  const added = {
    name,
    method: "get",
    path: "/api/v1/samples/{id}/observations",
    read: true,
    stream: false,
    wire,
  };
  const previous = basicReads(published);
  const current = basicReads([...published, added]);
  const listing = [...TOOL_NAMES, ...previous.map((row) => row.wire)];
  expect(current).toEqual(previous);
  checkInventory(listing, current);
  expect(() => checkInventory([...listing, wire], current)).toThrow(wire);
  expect(() => checkInventory(listing.slice(0, -1), current)).toThrow(previous.at(-1)?.wire);
});
