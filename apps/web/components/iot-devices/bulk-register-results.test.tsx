import { createIotDevice } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { BulkRegisterIotDevicesResult } from "@repo/api/domains/iot/iot.schema";

import { BulkRegisterResults } from "./bulk-register-results";

function buildResult(overrides: Partial<BulkRegisterIotDevicesResult> = {}) {
  const result: BulkRegisterIotDevicesResult = {
    devices: [
      { serialNumber: "AA:BB:CC:01", device: createIotDevice(), error: null, reason: null },
      { serialNumber: "AA:BB:CC:02", device: null, error: "Already registered", reason: null },
    ],
    groupId: null,
    groupError: null,
    ...overrides,
  };
  return result;
}

describe("BulkRegisterResults", () => {
  it("marks successes with a check and failures with their error", () => {
    render(<BulkRegisterResults result={buildResult()} />);

    const okRow = screen.getByText("AA:BB:CC:01").closest("li");
    expect(okRow?.querySelector("svg")).toHaveClass("text-status-active-foreground");

    const failedRow = screen.getByText("AA:BB:CC:02").closest("li");
    expect(failedRow?.querySelector("svg")).toHaveClass("text-status-stale-foreground");
    expect(screen.getByText("Already registered")).toBeInTheDocument();
  });

  it("says why a serial was refused, in the sentence written for its reason code", () => {
    const refused = {
      serialNumber: "AA:BB:CC:03",
      device: null,
      error: "A device with serial number AA:BB:CC:03 is registered to another organization.",
      reason: { code: "SERIAL_IN_OTHER_ORGANIZATION", details: { serialNumber: "AA:BB:CC:03" } },
    };

    render(<BulkRegisterResults result={buildResult({ devices: [refused] })} />);

    expect(
      screen.getByText("errors.reason.SERIAL_IN_OTHER_ORGANIZATION:AA:BB:CC:03"),
    ).toBeInTheDocument();
    expect(screen.queryByText(refused.error)).not.toBeInTheDocument();
  });

  it("shows the group error line when linking failed", () => {
    render(<BulkRegisterResults result={buildResult({ groupError: "Group is gone" })} />);

    expect(screen.getByText("iot.devices.bulkDialog.groupError")).toBeInTheDocument();
  });

  it("omits the group error line when linking succeeded", () => {
    render(<BulkRegisterResults result={buildResult()} />);

    expect(screen.queryByText("iot.devices.bulkDialog.groupError")).not.toBeInTheDocument();
  });
});
