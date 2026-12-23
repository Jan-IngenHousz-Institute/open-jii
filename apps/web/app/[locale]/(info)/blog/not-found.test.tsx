import { render, screen } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import german from "@repo/i18n/locales/de-DE/common.json";
import english from "@repo/i18n/locales/en-US/common.json";
import dutch from "@repo/i18n/locales/nl-NL/common.json";

import { PublicInfo } from "../public-info";
import ReleaseNotFound from "../releases/not-found";
import NotFound from "./not-found";

describe("BlogNotFound", () => {
  it("renders not-found heading, message, and link home", () => {
    render(<NotFound />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("errors.notFoundHeading");
    expect(screen.getByText("errors.notFoundMessage", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/");
    expect(screen.getByRole("link")).toHaveTextContent("errors.goToHomepage");
  });

  it("uses existing common copy in the launched blog and keeps the link home", () => {
    render(
      <PublicInfo>
        <NotFound />
      </PublicInfo>,
    );
    expect(screen.getByRole("heading")).toHaveTextContent("errors.notFoundHeading");
    expect(screen.getByRole("link", { name: "errors.goToHomepage" })).toHaveAttribute("href", "/");
  });
  it("links a missing release back to all releases in the launched layout", async () => {
    render(<PublicInfo>{await ReleaseNotFound()}</PublicInfo>);
    expect(screen.getByRole("heading")).toHaveTextContent("releases.notFoundTitle");
    expect(screen.getByRole("link", { name: "releases.backToReleases" })).toHaveAttribute(
      "href",
      "/releases",
    );
  });

  it.each([
    ["English", english],
    ["German", german],
    ["Dutch", dutch],
  ])("has its texts in %s", (_, { errors }) => {
    expect(errors.notFoundHeading).toBeTruthy();
    expect(errors.notFoundMessage).toBeTruthy();
    expect(errors.goToHomepage).toBeTruthy();
  });
});
