import { withCallsLeft } from "./calls-left";

const read = (callsLeft: number) =>
  JSON.parse(withCallsLeft('{"source":1,"result":[]}', callsLeft)) as { steps: string };

describe("withCallsLeft", () => {
  it("leaves a result alone while many calls are left", () => {
    expect(withCallsLeft('{"result":[]}', 5)).toBe('{"result":[]}');
  });

  it.each([
    [4, "use a tool 3 times more"],
    [2, "use a tool once more"],
    [1, "run out of steps"],
  ])("says before the result what %i calls allow", (callsLeft, words) => {
    const { steps, ...result } = read(callsLeft);
    expect(steps).toContain(words);
    expect(result).toEqual({ source: 1, result: [] });
  });
});
