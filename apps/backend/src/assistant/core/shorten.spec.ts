import { shorten } from "./shorten";

const LIMIT = 2_000;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

describe("shorten", () => {
  it("leaves a small result as it is", () => {
    const value = { rows: [1, 2], name: "Leaf" };
    expect(shorten(value, LIMIT)).toEqual({ value, leftOut: [] });
  });

  it("keeps whole rows from the start and says how many of how many", () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ index, note: "é".repeat(20) }));
    const short = shorten({ rows, page: 1, nextPage: 2 }, LIMIT);

    const value = short?.value as { rows: unknown[] };
    const kept = value.rows.length;
    expect(value).toEqual({ rows: rows.slice(0, kept), page: 1, nextPage: 2 });
    expect(short?.leftOut).toEqual([`rows holds the first ${kept} of 100.`]);
    expect(bytes(value)).toBeLessThanOrEqual(LIMIT);
    expect(bytes({ rows: rows.slice(0, kept + 1), page: 1, nextPage: 2 })).toBeGreaterThan(LIMIT);
  });

  it("goes into a single long row, and names what it left out", () => {
    const row = { trace: Array<number>(5_000).fill(1.5), raw: "x".repeat(9_000), unit: "V" };
    const short = shorten({ rows: [row, row] }, LIMIT);

    expect(bytes(short?.value)).toBeLessThanOrEqual(LIMIT);
    const value = short?.value as { rows: (typeof row)[] };
    expect(value.rows).toHaveLength(1);
    expect(Object.keys(value.rows[0])).toEqual(["trace", "raw", "unit"]);
    expect(value.rows[0]).toMatchObject({ raw: null, unit: "V" });
    expect(value.rows[0].trace.length).toBeGreaterThan(300);
    expect(short?.leftOut).toEqual([
      "rows holds the first 1 of 2.",
      "rows[0].raw is too long and was left out.",
      `rows[0].trace holds the first ${value.rows[0].trace.length} of 5000.`,
    ]);
  });

  it("keeps what tells an item apart, however much else there is", () => {
    const metadata = Object.fromEntries(
      Array.from({ length: 1_400 }, (_, index) => [`field ${index}`, `value ${index}`]),
    );
    const item = { cells: ["x".repeat(900)], metadata, id: "a".repeat(36), name: "n".repeat(255) };
    for (const value of [item, [item, item], { items: [item] }]) {
      const short = JSON.stringify(shorten(value, LIMIT)?.value);
      expect(short).toContain(`"id":"${item.id}"`);
      expect(short).toContain(`"name":"${item.name}"`);
      expect(short).toContain(`"metadata":null`);
      expect(Buffer.byteLength(short)).toBeLessThanOrEqual(LIMIT);
    }
  });

  it("leaves out other fields before a long name", () => {
    const fields = Object.fromEntries(
      Array.from({ length: 80 }, (_, index) => [`field ${index}`, `value ${index}`]),
    );
    const short = shorten({ ...fields, name: "n".repeat(255), id: "a".repeat(36) }, LIMIT);
    expect(short?.value).toMatchObject({ name: "n".repeat(255), id: "a".repeat(36) });
  });

  it.each([
    ["empty objects", () => ({})],
    ["empty lists", () => []],
    ["dates", () => new Date(0)],
    ["missing fields", () => ({ gone: undefined, unit: "V" })],
    ["escaped text", () => "\u0001\n"],
  ])("counts %s as they are sent", (_, make) => {
    const list = Array.from({ length: 2_000 }, make);
    for (const value of [list, { ...list }, { a: { b: list } }]) {
      const short = shorten(value, LIMIT);
      if (short) expect(bytes(short.value)).toBeLessThanOrEqual(LIMIT);
    }
    expect(shorten(list, LIMIT)?.leftOut).toEqual([expect.stringMatching(/^result holds the/)]);
  });

  it("names a few places and counts the others", () => {
    const row = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [`trace ${index}`, "x".repeat(2_000)]),
    );
    const short = shorten({ row, ["k".repeat(500)]: "x".repeat(2_000) }, LIMIT * 2);
    expect(short?.leftOut).toHaveLength(6);
    expect(short?.leftOut[0]).toBe("row.trace 0 is too long and was left out.");
    expect(short?.leftOut[5]).toMatch(/^Other places shortened or left out: 9\d\.$/);
    expect(short?.leftOut.join()).not.toContain("kkk");
  });

  it("gives up on a result that is large for its names alone", () => {
    const names = Array.from({ length: 1_000 }, (_, index) => [`field ${index}`, index]);
    expect(shorten(Object.fromEntries(names), LIMIT)).toBeNull();
  });

  it.each([
    [
      "many short fields",
      () =>
        Object.fromEntries(Array.from({ length: 200_000 }, (_, i) => [`field ${i}`, `value ${i}`])),
    ],
    ["many short lists", () => Array.from({ length: 400_000 }, (_, index) => [index, index])],
    ["many short texts", () => Array.from({ length: 400_000 }, (_, index) => `text ${index}`)],
  ])("takes well under a second for 5 MB of %s", (_, make) => {
    const value = { id: "a", metadata: make() };
    expect(bytes(value)).toBeGreaterThan(4_900_000);
    const from = performance.now();
    const short = shorten(value, LIMIT);
    expect(performance.now() - from).toBeLessThan(900);
    expect(short?.value).toMatchObject({ id: "a" });
  });
});
