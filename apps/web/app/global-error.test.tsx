import { posthog } from "@/test/analytics";
import { render, screen, waitFor } from "@/test/test-utils";
import { describe, it, expect, vi } from "vitest";

import GlobalError from "./global-error";

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_fixture", NEXT_PUBLIC_ENVIRONMENT: "local" },
}));

describe("GlobalError", () => {
  it("renders the maintenance page", () => {
    render(<GlobalError error={new Error("boom")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
  });

  it("reports the error it caught to PostHog, since nothing else would", async () => {
    const error = Object.assign(new Error("boom"), { digest: "abc123" });

    const { unmount } = render(<GlobalError error={error} />);

    await waitFor(() =>
      expect(posthog.captureException).toHaveBeenCalledWith(error, {
        boundary: "global",
        digest: "abc123",
      }),
    );
    expect(posthog.init).toHaveBeenCalledWith("phc_fixture", expect.anything());
    unmount();
    expect(posthog.shutdown).toHaveBeenCalledOnce();
  });
});
