import { describe, expect, it } from "vitest";

import { redactRequestUrl, signedRequestQueryKeys } from "./redact-url.ts";

const TOKEN = "eyJ2IjoxfQ.c2lnbmF0dXJl";
const request = "client_id=fixture&ba_param=sig&sig=signature";
const consent = `/en-US/oauth/consent?${request}`;

describe("redactRequestUrl", () => {
  it.each([
    ["consent", consent, "/en-US/oauth/consent"],
    ["login", `/en-US/login?${request}`, "/en-US/login"],
    [
      "registration",
      `/en-US/register?callbackUrl=${encodeURIComponent(consent)}`,
      "/en-US/register",
    ],
    ["referrer", `https://openjii.org${consent}`, "https://openjii.org/en-US/oauth/consent"],
  ])("redacts the signed request in a %s URL", (_kind, url, expected) => {
    expect(redactRequestUrl(url)).toBe(expected);
    expect(signedRequestQueryKeys(url)).toEqual([
      ...(_kind === "registration" ? ["callbackUrl"] : []),
      "client_id",
      "ba_param",
      "sig",
    ]);
  });
  it.each(["unsubscribe", "resubscribe"])("redacts the token on the %s route", (route) => {
    expect(redactRequestUrl(`/api/v1/notifications/email/${route}/${TOKEN}`)).toBe(
      `/api/v1/notifications/email/${route}/[redacted]`,
    );
  });

  it.each(["/API/V1/NOTIFICATIONS/EMAIL/UNSUBSCRIBE/", "/api/v1/Notifications/Email/Resubscribe/"])(
    "redacts the token whatever the case of %s, keeping it as sent",
    (prefix) => {
      expect(redactRequestUrl(`${prefix}${TOKEN}`)).toBe(`${prefix}[redacted]`);
    },
  );

  it("keeps the query string", () => {
    expect(redactRequestUrl(`/api/v1/notifications/email/unsubscribe/${TOKEN}?source=mail`)).toBe(
      "/api/v1/notifications/email/unsubscribe/[redacted]?source=mail",
    );
  });

  it.each([
    [
      `https://openjii.org/en-US/unsubscribe?token=${TOKEN}`,
      "https://openjii.org/en-US/unsubscribe?token=[redacted]",
    ],
    [
      `/en-US/unsubscribe?utm=mail&token=${TOKEN}#top`,
      "/en-US/unsubscribe?utm=mail&token=[redacted]#top",
    ],
  ])("redacts the page's token parameter in %s", (url, redacted) => {
    expect(redactRequestUrl(url)).toBe(redacted);
  });

  it.each([
    "/api/v1/notifications/preferences",
    "/api/v1/notifications/email/unsubscribe",
    "/api/v1/notifications/email/unsubscribe/",
    "/en-US/platform?tokens=1&mytoken=2",
  ])("leaves %s untouched", (url) => {
    expect(redactRequestUrl(url)).toBe(url);
  });
});
