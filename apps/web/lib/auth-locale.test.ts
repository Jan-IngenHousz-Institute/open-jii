import { describe, expect, it } from "vitest";

import { localizedAuthHref } from "./auth-locale";

const request = "?client_id=fixture&ba_param=client_id&ba_param=ba_param&sig=fixture";
const origin = "https://openjii.org";

describe("changing the language during app sign-in", () => {
  it.each(["/login", "/oauth/consent"])("preserves the signed query on %s", (path) => {
    const url = new URL(`/en-US${path}${request}`, origin);
    expect(localizedAuthHref(url, "de-DE")).toBe(`/de-DE${path}${request}`);
  });

  it("localizes the registration return address and preserves the request", () => {
    const query = new URLSearchParams({ callbackUrl: `/en-US/oauth/consent${request}` });
    const url = new URL(`/en-US/register?${query}`, origin);

    const localized = new URL(localizedAuthHref(url, "de-DE"), origin);
    expect(localized.pathname).toBe("/de-DE/register");
    expect(localized.searchParams.get("callbackUrl")).toBe(`/de-DE/oauth/consent${request}`);
  });
});
