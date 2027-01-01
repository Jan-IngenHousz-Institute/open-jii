import { render, screen } from "@/test/test-utils";
import { expect, it, vi } from "vitest";

import OAuthConsentPage from "./page";

vi.mock("~/components/navigation/public-navbar", () => ({
  PublicNavbar: ({ isAuthPage }: { isAuthPage?: boolean }) => (
    <nav aria-label={isAuthPage ? "main navigation" : "navigation that may wait"} />
  ),
}));
vi.mock("~/components/auth/oauth-consent-form", () => ({
  OAuthConsentForm: ({ error }: { error?: string }) => <p>{error}</p>,
}));

it("does not wait long for the links of the header, because the request expires", async () => {
  render(
    await OAuthConsentPage({
      params: Promise.resolve({ locale: "en-US" }),
      searchParams: Promise.resolve({ invalid: "1" }),
    }),
  );
  expect(screen.getByRole("navigation", { name: "main navigation" })).toBeInTheDocument();
  expect(screen.getByText("invalidRequest")).toBeInTheDocument();
});
