import { render, screen } from "@/test/test-utils";
import { headers } from "next/headers";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, afterEach } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import initTranslations from "@repo/i18n/server";

import NotFound from "../not-found";

describe("NotFound", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("prepares a readable fallback without a CMS request on every route", async () => {
    const check = vi.fn();
    vi.stubGlobal("fetch", check);
    const markup = renderToStaticMarkup(await NotFound());
    expect(markup).toContain("errors.notFoundHeading");
    expect(markup).toContain('href="/platform"');
    expect(getContentfulClients).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
  it("keeps navigation available on a CMS failure", async () => {
    window.history.replaceState(null, "", "/en-US/missing");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(await NotFound());
    expect(screen.getByRole("link", { name: "errors.goToHomepage" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("checks for launch only when the fallback mounts", async () => {
    window.history.replaceState(null, "", "/en-US/missing");
    const check = vi.fn().mockResolvedValue(Response.json(true));
    vi.stubGlobal("fetch", check);
    const fallback = await NotFound();
    expect(check).not.toHaveBeenCalled();
    render(fallback);
    expect(
      await screen.findByRole("button", { name: "common.switchToDarkMode" }),
    ).toBeInTheDocument();
    expect(check).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "errors.accessPlatform" })).toHaveAttribute(
      "href",
      "/platform",
    );
  });
  it("renders 404 page with error messages and navigation links", async () => {
    render(await NotFound());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("errors.notFoundTitle");
    expect(screen.getByText("errors.notFoundHeading")).toBeInTheDocument();
    expect(screen.getByText("errors.goToHomepage")).toBeInTheDocument();
    expect(screen.getByText("errors.accessPlatform")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "errors.learnAboutUs" })).toHaveAttribute(
      "href",
      "/en-US#about-jii",
    );
  });

  it("speaks the default locale without reading the request", async () => {
    render(await NotFound());

    expect(initTranslations).toHaveBeenCalledWith({ locale: "en-US", namespaces: ["common"] });
    expect(headers).not.toHaveBeenCalled();
  });
});
