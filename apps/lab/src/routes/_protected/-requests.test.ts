import { expect, it, vi } from "vitest";

import { Route } from "./requests.tsx";

async function load(
  role: string,
  administration: { administration: boolean; message: string | null },
) {
  const keys: unknown[] = [];
  const fetch = vi.fn(async (options: { queryKey: unknown[] }) => {
    keys.push(options.queryKey);
    return options.queryKey[0] === "administration" ? administration : {};
  });
  const queryClient = { ensureQueryData: fetch, fetchQuery: fetch };
  const loader = Route.options.loader as unknown as (match: { context: unknown }) => Promise<void>;
  await loader({
    context: { queryClient, session: { user: { id: "person", role } } },
  });
  return keys;
}

it("loads requests for a saved administrator without membership proof, leaving out the proposal queue", async () => {
  const keys = await load("admin", {
    administration: false,
    message: "openJII is unavailable, so administration is paused.",
  });
  expect(keys).toContainEqual(["administration", "person"]);
  expect(keys).not.toContainEqual(["proposals", "person", "queue"]);
  expect(keys.length).toBe(3);
});

it("loads the proposal queue only with proved administration", async () => {
  expect(await load("admin", { administration: true, message: null })).toContainEqual([
    "proposals",
    "person",
    "queue",
  ]);
  const member = await load("user", { administration: true, message: null });
  expect(member).not.toContainEqual(["administration", "person"]);
  expect(member).not.toContainEqual(["proposals", "person", "queue"]);
});
