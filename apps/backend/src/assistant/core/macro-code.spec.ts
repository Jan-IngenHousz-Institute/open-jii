import { publishedOperations } from "../../common/modules/mcp/services/catalogue/published-api";
import {
  changeEncoded,
  decodeCode,
  encodeCode,
  hasEncodedCode,
  isEncodedCode,
  withPlainCode,
} from "./macro-code";

describe("macro code", () => {
  it.each(["print('ü')\r\n", "", "a = 1\n\n", "🌱"])("comes back as it was: %j", (code) => {
    expect(decodeCode(encodeCode(code))).toBe(code);
  });

  it("knows encoded code from real code", () => {
    for (const code of ["print(1)", "return json", "x = [1, 2]", "", "output", "json", "data"]) {
      expect(isEncodedCode(code), code).toBe(false);
      if (code) expect(isEncodedCode(encodeCode(code)), code).toBe(true);
    }
    const lines = encodeCode("print('a long line of code')\n".repeat(9)).replace(/.{76}/g, "$&\n");
    expect(isEncodedCode(lines)).toBe(true);
  });

  it("is known from the contract, and is nothing but the code of macros", () => {
    const operations = publishedOperations();
    const names = (key: "inputSchema" | "outputSchema") =>
      operations.filter((operation) => hasEncodedCode(operation[key])).map(({ name }) => name);
    expect(names("inputSchema")).toEqual(["macros.createMacro", "macros.updateMacro"]);
    expect(names("outputSchema").sort()).toEqual([
      ...["macros.createMacro", "macros.getMacro", "macros.listMacros", "macros.updateMacro"],
      "search.globalSearch",
    ]);
    const change = (name: string) =>
      changeEncoded(
        operations.find((operation) => operation.name === name)?.inputSchema,
        { name: "a", code: "print(1)", sort: 1 },
        encodeCode,
      );
    const code = encodeCode("print(1)");
    expect(change("macros.updateMacro")).toEqual({ name: "a", code, sort: 1 });
    expect(change("protocols.updateProtocol").code).toBe("print(1)");
  });

  it("is decoded in macros only, wherever they are", () => {
    const macro = { language: "python", code: encodeCode("print(1)") };
    const plain = { language: "python", code: "print(1)" };
    const protocol = { code: [{ label: "a" }] };
    expect(withPlainCode([macro, { protocol, macro, code: "MQ==" }])).toEqual([
      plain,
      { protocol, macro: plain, code: "MQ==" },
    ]);
  });
});
