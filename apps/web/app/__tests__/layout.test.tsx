import { usePrincipal } from "@/components/auth/principal-context";
import { createSession, createUseSessionResult } from "@/test/factories";
import { createTestQueryClient, render } from "@/test/test-utils";
import { useQueryClient } from "@tanstack/react-query";
import { afterEach, describe, it, expect, vi } from "vitest";

import { useSession } from "@repo/auth/client";

import RootLayout, { metadata } from "../layout";

// next/font/local is compiler-only; it throws when imported outside a build.
vi.mock("next/font/local", () => ({ default: () => ({ variable: "--font-local" }) }));

describe("RootLayout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(useSession).mockReset();
  });

  it("renders children", () => {
    // RootLayout renders <html>/<body> inside jsdom's <div>, which logs a
    // hydration warning. Silence it for this test.
    vi.spyOn(console, "error").mockImplementation(() => {
      // no-op
    });

    const container = document.createElement("div");
    document.body.appendChild(container);

    const { getByTestId } = render(
      <RootLayout>
        <div data-testid="child">Content</div>
      </RootLayout>,
      { container },
    );

    expect(getByTestId("child")).toBeInTheDocument();
    document.body.removeChild(container);
  });

  it("keeps denied data hidden across a locale change during a session outage", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const data = createSession();
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(["apps", data.user.id], "Research Notebook");

    function CachedApp() {
      const { userId } = usePrincipal();
      const app = useQueryClient().getQueryData<string>(["apps", userId]);
      return <div>{app ?? "Unavailable"}</div>;
    }

    function page(locale: string, status?: number) {
      const error = status
        ? Object.assign(new Error("Failed"), { status, statusText: "Failed", error: {} })
        : null;
      vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data, error }));
      return (
        <RootLayout>
          <CachedApp key={locale} />
        </RootLayout>
      );
    }

    const { getByText, rerender } = render(page("en-US"), { queryClient });
    expect(getByText("Research Notebook")).toBeVisible();
    rerender(page("en-US", 403));
    expect(getByText("Unavailable")).toBeVisible();
    rerender(page("en-US", 503));
    expect(getByText("Unavailable")).toBeVisible();
    rerender(page("de-DE", 503));
    expect(getByText("Unavailable")).toBeVisible();
    rerender(page("de-DE"));
    expect(getByText("Research Notebook")).toBeVisible();
  });

  it("exports correct metadata", () => {
    expect(metadata.title).toEqual({
      default: "openJII - Open-science platform",
      template: "%s | openJII",
    });
    expect(metadata.description).toContain("Open-science platform");
    expect(metadata.openGraph).toMatchObject({
      siteName: "openJII",
      type: "website",
    });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
    expect(metadata.robots).toMatchObject({
      index: false,
      follow: false,
      googleBot: { index: false, follow: false },
    });
  });
});
