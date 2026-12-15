import { act, renderHook } from "@testing-library/react";
import * as nav from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCalibrationDefinitionListState } from "./useCalibrationDefinitionListState";

const originalReplace = window.history.replaceState.bind(window.history);
function setUrl(query: string) {
  originalReplace(null, "", `/list${query ? `?${query}` : ""}`);
  vi.mocked(nav.useSearchParams).mockReturnValue(new nav.ReadonlyURLSearchParams(query));
  vi.mocked(nav.usePathname).mockReturnValue("/list");
}

afterEach(() => {
  vi.mocked(nav.useSearchParams).mockReset();
  vi.mocked(nav.usePathname).mockReset();
  vi.useRealTimers();
});

describe("useCalibrationDefinitionListState", () => {
  it("restores combined filters, search and sorting and clears each independently", () => {
    const sort = encodeURIComponent(JSON.stringify([{ field: "updated", direction: "desc" }]));
    setUrl(`family=minipar,ambit&visibility=public&q=bench&sort=${sort}`);
    const { result } = renderHook(() => useCalibrationDefinitionListState());
    expect(result.current.filters).toEqual({
      family: ["minipar", "ambit"],
      visibility: ["public"],
    });
    expect(result.current.search).toBe("bench");
    expect(result.current.sort).toEqual([{ field: "updated", direction: "desc" }]);
    act(() => result.current.clearFilters());
    expect(result.current.filters).toEqual({ family: [], visibility: [] });
    expect(result.current.search).toBe("bench");
    expect(result.current.sort).toHaveLength(1);
    act(() => result.current.setSort([]));
    expect(result.current.sort).toEqual([]);
    expect(result.current.search).toBe("bench");
    expect(new URLSearchParams(location.search).get("q")).toBe("bench");
  });

  it("restores a different copied URL on navigation", () => {
    setUrl("family=minipar&q=first");
    const { result, rerender } = renderHook(() => useCalibrationDefinitionListState());
    const sort = encodeURIComponent(JSON.stringify([{ field: "family", direction: "asc" }]));
    setUrl(`visibility=private&q=second&sort=${sort}`);
    rerender();
    expect(result.current.filters).toEqual({ family: [], visibility: ["private"] });
    expect(result.current.search).toBe("second");
    expect(result.current.sort).toEqual([{ field: "family", direction: "asc" }]);
  });
});
