import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handOverTheme, ThemeHandover } from "./theme-handover";

const DOCS = "https://docs.example.org";

// The listeners stay on the document, as they do on a page, so one start serves every test.
handOverTheme([], [DOCS]);

/** The address the browser would open for a press on the link. */
function addressOnPress(href: string, press = fireEvent.click) {
  render(<a href={href}>Go</a>);
  const link = screen.getByRole("link");
  let opened = "";
  link.addEventListener("click", (event) => {
    opened = (event.currentTarget as HTMLAnchorElement).href;
    event.preventDefault();
  });
  press(link);
  return { opened, link };
}

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.spyOn(document, "referrer", "get").mockReturnValue(`${DOCS}/`);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a link to the other site", () => {
  it("carries an explicit choice and keeps the rest of the address", () => {
    localStorage.setItem("theme", "dark");
    expect(addressOnPress(`${DOCS}/guide?k=a%2Fb%3D#part`).opened).toBe(
      `${DOCS}/guide?k=a%2Fb%3D&theme=dark#part`,
    );
  });

  it("is itself again after the press, for whoever copies it", () => {
    vi.useFakeTimers();
    localStorage.setItem("theme", "light");
    const { opened, link } = addressOnPress(`${DOCS}/guide`);
    expect(opened).toBe(`${DOCS}/guide?theme=light`);
    vi.runAllTimers();
    expect(link).toHaveAttribute("href", `${DOCS}/guide`);
    vi.useRealTimers();
  });

  it("says where it comes from, which the page it opens asks for", () => {
    vi.useFakeTimers();
    localStorage.setItem("theme", "dark");
    render(
      <a href={`${DOCS}/guide`} rel="noopener noreferrer">
        Go
      </a>,
    );
    const link = screen.getByRole<HTMLAnchorElement>("link");
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(link).toHaveAttribute("rel", "noopener");
    expect(link).toHaveAttribute("referrerpolicy", "origin");
    vi.runAllTimers();
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).not.toHaveAttribute("referrerpolicy");
    vi.useRealTimers();
  });

  it.each([null, "system"])("carries nothing when the choice is %s", (choice) => {
    if (choice) localStorage.setItem("theme", choice);
    expect(addressOnPress(`${DOCS}/guide`).opened).toBe(`${DOCS}/guide`);
  });
});

it("leaves links to anywhere else alone", () => {
  localStorage.setItem("theme", "dark");
  expect(addressOnPress("https://github.com/x").opened).toBe("https://github.com/x");
});

describe("a page that is opened with a choice", () => {
  it("keeps the choice and takes only that out of the address", () => {
    history.replaceState(null, "", "/guide?k=a%2Fb%3D&theme=dark&q=x+y#part");
    handOverTheme([DOCS], []);
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(location.pathname + location.search + location.hash).toBe(
      "/guide?k=a%2Fb%3D&q=x+y#part",
    );
  });

  it.each([
    ["a site of someone else", "https://example.com/"],
    ["an email or a typed address", ""],
    ["a site that only starts like ours", `${DOCS}.example.com/`],
  ])("ignores a choice that comes from %s", (_name, referrer) => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
    localStorage.setItem("theme", "light");
    history.replaceState(null, "", "/login?theme=dark");
    handOverTheme([DOCS], []);
    expect(localStorage.getItem("theme")).toBe("light");
    expect(location.search).toBe("?theme=dark");
  });

  it("ignores anything but light and dark", () => {
    history.replaceState(null, "", "/guide?theme=pink");
    handOverTheme([DOCS], []);
    expect(localStorage.getItem("theme")).toBeNull();
    expect(location.search).toBe("?theme=pink");
  });
});

it("writes itself into the page with the origins of the other sites", () => {
  const { container } = render(<ThemeHandover to={[`${DOCS}/guide/`]} />);
  expect(container.querySelector("script")?.textContent).toContain(`)([], ["${DOCS}"])`);
});
