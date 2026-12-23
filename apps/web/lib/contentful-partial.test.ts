import { describe, expect, it } from "vitest";

import { withoutUnpublishedLinks } from "./contentful-partial";

const failure = (response: unknown) => Object.assign(new Error("GraphQL Error"), { response });
const link = { extensions: { contentful: { code: "UNRESOLVABLE_LINK" } } };
const data = { hero: { headline: "Collect", primaryButton: null } };

describe("withoutUnpublishedLinks", () => {
  it("passes a whole answer on", async () => {
    await expect(withoutUnpublishedLinks(Promise.resolve(data))).resolves.toBe(data);
  });

  it("keeps the rest of an answer whose only errors are unpublished links", async () => {
    const query = Promise.reject(failure({ data, errors: [link, link] }));
    await expect(withoutUnpublishedLinks(query)).resolves.toBe(data);
  });

  it.each([
    ["another error", failure({ data, errors: [link, { message: "Query too complex" }] })],
    ["an answer without data", failure({ data: null, errors: [link] })],
    ["no answer", new Error("fetch failed")],
  ])("still fails on %s", async (_case, error) => {
    await expect(withoutUnpublishedLinks(Promise.reject(error))).rejects.toBe(error);
  });
});
