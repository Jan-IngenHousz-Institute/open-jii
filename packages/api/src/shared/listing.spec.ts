import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  isPaginatedList,
  listItems,
  resolveListScope,
  zListFilter,
  zPaginated,
  zPaginationQuery,
  zListSort,
} from "./listing.js";

describe("resolveListScope", () => {
  it("defaults to the whole accessible set when neither param is sent", () => {
    expect(resolveListScope({})).toBe("all");
  });

  it("maps the deprecated per-entity filter aliases to related", () => {
    expect(resolveListScope({ filter: "member" })).toBe("related");
    expect(resolveListScope({ filter: "my" })).toBe("related");
  });

  it("passes an explicit scope through", () => {
    expect(resolveListScope({ scope: "related" })).toBe("related");
    expect(resolveListScope({ scope: "all" })).toBe("all");
  });

  it("lets scope win when both are sent, including the widening direction", () => {
    expect(resolveListScope({ scope: "all", filter: "my" })).toBe("all");
    expect(resolveListScope({ scope: "related", filter: "member" })).toBe("related");
  });
});

describe("zListFilter", () => {
  const schema = zListFilter(z.enum(["a", "b", "c"]));

  it("wraps a single value, so a one-value caller keeps working", () => {
    expect(schema.parse("a")).toEqual(["a"]);
  });

  it("passes an array through", () => {
    expect(schema.parse(["a", "c"])).toEqual(["a", "c"]);
  });

  it("drops duplicates", () => {
    expect(schema.parse(["b", "b", "a"])).toEqual(["b", "a"]);
  });

  it("accepts an empty array as no filter", () => {
    expect(schema.parse([])).toEqual([]);
  });

  it("rejects a value outside the enum, alone or in an array", () => {
    expect(() => schema.parse("d")).toThrow();
    expect(() => schema.parse(["a", "d"])).toThrow();
  });
});

describe("zListSort", () => {
  const schema = zListSort(z.enum(["name", "updated"]));

  it("accepts one or two distinct allowed fields", () => {
    expect(schema.parse([{ field: "name", direction: "asc" }])).toHaveLength(1);
    expect(
      schema.parse([
        { field: "name", direction: "desc" },
        { field: "updated", direction: "asc" },
      ]),
    ).toHaveLength(2);
  });

  it("rejects unknown, duplicate, and excessive criteria", () => {
    expect(schema.safeParse([{ field: "activity", direction: "asc" }]).success).toBe(false);
    expect(
      schema.safeParse([
        { field: "name", direction: "asc" },
        { field: "name", direction: "desc" },
      ]).success,
    ).toBe(false);
    expect(
      schema.safeParse([
        { field: "name", direction: "asc" },
        { field: "updated", direction: "asc" },
        { field: "name", direction: "desc" },
      ]).success,
    ).toBe(false);
  });
});

describe("zPaginationQuery", () => {
  it("carries no default, so an unpaginated request stays unpaginated", () => {
    // A default here would silently switch every caller to the envelope, because
    // `page` presence is what selects the response shape.
    expect(zPaginationQuery.parse({})).toEqual({});
  });

  it("leaves pageSize alone when only page is sent, for the server to default", () => {
    expect(zPaginationQuery.parse({ page: 2 })).toEqual({ page: 2 });
  });

  it("coerces the query-string values a GET route actually receives", () => {
    expect(zPaginationQuery.parse({ page: "3", pageSize: "50" })).toEqual({
      page: 3,
      pageSize: 50,
    });
  });

  it("rejects a non-positive page and an oversized page", () => {
    expect(() => zPaginationQuery.parse({ page: 0 })).toThrow();
    expect(() => zPaginationQuery.parse({ pageSize: 101 })).toThrow();
  });
});

describe("zPaginated", () => {
  it("wraps items alongside the totals the client pages on", () => {
    const schema = zPaginated(z.object({ id: z.string() }));

    expect(
      schema.parse({
        items: [{ id: "a" }],
        page: 2,
        pageSize: 20,
        totalPages: 3,
        totalCount: 41,
      }),
    ).toEqual({ items: [{ id: "a" }], page: 2, pageSize: 20, totalPages: 3, totalCount: 41 });
  });
});

describe("listing response guards", () => {
  const envelope = {
    items: [{ id: "a" }, { id: "b" }],
    page: 1,
    pageSize: 20,
    totalPages: 1,
    totalCount: 2,
  };

  it("tells the two response shapes apart", () => {
    expect(isPaginatedList([{ id: "a" }])).toBe(false);
    expect(isPaginatedList(envelope)).toBe(true);
  });

  it("yields the rows from either shape", () => {
    expect(listItems([{ id: "a" }])).toEqual([{ id: "a" }]);
    expect(listItems(envelope)).toEqual(envelope.items);
  });

  it("treats an absent response as no rows, so consumers can call it unguarded", () => {
    expect(listItems(undefined)).toEqual([]);
  });

  it("does not mistake an empty array for an envelope", () => {
    expect(isPaginatedList([])).toBe(false);
    expect(listItems([])).toEqual([]);
  });
});
