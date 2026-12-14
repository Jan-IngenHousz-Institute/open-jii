import { resolveForwardedClientAddress } from "./forwarded-client-address";

describe("resolveForwardedClientAddress", () => {
  it.each([
    [undefined, undefined],
    ["", undefined],
    ["192.0.2.1", undefined],
    ["192.0.2.1, 203.0.113.1", "192.0.2.1"],
    ["unknown, ,  192.0.2.1  ,  203.0.113.1  ", "192.0.2.1"],
    [["unknown,  192.0.2.1", "203.0.113.1"], "192.0.2.1"],
    ["2001:0DB8:0:0:0:0:0:1, 2001:db8::2", "2001:db8::1"],
    ["::ffff:192.0.2.1, 203.0.113.1", "192.0.2.1"],
    ["::ffff:c000:201, 203.0.113.1", "192.0.2.1"],
    ["unknown, 203.0.113.1", undefined],
    ["192.0.2.1, unknown", undefined],
    ["192.0.2.1, , 203.0.113.1", undefined],
    ["192.0.2.1, 203.0.113.1,", undefined],
    ["fe80::1%eth0, 203.0.113.1", undefined],
  ])("resolves %j to %s", (header, expected) => {
    expect(resolveForwardedClientAddress(header)).toBe(expected);
  });

  it("accepts one address when the caller opts in", () => {
    expect(resolveForwardedClientAddress("192.0.2.1", { allowSingleHop: true })).toBe("192.0.2.1");
  });
});
