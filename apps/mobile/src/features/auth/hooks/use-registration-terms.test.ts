// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRegistrationTerms } from "./use-registration-terms";

const { getClient, query, getEnvVar } = vi.hoisted(() => ({
  getClient: vi.fn(),
  query: vi.fn(),
  getEnvVar: vi.fn(),
}));
vi.mock("~/shared/api/contentful-client", () => ({ getContentfulClient: getClient }));
vi.mock("~/shared/stores/environment-store", () => ({ getEnvVar }));

const entry = {
  sys: { id: "terms1", environmentId: "master", publishedAt: "2026-03-01T09:00:00Z" },
  content: {
    json: {
      nodeType: "document",
      content: [{ nodeType: "paragraph", content: [{ nodeType: "text", value: "Terms" }] }],
    },
  },
};
const page = { pageTermsAndConditionsCollection: { items: [entry] } };

beforeEach(() => {
  vi.resetAllMocks();
  query.mockResolvedValue(page);
  getClient.mockReturnValue({ pageTermsAndConditions: query });
  getEnvVar.mockReturnValue("https://api.example.org");
});
afterEach(cleanup);

describe("useRegistrationTerms", () => {
  it("keeps the same text and publication until the form closes", async () => {
    const { result, rerender } = renderHook(() => useRegistrationTerms("nl-NL"));
    await waitFor(() =>
      expect(result.current.terms).toEqual({
        version: "master:terms1:nl-NL:2026-03-01T09:00:00.000Z",
        json: entry.content.json,
      }),
    );
    rerender();
    expect(query).toHaveBeenCalledExactlyOnceWith(
      { locale: "nl-NL", preview: false, useFallbackLocale: false },
      undefined,
      expect.any(AbortSignal),
    );
  });

  it("displays and records the explicit English fallback if Dutch is unavailable", async () => {
    query.mockResolvedValueOnce({
      pageTermsAndConditionsCollection: { items: [{ content: null }] },
    });
    const { result } = renderHook(() => useRegistrationTerms("nl-NL"));
    await waitFor(() =>
      expect(result.current.terms?.version).toBe("master:terms1:en-US:2026-03-01T09:00:00.000Z"),
    );
    expect(query).toHaveBeenLastCalledWith(
      { locale: "en-US", preview: false, useFallbackLocale: false },
      undefined,
      expect.any(AbortSignal),
    );
    expect(result.current.terms?.json).toEqual(entry.content.json);
  });

  it("cancels a stalled request so it can be retried", async () => {
    vi.useFakeTimers();
    try {
      query.mockReturnValueOnce(new Promise(() => undefined));
      const { result } = renderHook(() => useRegistrationTerms("en-US"));
      await act(() => vi.advanceTimersByTimeAsync(8000));
      expect(result.current.failed).toBe(true);
      expect(query.mock.calls[0]?.[2].aborted).toBe(true);
      await act(async () => {
        result.current.retry();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.terms?.version).toBe("master:terms1:en-US:2026-03-01T09:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [],
    [
      {
        ...entry,
        content: {
          json: {
            nodeType: "document",
            content: [{ nodeType: "paragraph", content: [{ nodeType: "text", value: "   " }] }],
          },
        },
      },
    ],
  ])("offers a retry for an absent or blank document (%#)", async (...items) => {
    query.mockResolvedValueOnce({ pageTermsAndConditionsCollection: { items } });
    const { result } = renderHook(() => useRegistrationTerms("en-US"));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.terms).toBeNull();
    act(() => result.current.retry());
    await waitFor(() =>
      expect(result.current.terms?.version).toBe("master:terms1:en-US:2026-03-01T09:00:00.000Z"),
    );
    expect(result.current.failed).toBe(false);
  });

  it("allows missing CMS credentials only against local test servers", async () => {
    getClient.mockReturnValue(null);
    const remote = renderHook(() => useRegistrationTerms("en-US"));
    await waitFor(() => expect(remote.result.current.failed).toBe(true));
    getEnvVar.mockReturnValue("http://localhost:3020");
    const local = renderHook(() => useRegistrationTerms("en-US"));
    await waitFor(() => expect(local.result.current.terms?.version).toBe("local-unpublished"));
  });
});
