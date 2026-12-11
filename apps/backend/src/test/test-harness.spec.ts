import { Logger } from "@nestjs/common";

import { TestHarness } from "./test-harness";

const app = TestHarness.App;

describe("TestHarness", () => {
  const written: string[] = [];
  const sink = { write: (line: string) => written.push(line) };

  afterEach(() => vi.restoreAllMocks());

  it("leaves Nest's logger usable after an app that logged to a sink is torn down", async () => {
    await app.setup({ logTo: sink });
    await app.teardown();

    expect(() => new Logger("Probe").log("after the app")).not.toThrow();
    expect(written.join("")).not.toContain("after the app");
  });

  it("logs to a second app's sink after the first app's cleanup fails", async () => {
    await app.setup({ logTo: sink });
    const first = app.application;
    const server = first.getHttpServer();
    expect(server).toHaveProperty("listening", true);
    vi.spyOn(
      app as unknown as { clearDatabase(): Promise<void> },
      "clearDatabase",
    ).mockRejectedValueOnce(new Error("The database is gone"));

    await expect(app.teardown()).rejects.toThrow("The database is gone");
    expect(server).toHaveProperty("listening", false);
    expect(() => new Logger("Probe").log("after a failed teardown")).not.toThrow();
    expect(() => app.application).toThrow("Call setup()");

    const second: string[] = [];
    try {
      await app.setup({ logTo: { write: (line) => second.push(line) } });
      expect(app.application).not.toBe(first);
      new Logger("Probe").log("in the second app");
      expect(second.join("")).toContain("in the second app");
      expect(written.join("")).not.toContain("in the second app");
    } finally {
      await app.teardown();
    }
  });
});
