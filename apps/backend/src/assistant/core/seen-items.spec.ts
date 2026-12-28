import { SeenItems, unseenFields } from "./seen-items";

const id = "0b7e1f52-3c65-4d1e-9f5e-1f5a4c1f7a10";
const item = { id, revision: "4", name: 'A "name", with [signs}', code: ["a\\", { b: "}" }], n: 1 };

describe("what the model was given", () => {
  function parts(size: number, order = (starts: number[]) => starts) {
    const seen = new SeenItems();
    const text = JSON.stringify(item);
    const starts = Array.from({ length: Math.ceil(text.length / size) }, (_, at) => at * size);
    const known: (string[] | null)[] = [];
    for (const offset of order(starts)) {
      seen.add(
        "fetch",
        {},
        {
          ...{ type: "protocol", id, title: "A", url: "https://example.org", uri: "openjii://a" },
          ...{ content: text.slice(offset, offset + size), offset, length: text.length },
          ...{ nextOffset: null, revision: "v" },
        },
      );
      const values = seen.at(id, "4");
      known.push(values && Object.keys(values));
    }
    return { values: seen.at(id, "4"), known };
  }

  it("holds each field once the parts up to its end were read, however they are cut", () => {
    for (let size = 1; size <= JSON.stringify(item).length; size++) {
      const { values, known } = parts(size);
      expect(values).toEqual(item);
      const counts = known.map((fields) => fields?.length ?? 0);
      expect(counts).toEqual(counts.toSorted((a, b) => a - b));
    }
    expect(parts(60).known[0]).not.toContain("code");
  });

  it("does not join parts with a gap between them", () => {
    expect(parts(60, ([start, , ...rest]) => [start, ...rest]).values).not.toHaveProperty("n");
    expect(parts(60, (starts) => starts.slice(1)).values).toBeNull();
  });

  it("knows only the last revision, and keeps what an edit left alone", () => {
    const seen = new SeenItems();
    const read = (values: object) =>
      seen.add("call_operation", { name: "protocols.getProtocol", input: { id } }, values);
    read(item);
    for (const code of [null, [], ["a\\"]]) read({ ...item, code });
    expect(seen.at(id, "4")?.code).toEqual(item.code);
    expect(seen.at(id, "3")).toBeNull();

    seen.save(id, "5", { name: "B" }, "4");
    expect(seen.at(id, "4")).toBeNull();
    expect(seen.at(id, "5")).toMatchObject({ name: "B", code: item.code });
    // Somebody else's edit came between, so nothing is known about the other fields.
    seen.save(id, "9", { name: "C" }, "8");
    expect(seen.at(id, "9")).toEqual({ name: "C" });
  });

  it("differs from what is there when a field was cut, left out or never given", () => {
    const current = { a: "whole", b: [1, 2], c: null, d: new Date(0) };
    const names = ["a", "b", "c", "d"];
    expect(unseenFields(names, { ...current, d: current.d.toJSON() }, current)).toEqual([]);
    expect(unseenFields(names, { a: null, b: [1], c: null }, current)).toEqual(["a", "b", "d"]);
    expect(unseenFields(names, null, current)).toEqual(names);
  });
});
