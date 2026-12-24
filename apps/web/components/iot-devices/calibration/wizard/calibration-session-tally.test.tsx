import { render, screen, within } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationSessionTally } from "./calibration-session-tally";
import type { SessionUnit } from "./session-unit";

const DONE = { status: "done" } as const;

function unit(overrides: Partial<SessionUnit> = {}): SessionUnit {
  return {
    turn: 1,
    serial: "AA:BB:CC:DD:EE:01",
    deviceId: null,
    deviceName: null,
    runId: crypto.randomUUID(),
    steps: { registered: { status: "already" }, recorded: DONE },
    ...overrides,
  };
}

describe("CalibrationSessionTally", () => {
  it("counts what was recorded against what passed through the bench", () => {
    render(
      <CalibrationSessionTally
        units={[
          unit(),
          unit({
            turn: 2,
            steps: {
              registered: DONE,
              recorded: {
                status: "failed",
                reason: { source: "bench", headline: "Compute failed" },
              },
            },
          }),
          unit({ turn: 3 }),
        ]}
      />,
    );

    expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
    expect(screen.getAllByText("iot.calibration.sitting.step.recorded.done")).toHaveLength(2);
    expect(screen.getByText("iot.calibration.sitting.step.recorded.failed")).toBeInTheDocument();
  });

  // A registered unit is known by the name its operator gave it, not by a MAC.
  it("prefers the device name and falls back to the serial", () => {
    render(
      <CalibrationSessionTally
        units={[unit({ deviceName: "Ambit 14" }), unit({ turn: 2, serial: "AA:BB:CC:DD:EE:02" })]}
      />,
    );

    expect(screen.getByText("Ambit 14")).toBeInTheDocument();
    expect(screen.getByText("AA:BB:CC:DD:EE:02")).toBeInTheDocument();
  });

  it("shows each step a unit reached, in the order the sitting takes them", () => {
    render(
      <CalibrationSessionTally
        units={[
          unit({
            deviceName: "MiniPAR 01",
            steps: { written: DONE, recorded: DONE, registered: DONE },
          }),
        ]}
      />,
    );

    const steps = within(screen.getByText("MiniPAR 01").closest("li") ?? document.body)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(steps).toEqual([
      "iot.calibration.sitting.step.registered.done",
      "iot.calibration.sitting.step.recorded.done",
      "iot.calibration.sitting.step.written.done",
    ]);
  });

  it("says a unit registered before the sitting was already registered", () => {
    render(<CalibrationSessionTally units={[unit()]} />);

    expect(screen.getByText("iot.calibration.sitting.step.registered.already")).toBeInTheDocument();
  });

  it("names the step that failed and the platform's reason, so it is not retried blind", () => {
    render(
      <CalibrationSessionTally
        units={[
          unit({
            runId: null,
            steps: {
              registered: {
                status: "failed",
                reason: {
                  source: "platform",
                  error: {
                    kind: "reason",
                    code: "SERIAL_ALREADY_REGISTERED",
                    text: "That serial is taken",
                  },
                },
              },
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("iot.calibration.sitting.step.registered.failed")).toBeInTheDocument();
    expect(screen.getByText("That serial is taken")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.sitting.step.recorded.done")).toBeNull();
  });

  it("keeps what the bench ran into beside its headline", () => {
    render(
      <CalibrationSessionTally
        units={[
          unit({
            steps: {
              registered: { status: "already" },
              recorded: DONE,
              written: {
                status: "failed",
                reason: {
                  source: "bench",
                  headline: "The write broke off.",
                  detail: { kind: "message", text: "timeout" },
                },
              },
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("iot.calibration.sitting.step.written.failed")).toBeInTheDocument();
    expect(screen.getByText("The write broke off.")).toBeInTheDocument();
    expect(screen.getByText("timeout")).toBeInTheDocument();
  });

  it("renders nothing but its heading before any unit has had a turn", () => {
    render(<CalibrationSessionTally units={[]} />);

    expect(screen.getByText("iot.calibration.sitting.thisSitting")).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});
