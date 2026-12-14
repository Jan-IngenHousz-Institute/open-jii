import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";

import { pinoConfig, setLogPolicy } from "./logger.ts";

const TOKEN = "eyJ2IjoxfQ.c2lnbmF0dXJl";

const serialize = (url: string): unknown => {
  const req = pinoConfig.serializers?.req;
  if (!req) throw new Error("pinoConfig has no req serializer");
  return req({ id: "req-1", method: "POST", url });
};

describe("the request serializer", () => {
  it("logs the unsubscribe route without its token", () => {
    const serialized = serialize(`/api/v1/notifications/email/unsubscribe/${TOKEN}`);

    expect(serialized).toEqual({
      id: "req-1",
      method: "POST",
      url: "/api/v1/notifications/email/unsubscribe/[redacted]",
    });
    expect(JSON.stringify(serialized)).not.toContain(TOKEN);
  });
});

describe("the log policy", () => {
  const format = (fields: Record<string, unknown>) => {
    const log = pinoConfig.formatters?.log;
    if (!log) throw new Error("pinoConfig has no log formatter");
    return log(fields);
  };

  afterEach(() => setLogPolicy(undefined));

  it("writes a line's fields as given without a policy", () => {
    expect(format({ msg: "hello", id: 1 })).toEqual({ msg: "hello", id: 1 });
  });

  it("applies the policy to the bindings a child adds, and leaves its parent's", () => {
    const written: Record<string, unknown>[] = [];
    const root = pino(
      { ...pinoConfig, transport: undefined },
      { write: (line: string) => written.push(JSON.parse(line) as Record<string, unknown>) },
    );
    const parent = root.child({ kept: "parent", dropped: "parent" });
    setLogPolicy({ fields: ({ dropped: _dropped, ...rest }) => rest });
    parent.child({ dropped: "child", own: 1 }).info("hello");

    expect(written).toEqual([
      expect.objectContaining({ kept: "parent", dropped: "parent", own: 1, msg: "hello" }),
    ]);
    expect(JSON.stringify(written)).not.toContain('"child"');
  });

  it("rejects a child whose bindings no longer extend its parent's while filtering", () => {
    const root = pino({ ...pinoConfig, transport: undefined });
    const child = root.child({ input: "private" });
    Object.defineProperty(child, pino.symbols.chindingsSym, { value: ',"input":"private"' });
    setLogPolicy({ fields: () => ({}) });

    expect(() => root.onChild(child)).toThrow("Cannot filter pino child bindings");
  });

  it("applies the policy set after the config was read", () => {
    setLogPolicy({ fields: ({ msg }) => ({ msg }) });

    expect(format({ msg: "hello", id: 1 })).toEqual({ msg: "hello" });
  });

  it("applies both policies to a logger already built from pinoConfig", () => {
    const written: string[] = [];
    const logger = pino(
      { ...pinoConfig, transport: undefined },
      { write: (line: string) => written.push(line) },
    );
    setLogPolicy({
      arguments: () => [{ msg: "withheld", kept: true, dropped: "private" }],
      fields: ({ dropped: _dropped, ...rest }) => rest,
    });

    logger.info("Input: %s", "private");

    expect(written.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({ msg: "withheld", kept: true }),
    ]);
    expect(written.join("")).not.toContain("private");
  });

  it("only calls the policy inside its active scope", () => {
    const written: string[] = [];
    const logger = pino(
      { ...pinoConfig, transport: undefined },
      { write: (line: string) => written.push(line) },
    );
    let active = false;
    setLogPolicy({
      active: () => active,
      fields: ({ input: _input, ...rest }) => rest,
      arguments: () => ["withheld"],
    });

    logger.child({ input: "outside" }).info("as written");
    active = true;
    logger.child({ input: "inside" }).info("replace me");

    expect(written.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({ input: "outside", msg: "as written" }),
      expect.objectContaining({ msg: "withheld" }),
    ]);
    expect(written[1]).not.toContain("inside");
  });
});
