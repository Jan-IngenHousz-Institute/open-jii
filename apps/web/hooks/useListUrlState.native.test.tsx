import {
  ListDepartureProvider,
  useDepartureRouter,
} from "@/components/navigation/list-departure/list-departure";
import { act } from "@/test/test-utils";
import { renderHook } from "@testing-library/react";
import * as nav from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { useListUrlState } from "./useListUrlState";

const options = {
  filters: { family: z.enum(["multispeq", "other"]) },
  sort: z.array(z.object({ field: z.enum(["name"]), direction: z.enum(["asc", "desc"]) })),
  searchKey: "q" as const,
  pageKey: "page" as const,
};
function navigate(query: string) {
  window.history.replaceState(null, "", `/list${query}`);
  vi.mocked(nav.useSearchParams).mockReturnValue(
    new nav.ReadonlyURLSearchParams(window.location.search),
  );
}

describe("native list URL state", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(nav.usePathname).mockReturnValue("/list");
    navigate("");
  });
  afterEach(() => vi.useRealTimers());

  it("normalizes legacy links and preserves unrelated params and hash", () => {
    navigate("?family=multispeq,bogus,multispeq&sort=bad&page=0&focus=yes#anchor");
    const { result } = renderHook(() => useListUrlState(options));
    expect(result.current.filters.family).toEqual(["multispeq"]);
    expect(result.current.sort).toEqual([]);
    expect(result.current.page).toBe(1);
    expect(window.location.search).toBe("?family=multispeq&focus=yes");
    expect(window.location.hash).toBe("#anchor");
  });

  it("debounces search and merges a pending draft into an immediate filter write", () => {
    navigate("?page=3");
    const length = window.history.length;
    const { result } = renderHook(() => useListUrlState(options));
    act(() => result.current.setSearch(" +&葉 "));
    expect(result.current.page).toBe(1);
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(window.location.search).toBe("?page=3");
    act(() => result.current.setFilter("family", ["multispeq", "other"]));
    expect(new URLSearchParams(window.location.search).get("q")).toBe(" +&葉 ");
    expect(window.location.search).toContain("family=multispeq,other");
    expect(window.history.length).toBe(length);
    expect(nav.useRouter().replace).not.toHaveBeenCalled();
  });

  it("commits the latest search at 300ms", () => {
    const { result } = renderHook(() => useListUrlState(options));
    act(() => result.current.setSearch("old"));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => result.current.setSearch("latest"));
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(window.location.search).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(window.location.search).toBe("?q=latest");
  });

  it("drops drafts on Back/Forward without writing into the target", () => {
    const { result } = renderHook(() => useListUrlState(options));
    act(() => result.current.setSearch("draft"));
    act(() => {
      navigate("?q=restored&page=2");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.search).toBe("restored");
    expect(result.current.page).toBe(2);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(window.location.search).toBe("?q=restored&page=2");
  });

  it("follows external same-path navigation through Next search params", () => {
    const { result, rerender } = renderHook(() => useListUrlState(options));
    act(() => result.current.setSearch("draft"));
    navigate("?q=external");
    rerender();
    expect(result.current.search).toBe("external");
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(window.location.search).toBe("?q=external");
  });
  it("flushes the source synchronously before departure", () => {
    const { result } = renderHook(
      () => ({
        list: useListUrlState(options),
        router: useDepartureRouter(),
      }),
      { wrapper: ListDepartureProvider },
    );
    act(() => result.current.list.setSearch("source draft"));
    vi.mocked(nav.useRouter().push).mockImplementationOnce(() => {
      expect(new URLSearchParams(window.location.search).get("q")).toBe("source draft");
    });
    act(() => result.current.router.push("/destination?q=own"));
    act(() => navigate("?q=destination"));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(window.location.search).toBe("?q=destination");
  });

  it("cycles sort with two priorities and resets page", () => {
    navigate("?page=2");
    const { result } = renderHook(() => useListUrlState(options));
    act(() => result.current.toggleSort("name", false));
    expect(result.current.sort).toEqual([{ field: "name", direction: "asc" }]);
    expect(result.current.page).toBe(1);
    act(() => result.current.toggleSort("name", true));
    expect(result.current.sort).toEqual([{ field: "name", direction: "desc" }]);
    act(() => result.current.toggleSort("name", false));
    expect(result.current.sort).toEqual([]);
    expect(window.location.search).toBe("");
  });
});
