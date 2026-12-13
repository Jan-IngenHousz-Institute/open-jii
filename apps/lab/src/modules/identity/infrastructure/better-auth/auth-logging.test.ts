import { expect, it, vi } from "vitest";

import { authLogger, logOpenjiiFailure } from "./auth-logging.server.ts";

it("logs only fixed codes even when auth errors carry request cookies, tokens and session answers", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const sensitive = {
      cookie: "__Secure-better-auth.prod.session_token=private-cookie",
      token: "private-session-token",
      user: { email: "private@example.invalid" },
    };
    authLogger.log("error", JSON.stringify(sensitive), sensitive);
    logOpenjiiFailure();
    expect(log.mock.calls).toEqual([["Authentication failure"], ["openjii_check_unavailable"]]);
  } finally {
    log.mockRestore();
  }
});
