import { render, screen, waitFor } from "@/test/test-utils";
import posthog from "posthog-js";
import { describe, it, expect, vi } from "vitest";

import LocaleError from "./error";

describe("LocaleError", () => {
  it.each(["/platform", "/en-US/platform", "/de-DE/platform/experiments"])(
    "does not query the public site on %s",
    (path) => {
      const previous = window.location.href;
      const check = vi.fn().mockResolvedValue(Response.json(true));
      vi.stubGlobal("fetch", check);
      try {
        window.history.replaceState(null, "", path);
        render(<LocaleError error={new Error("platform")} />);
        expect(screen.getByRole("heading")).toHaveTextContent(/we'll be back soon/i);
        expect(check).not.toHaveBeenCalled();
      } finally {
        window.history.replaceState(null, "", previous);
        vi.unstubAllGlobals();
      }
    },
  );

  it("renders the maintenance page", () => {
    render(<LocaleError error={new Error("boom")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
  });

  it("reports the error it caught to PostHog, since nothing else would", async () => {
    const error = Object.assign(new Error("boom"), { digest: "abc123" });

    render(<LocaleError error={error} />);

    await waitFor(() =>
      expect(posthog.captureException).toHaveBeenCalledWith(error, {
        boundary: "locale",
        digest: "abc123",
      }),
    );
  });
});
