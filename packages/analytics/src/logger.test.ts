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

  it("applies the policy set after the config was read", () => {
    setLogPolicy(({ msg }) => ({ msg }));

    expect(format({ msg: "hello", id: 1 })).toEqual({ msg: "hello" });
  });
});
