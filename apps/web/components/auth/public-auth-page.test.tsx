import { render, screen, userEvent } from "@/test/test-utils";
import { ReadonlyURLSearchParams, usePathname, useSearchParams } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { PublicAuthPage } from "./public-auth-page";

const renderPage = async (documentNavigation = false, callback?: string) =>
  render(
    await PublicAuthPage({
      photo: "https://images.ctfassets.net/space/barley.jpg",
      locale: "en-US",
      documentNavigation,
      callback,
      children: <form aria-label="login" />,
    }),
  );

describe("PublicAuthPage", () => {
  it("puts the form beside the photo, with the way home and the institute", async () => {
    const { container } = await renderPage();
    expect(screen.getByRole("main")).toContainElement(screen.getByRole("form", { name: "login" }));
    expect(container.querySelector('img[alt=""]')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "header.home" })).toHaveAttribute("href", "/en-US");
    expect(screen.getByRole("link", { name: "Jan IngenHousz Institute" })).toHaveAttribute(
      "href",
      "https://www.jan-ingenhousz-institute.org/",
    );
  });

  it.each([
    ["/en-US/platform/experiments/abc-1", "signIn.experiment"],
    ["/platform/experiments/abc-1/dashboards/def-2", "signIn.dashboard"],
  ])("says why the visitor is here before the form, for %s", async (callback, reason) => {
    const { container } = await renderPage(false, callback);
    const line = screen.getByText(reason);
    expect(line.compareDocumentPosition(screen.getByRole("form"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(container).not.toHaveTextContent("abc-1");
  });

  it.each([undefined, "/platform", "/en-US/platform/macros/abc-1", "https://example.com/platform"])(
    "gives no reason for %s",
    async (callback) => {
      await renderPage(false, callback);
      expect(screen.queryByText(/^signIn/)).not.toBeInTheDocument();
    },
  );

  it("has the light and dark button", async () => {
    await renderPage();
    expect(screen.getByRole("button", { name: "common.switchToDarkMode" })).toBeInTheDocument();
  });

  it("still leads home while an app waits for the sign-in", async () => {
    await renderPage(true);
    expect(screen.getByRole("link", { name: "header.home" })).toHaveAttribute("href", "/en-US");
  });

  it("keeps the rest of the address when the visitor switches language", async () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(true);
    vi.mocked(usePathname).mockReturnValue("/en-US/login");
    const query = `callbackUrl=${encodeURIComponent("/en-US/platform/experiments/abc-1?tab=data")}`;
    vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams(query));
    await renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Switch language" }));
    const german = screen.getByRole("menuitem", { name: /Deutsch/ });
    const address = new URL(german.getAttribute("href") ?? "", "https://openjii.org");
    expect(address.pathname).toBe("/de-DE/login");
    expect(address.searchParams.get("callbackUrl")).toBe(
      "/en-US/platform/experiments/abc-1?tab=data",
    );
  });

  it("offers no other language while an app waits, which would lose its signed request", async () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(true);
    await renderPage(true);
    expect(screen.queryByRole("button", { name: "Switch language" })).not.toBeInTheDocument();
  });
});
