import { beforeEach, describe, expect, it, vi } from "vitest";

import { AMBIT_COMMANDS } from "../driver/ambit/commands.ts";
import { AmbitDriver } from "../driver/ambit/driver.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import type { MockTransport } from "../driver/testing/mock-transport.ts";
import { createMockTransport } from "../driver/testing/mock-transport.ts";
import { readStoredCoefficients } from "./stored-coefficients.ts";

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

  it("does not reboot a family that cannot report its values any other way", async () => {
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    const transport = fakeConsole({});
    driver.initialize(transport);

    expect(await readStoredCoefficients(driver, "ambit")).toEqual({});
    expect(transport.sent).not.toContain(AMBIT_COMMANDS.REBOOT);
  });
});
