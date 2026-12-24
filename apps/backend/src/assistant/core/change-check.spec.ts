import { checkInput } from "./change-check";
import type { Asked, Planned, Recorded } from "./change-check";

const at = (second: number) => new Date(second * 1_000);
const asked = (text: string, second = 0): Asked => ({ text, at: at(second), openPage: null });
const planned = (fields: Planned["fields"]): Planned => ({
  ...{ operation: "Update Macro", item: { type: "macro", name: "Trace" }, isNew: false },
  ...{ fields, names: {} },
});
const read = (input: string | null) =>
  JSON.parse(input ?? "null") as {
    chat: { message: number }[];
    change: { fields: Record<string, { before: string; after: string }> };
  };

describe("what the check before a change reads", () => {
  it("holds everything that differs in a long value, and little of the rest", () => {
    const code = (gain: string, last: string) =>
      `${"# start\n".repeat(400)}gain = ${gain}\n${"x += 1\n".repeat(50)}${last}\n${"# end\n".repeat(400)}`;
    const values = { before: code("1", "keep()"), after: code("1.02", "send()") };
    const input = checkInput([asked("Hi")], [], planned([{ name: "code", ...values }]));
    const { before, after } = read(input).change.fields.code;
    expect(after).toContain("gain = 1.02");
    expect(after).toContain("send()");
    expect(before).toContain("keep()");
    expect(after).toMatch(/^….*…$/s);
    expect(after.length).toBeLessThan(900);
  });

  it.each([
    ["added at the end", "a".repeat(3_000), `${"a".repeat(3_000)}b`],
    ["removed at the start", `b${"a".repeat(3_000)}`, "a".repeat(3_000)],
    ["repeated", "a".repeat(3_000), "a".repeat(3_001)],
    ["replaced whole", "a".repeat(3_000), "c"],
  ])("shows a part that was %s", (_, before, after) => {
    const input = checkInput([asked("Hi")], [], planned([{ name: "code", before, after }]));
    const shown = read(input).change.fields.code;
    expect(shown.before).not.toBe(shown.after);
  });

  it("leaves out the oldest messages first, and the others keep their numbers", () => {
    const messages = Array.from({ length: 12 }, (_, index) => asked("m".repeat(4_000), index));
    const { chat } = read(checkInput(messages, [], planned([{ name: "name", after: "New" }])));
    expect(chat.map(({ message }) => message)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("is nothing when the change alone is too long", () => {
    const fields = [{ name: "code", after: "a".repeat(40_000) }];
    expect(checkInput([asked("Hi")], [], planned(fields))).toBeNull();
  });

  it("still holds the card that a yes was for beside a long change", () => {
    const card: Recorded = {
      ...{ operation: "Publish Experiment", state: "waiting" as const, item: "Heat trial" },
      ...{ at: at(1), isThisChange: false, usesUp: false },
    };
    const messages = [asked("m".repeat(4_000)), asked("Yes, go ahead", 2)];
    const fields = [{ name: "code", after: "a".repeat(39_000) }];
    const { chat } = read(checkInput(messages, [card], planned(fields)));
    expect(chat).toMatchObject([
      { message: 1 },
      { record: { item: "Heat trial" } },
      { message: 2 },
    ]);
  });
});
