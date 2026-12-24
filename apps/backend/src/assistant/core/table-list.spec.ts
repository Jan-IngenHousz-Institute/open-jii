import { tableList } from "./table-list";

const table = (identifier: string, count: number) => ({
  ...{ identifier, displayName: `Table ${identifier}`, totalRows: 12 },
  columns: Array.from({ length: count }, (_, index) => ({
    name: `column_${index}`,
    ...{ type_name: "DOUBLE", type_text: index % 2 ? "DOUBLE" : "STRING" },
  })),
});

const listed = (tables: ReturnType<typeof table>[], maxBytes: number) => {
  const list = tableList(tables, maxBytes);
  if (!list) throw new Error("Nothing fits");
  return { ...list, size: Buffer.byteLength(JSON.stringify(list.value)) };
};

describe("tableList", () => {
  it("names each column once, under its type", () => {
    expect(listed([table("a", 3)], 1_000)).toMatchObject({
      value: {
        tables: [
          {
            ...{ identifier: "a", displayName: "Table a", totalRows: 12 },
            columns: { STRING: ["column_0", "column_2"], DOUBLE: ["column_1"] },
          },
        ],
      },
    });
  });

  it("leaves nothing out of a list that just fits", () => {
    const tables = Array.from({ length: 225 }, (_, index) => table(`t${index}`, 1));
    const { size } = listed(tables, 100_000);

    expect(listed(tables, size).note).toBeUndefined();
    expect(listed(tables, size).value.tables).toHaveLength(225);
    expect(listed(tables, size).value).not.toHaveProperty("tables.0.missingColumns");
  });

  it("names every table when the columns do not fit, and shares the room between them", () => {
    const tables = [table("long", 400), table("short", 4), table("longer", 900)];
    const { value, note, size } = listed(tables, 4_000);

    expect(size).toBeLessThanOrEqual(4_000);
    expect(size).toBeGreaterThan(3_800);
    const counts = value.tables.map(({ columns }) => Object.values(columns).flat().length);
    expect(value.tables.map(({ identifier }) => identifier)).toEqual(["long", "short", "longer"]);
    expect(counts[1]).toBe(4);
    expect(Math.abs(counts[0] - counts[2])).toBeLessThanOrEqual(2);
    expect(value.tables.map(({ missingColumns }) => missingColumns)).toEqual([
      400 - counts[0],
      undefined,
      900 - counts[2],
    ]);
    expect(note?.shortened).toContain("experiments.getExperimentTableColumns");
  });

  it("gives nothing when not even the names fit", () => {
    expect(tableList([table("a", 1), table("b", 1)], 100)).toBeNull();
  });
});
