import { act, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PhoneMenu } from "./phone-menu";

let isWide = false;
const listeners = new Set<() => void>();

function resizeTo(wide: boolean) {
  isWide = wide;
  act(() => listeners.forEach((listener) => listener()));
}

const page = (
  <>
    <header>
      <PhoneMenu labels={{ menu: "Menu", close: "Close menu" }} covers=".page">
        <a href="/blog">Blog</a>
      </PhoneMenu>
    </header>
    <main className="page">Text</main>
  </>
);

const menu = () => screen.getByRole<HTMLDetailsElement>("group");
const open = () => fireEvent.click(screen.getByText("Menu"));

beforeEach(() => {
  isWide = false;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        media: query,
        get matches() {
          return isWide;
        },
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => vi.restoreAllMocks());

describe("PhoneMenu", () => {
  it("closes and frees the page when the window becomes wide enough for the links", async () => {
    render(page);
    open();
    await vi.waitFor(() => expect(screen.getByRole("main")).toHaveAttribute("inert"));

    resizeTo(true);
    expect(menu().open).toBe(false);
    await vi.waitFor(() => expect(screen.getByRole("main")).not.toHaveAttribute("inert"));

    resizeTo(false);
    expect(menu().open).toBe(false);
  });

  it("stays open when the window changes and is still narrow", async () => {
    render(page);
    open();
    await vi.waitFor(() => expect(screen.getByRole("main")).toHaveAttribute("inert"));

    resizeTo(false);
    expect(menu().open).toBe(true);
    expect(screen.getByRole("main")).toHaveAttribute("inert");
  });

  it.each([
    { wide: false, stays: true },
    { wide: true, stays: false },
  ])("takes over a menu opened before the scripts ran, wide: $wide", async ({ wide, stays }) => {
    isWide = wide;
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(page);
    menu().open = true;

    const root = await act(() => Promise.resolve(hydrateRoot(container, page)));
    expect(menu().open).toBe(stays);
    expect(screen.getByRole("main").hasAttribute("inert")).toBe(stays);

    act(() => root.unmount());
    container.remove();
    expect(listeners.size).toBe(0);
  });
});
