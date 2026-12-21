import { describe, expect, it } from "vitest";

import { redactRequestUrl } from "./redact-url.ts";

const TOKEN = "eyJ2IjoxfQ.c2lnbmF0dXJl";

describe("redactRequestUrl", () => {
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

  describe("on the ROR search", () => {
    const API = "https://api.openjii.org/api/v1/ror/organizations";

    it.each([
      [`${API}?query=nyankpala`, `${API}?query=[redacted]`],
      [
        `${API}?limit=10&query=nyankpala%20farmers&page=2`,
        `${API}?limit=10&query=[redacted]&page=2`,
      ],
      [`${API}?query=Nyankpala+Farmers%27+Group#top`, `${API}?query=[redacted]#top`],
      [`${API}/?query=nyankpala`, `${API}/?query=[redacted]`],
      [`${API}?query=nyankpala&fresh=true`, `${API}?query=[redacted]&fresh=true`],
      [`${API}?fresh=true&query=nyankpala`, `${API}?fresh=true&query=[redacted]`],
      ["/API/V1/ROR/Organizations?query=nyankpala", "/API/V1/ROR/Organizations?query=[redacted]"],
    ])("redacts what was typed in %s", (url, redacted) => {
      expect(redactRequestUrl(url)).toBe(redacted);
    });

    it.each([
      "/api/v1/users/search?query=nyankpala",
      "/api/v1/ror/organizations/04qw24q55?query=nyankpala",
      "/api/v1/ror/organizations?subquery=nyankpala",
      "/api/v1/ror/organizationsx?query=nyankpala",
    ])("leaves %s untouched", (url) => {
      expect(redactRequestUrl(url)).toBe(url);
    });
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
