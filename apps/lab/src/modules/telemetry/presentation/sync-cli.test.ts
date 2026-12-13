import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  database: vi.fn(),
  sync: vi.fn(),
  end: vi.fn(),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: mocks.database }));
vi.mock("../application/services/telemetry-runtime.server.ts", () => ({
  syncConfiguredTelemetry: mocks.sync,
}));
const originalArgv = process.argv;
const originalExitCode = process.exitCode;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("TELEMETRY_SOURCE", "databricks");
  mocks.database.mockReturnValue({ client: { end: mocks.end } });
  mocks.end.mockResolvedValue(undefined);
  mocks.sync.mockResolvedValue({
    status: "success",
    stats: {
      windowDays: 90,
      matched: 4,
      sourceRefreshedAt: 123,
      sourceStaleAfterMinutes: 30,
      unapprovedField: 1234,
    },
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  process.exitCode = undefined;
});
afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const run = async (...args: string[]) => {
  process.argv = [process.execPath, "scripts/sync.ts", ...args];
  await import("../../../../scripts/sync.ts");
};
it.each([90, 2])(
  "passes an explicit %i-day window only for this CLI invocation and emits fixed evidence",
  async (days) => {
    await run(`--window-days=${days}`);
    expect(mocks.sync).toHaveBeenCalledWith(expect.anything(), process.env, {
      windowDays: days,
    });
    expect(mocks.end).toHaveBeenCalledOnce();
    expect(process.exitCode).toBeUndefined();
    const summary = JSON.parse(String(vi.mocked(console.info).mock.calls.at(-1)?.[0]));
    expect(summary).toEqual({
      mode: "databricks",
      status: "success",
      stats: {
        windowDays: 90,
        matched: 4,
        sourceRefreshedAt: 123,
        sourceStaleAfterMinutes: 30,
      },
    });
  },
);
it("retains automatic window selection with no argument", async () => {
  await run();
  expect(mocks.sync).toHaveBeenCalledWith(expect.anything(), process.env, {
    windowDays: undefined,
  });
});
it.each([
  ["--window-days=1"],
  ["--window-days=090"],
  ["--window-days=90.0"],
  ["--window-days", "90"],
  ["--window-days=90", "--window-days=2"],
  ["--window-days=2", "extra"],
])("rejects malformed/extra arguments %j before creating the DB or source", async (...args) => {
  await run(...args);
  expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});
it.each(["failed", "skipped", "queued"])(
  "exits nonzero for %s so no incomplete one-off can pass rollout",
  async (status) => {
    mocks.sync.mockResolvedValue({ status, stats: {} });
    await run("--window-days=90");
    expect(process.exitCode).toBe(1);
    expect(mocks.end).toHaveBeenCalledOnce();
  },
);
it("disabled mode still creates no DB or attempt even with a valid override", async () => {
  vi.stubEnv("TELEMETRY_SOURCE", "disabled");
  await run("--window-days=90");
  expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
  expect(String(vi.mocked(console.info).mock.calls[0][0])).toContain('"status":"disabled"');
});
it("sanitizes unexpected command errors and still closes the pool", async () => {
  mocks.sync.mockRejectedValue(new Error("synthetic-secret-driver-row"));
  await run("--window-days=90");
  expect(process.exitCode).toBe(1);
  expect(mocks.end).toHaveBeenCalledOnce();
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(
    "synthetic-secret-driver-row",
  );
});
