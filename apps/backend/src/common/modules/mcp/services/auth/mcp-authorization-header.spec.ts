import { isSingleBearerAuthorization } from "./mcp-authorization-header";

describe("MCP Authorization header", () => {
  it.each(["Bearer", "bearer", "BEARER"])("accepts one %s credential", (scheme) => {
    expect(isSingleBearerAuthorization([`${scheme} a.b.c`])).toBe(true);
  });

  it.each([
    ["no header", undefined],
    ["no token", ["Bearer"]],
    ["empty token", ["Bearer "]],
    ["a second field", ["Bearer a.b.c extra"]],
    ["a second header", ["Bearer a.b.c", "Bearer d.e.f"]],
    ["combined values", ["Bearer a.b.c, Bearer d.e.f"]],
    ["two spaces", ["Bearer  a.b.c"]],
    ["a tab", ["Bearer\ta.b.c"]],
    ["a trailing space", ["Bearer a.b.c "]],
  ] as const)("refuses %s", (_label, values) => {
    expect(isSingleBearerAuthorization(values)).toBe(false);
  });
});
