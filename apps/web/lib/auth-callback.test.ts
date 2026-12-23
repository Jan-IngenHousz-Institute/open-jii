import { afterEach, describe, expect, it, vi } from "vitest";

import { navigateFromAuth } from "./auth-callback";

const signed = "sig=fixture&ba_param=exp";
const consent = `/en-US/oauth/consent?${signed}`;
const register = `/en-US/register?${new URLSearchParams({ callbackUrl: consent })}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("navigation from authentication pages", () => {
  it.each([
    [`/en-US/login?${signed}`, "/en-US/oauth/consent?expired=1", true],
    [`/en-US/login?${signed}`, register, false],
    [register, consent, false],
    [register, "/en-US/platform", true],
    ["/en-US/login", "/en-US/platform", false],
    ["/en-US/register", "/en-US/platform", false],
  ])("navigates from %s to %s with a new document=%s", (source, destination, document) => {
    const assign = vi.fn();
    const push = vi.fn();
    vi.stubGlobal("window", {
      location: { href: new URL(source, "https://openjii.example").href, assign },
    });

    navigateFromAuth(destination, { push });

    expect(document ? assign : push).toHaveBeenCalledExactlyOnceWith(destination);
    expect(document ? push : assign).not.toHaveBeenCalled();
  });

  it("loads the destination as a new document when asked to", () => {
    const assign = vi.fn();
    const push = vi.fn();
    vi.stubGlobal("window", { location: { href: "https://openjii.example/en-US/login", assign } });

    navigateFromAuth("/en-US/platform", { push }, { isFullLoad: true });

    expect(assign).toHaveBeenCalledExactlyOnceWith("/en-US/platform");
    expect(push).not.toHaveBeenCalled();
  });
});
