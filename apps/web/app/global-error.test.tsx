import { posthog } from "@/test/analytics";
import { render, screen, waitFor } from "@/test/test-utils";
import { afterEach, describe, it, expect, vi } from "vitest";

import GlobalError from "./global-error";

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_fixture", NEXT_PUBLIC_ENVIRONMENT: "local" },
}));

describe("GlobalError", () => {
  afterEach(() => {
    document.cookie = "openjii_analytics_consent_local=; Max-Age=0; Path=/";
  });

  it("does not queue a global error before a choice", async () => {
    const { unmount } = render(<GlobalError error={new Error("pending")} />);
    await waitFor(() => expect(posthog.init).toHaveBeenCalledOnce());
    expect(posthog.captureException).not.toHaveBeenCalled();
    unmount();
  });

  it("renders the maintenance page", () => {
    render(<GlobalError error={new Error("boom")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
  });

  it("reports the error it caught to PostHog after acceptance", async () => {
    document.cookie = "openjii_analytics_consent_local=1; Path=/";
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
