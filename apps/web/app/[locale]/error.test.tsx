import { posthog, setupAnalytics } from "@/test/analytics";
import { render, screen, waitFor } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import LocaleError from "./error";

setupAnalytics();

describe("LocaleError", () => {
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
