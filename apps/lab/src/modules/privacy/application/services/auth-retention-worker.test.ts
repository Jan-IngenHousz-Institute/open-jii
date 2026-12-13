import { afterEach, expect, it, vi } from "vitest";

import type { Database } from "../../../../db/client.server.ts";
import { startAuthRetention } from "./auth-retention-worker.server.ts";
import { runPrivacyMaintenance } from "./retention-maintenance.server.ts";

vi.mock("./retention-maintenance.server.ts", () => ({
  runPrivacyMaintenance: vi.fn(),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("monitors startup and daily cleanup without overlapping runs or logging raw errors", async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  let finish = (_counts: Awaited<ReturnType<typeof runPrivacyMaintenance>>) => {};
  vi.mocked(runPrivacyMaintenance).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  // The mock never reads the database; keep this test independent of Postgres.
  const stop = startAuthRetention({} as Database);
  try {
    expect(runPrivacyMaintenance).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(86400000);
    expect(runPrivacyMaintenance).toHaveBeenCalledTimes(1);
    finish({
      sessions: 2,
      verifications: 3,
      rateBuckets: 4,
      dueReviews: 5,
      dueDeletions: 6,
      dueOverflow: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(info).toHaveBeenCalledWith(
      JSON.stringify({
        job: "expired-auth-cleanup",
        sessions: 2,
        verifications: 3,
        rateBuckets: 4,
        dueReviews: 5,
        dueDeletions: 6,
        dueOverflow: false,
      }),
    );
    vi.mocked(runPrivacyMaintenance).mockRejectedValueOnce(new Error("credential-secret"));
    await vi.advanceTimersByTimeAsync(86400000);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ job: "expired-auth-cleanup", status: "failed" }),
    );
    vi.mocked(runPrivacyMaintenance).mockResolvedValue({
      sessions: 0,
      verifications: 0,
      rateBuckets: 0,
      dueReviews: 0,
      dueDeletions: 0,
      dueOverflow: false,
    });
    await vi.advanceTimersByTimeAsync(86400000);
    expect(runPrivacyMaintenance).toHaveBeenCalledTimes(3);
  } finally {
    stop();
  }
  await vi.advanceTimersByTimeAsync(86400000);
  expect(runPrivacyMaintenance).toHaveBeenCalledTimes(3);
});
