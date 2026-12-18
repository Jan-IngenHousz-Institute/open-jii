import { beforeEach, describe, expect, it, vi } from "vitest";

import { AmbitDriver } from "../driver/ambit/driver.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import type { MockTransport } from "../driver/testing/mock-transport.ts";
import { createMockTransport } from "../driver/testing/mock-transport.ts";
import { STORED_READ_TIMEOUT_MS, readStoredCoefficients } from "./stored-coefficients.ts";

function fakeConsole(replies: Record<string, string>): MockTransport & { sent: string[] } {
  const transport = createMockTransport();
  const sent: string[] = [];

  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const line = payload.trim();
    sent.push(line);
    setTimeout(() => transport.simulateData(replies[line] ?? "error:unknown_command\n"), 0);
    return Promise.resolve();
  });

  return Object.assign(transport, { sent });
}

describe("readStoredCoefficients", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("reads a MiniPAR's PAR coefficients with get_cal_par", async () => {
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    const transport = fakeConsole({ get_cal_par: "\nslope=0.960000,intercept=-1.080000\n" });
    driver.initialize(transport);

    const stored = await readStoredCoefficients(driver, "minipar");

    expect(stored).toEqual({ par: { slope: 0.96, intercept: -1.08 } });
    expect(transport.sent).toEqual(["get_cal_par"]);
  });

  it("leaves a block out when the unit's reply does not parse", async () => {
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(fakeConsole({ get_cal_par: "\nerror:unknown_command\n" }));

    expect(await readStoredCoefficients(driver, "minipar")).toEqual({});
  });

  it("sends nothing to an Ambit, which reports its values only in a boot dump", async () => {
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    const transport = fakeConsole({ hello: "NEW Bench Ready\n" });
    await driver.initialize(transport);
    const sentOnConnect = transport.sent.length;

    expect(await readStoredCoefficients(driver, "ambit")).toEqual({});
    expect(transport.sent).toHaveLength(sentOnConnect);
  });

  it("gives up on a unit that stays silent after its own short timeout", async () => {
    const driver = new MiniParDriver({ timeoutMs: 10_000, protocolTimeoutMs: 10_000 });
    const transport = createMockTransport();
    vi.mocked(transport.send).mockResolvedValue(undefined);
    driver.initialize(transport);
    const started = Date.now();

    expect(await readStoredCoefficients(driver, "minipar")).toEqual({});
    expect(Date.now() - started).toBeLessThan(STORED_READ_TIMEOUT_MS + 500);
  });
});
