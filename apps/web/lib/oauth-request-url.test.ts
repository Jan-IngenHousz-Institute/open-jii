import { beforeEach, describe, expect, it, vi } from "vitest";

const signed = "/en-US/oauth/consent?sig=fixture&ba_param=exp";
const ordinary = "/en-US/platform";

describe("App request documents", () => {
  beforeEach(() => vi.resetModules());

  it.each([
    { timingEntry: true, startsSigned: true },
    { timingEntry: true, startsSigned: false },
    { timingEntry: false, startsSigned: true },
    { timingEntry: false, startsSigned: false },
  ])(
    "keeps its initial classification with timing=$timingEntry and signed=$startsSigned",
    async ({ timingEntry, startsSigned }) => {
      const initial = startsSigned ? signed : ordinary;
      const next = startsSigned ? ordinary : signed;
      const navigation = performance.mark(new URL(initial, window.location.href).href);
      const entries = vi.spyOn(performance, "getEntriesByType");
      entries.mockReturnValue(timingEntry ? [navigation] : []);
      try {
        window.history.replaceState(null, "", timingEntry ? "/en-US/" : initial);
        const { isOAuthRequestDocument } = await import("./oauth-request-url");
        expect(isOAuthRequestDocument()).toBe(startsSigned);

        window.history.pushState(null, "", next);
        expect(isOAuthRequestDocument()).toBe(startsSigned);
        expect(entries).toHaveBeenCalledExactlyOnceWith("navigation");
      } finally {
        entries.mockRestore();
        performance.clearMarks(navigation.name);
      }
    },
  );
});
