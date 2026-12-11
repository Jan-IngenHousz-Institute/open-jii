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

  it("leaves Nest's logger usable when cleaning up after such an app fails", async () => {
    await app.setup({ logTo: sink });
    vi.spyOn(
      app as unknown as { clearDatabase(): Promise<void> },
      "clearDatabase",
    ).mockRejectedValueOnce(new Error("The database is gone"));

    await expect(app.teardown()).rejects.toThrow("The database is gone");
    expect(() => new Logger("Probe").log("after a failed teardown")).not.toThrow();
    await app.teardown();
  });
});
