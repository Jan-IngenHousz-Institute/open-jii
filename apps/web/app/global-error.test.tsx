import { render, screen, waitFor } from "@/test/test-utils";
import posthog from "posthog-js";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, afterEach } from "vitest";

import GlobalError from "./global-error";

describe("GlobalError", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("ships the original document without inline overrides until launch is confirmed", () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error("boot")} />);
    expect(html).not.toContain("<style>");
    expect(html).toContain('class="h-full"');
  });
  it("keeps the document and a direct home link usable without the launch service", async () => {
    window.history.replaceState(null, "", "/en-US/missing");
    const check = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", check);
    render(<GlobalError error={new Error("offline")} />);
    await waitFor(() => expect(check).toHaveBeenCalled());
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/");
  });
  it("uses the standalone public opening when the server confirms the launch", async () => {
    window.history.replaceState(null, "", "/en-US/missing");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(true)));
    render(<GlobalError error={new Error("oops")} />);
    expect(await screen.findByRole("main")).toHaveClass("error-page");
    expect(screen.getByRole("heading")).toHaveTextContent(/we'll be back soon/i);
  });
  it("renders the maintenance page", () => {
    render(<GlobalError error={new Error("boom")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
  });

  it("reports the error it caught to PostHog, since nothing else would", async () => {
    const error = Object.assign(new Error("boom"), { digest: "abc123" });

    render(<GlobalError error={error} />);

    await waitFor(() =>
      expect(posthog.captureException).toHaveBeenCalledWith(error, {
        boundary: "global",
        digest: "abc123",
      }),
    );
  });
});
