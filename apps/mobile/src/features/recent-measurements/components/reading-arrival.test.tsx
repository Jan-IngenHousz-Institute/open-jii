import { act, render } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useReadingArrival } from "~/features/recent-measurements/components/reading-arrival";
import { useLastSavedStore } from "~/shared/stores/last-saved-store";

const page = vi.hoisted(() => ({ focused: false }));
vi.mock("expo-router", () => ({ useIsFocused: () => page.focused }));
vi.mock("~/shared/ui/hooks/use-motion-level", () => ({ useMotionLevel: () => "full" }));

const scrollToOffset = vi.fn();
const list = { current: { scrollToOffset } };
let result: ReturnType<typeof useReadingArrival>;
const scrollTo = (y: number) =>
  act(() => result.listProps.onScroll({ nativeEvent: { contentOffset: { x: 0, y } } } as never));
const holdsPlace = () => !result.listProps.maintainVisibleContentPosition.disabled;

function List({ ids }: { ids: string[] }) {
  result = useReadingArrival(
    ids.map((id) => ({ id })),
    list,
  );
  return null;
}

describe("useReadingArrival", () => {
  beforeEach(() => {
    page.focused = false;
    scrollToOffset.mockClear();
    useLastSavedStore.getState().clear();
  });

  it("brings a hidden list to its top before the page is opened, without playing the entrance", () => {
    const { rerender } = render(<List ids={["old"]} />);
    act(() => useLastSavedStore.getState().mark(["new"]));
    expect(scrollToOffset).not.toHaveBeenCalled();

    rerender(<List ids={["new", "old"]} />);

    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    expect(result.arriving).toEqual([]);
  });

  it("scrolls again and plays the entrance when the page opens", () => {
    act(() => useLastSavedStore.getState().mark(["new"]));
    const { rerender } = render(<List ids={["new", "old"]} />);
    scrollToOffset.mockClear();

    page.focused = true;
    rerender(<List ids={["new", "old"]} />);

    expect(scrollToOffset).toHaveBeenCalledTimes(1);
    expect(result.arriving).toEqual(["new"]);
  });

  it("scrolls once for each save, also when the page stays hidden", () => {
    act(() => useLastSavedStore.getState().mark(["first"]));
    const { rerender } = render(<List ids={["first"]} />);
    vi.spyOn(Date, "now").mockReturnValueOnce(1);
    act(() => useLastSavedStore.getState().mark(["second"]));
    rerender(<List ids={["second", "first"]} />);

    expect(scrollToOffset).toHaveBeenCalledTimes(2);
  });

  it("leaves the list alone when a row changes that was not just saved", () => {
    page.focused = true;
    const { rerender } = render(<List ids={["old"]} />);
    rerender(<List ids={["downloaded", "old"]} />);

    expect(scrollToOffset).not.toHaveBeenCalled();
  });

  it("holds its place only for somebody who scrolled down", () => {
    const { rerender } = render(<List ids={["old"]} />);
    expect(holdsPlace()).toBe(false);

    scrollTo(600);
    expect(holdsPlace()).toBe(true);

    act(() => useLastSavedStore.getState().mark(["new"]));
    rerender(<List ids={["new", "old"]} />);
    expect(holdsPlace()).toBe(false);
  });
});
