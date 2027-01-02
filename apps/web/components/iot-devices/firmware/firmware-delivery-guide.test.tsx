import { render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { FirmwareDeliveryGuide } from "./firmware-delivery-guide";

// jsdom does not implement navigator.clipboard; user-event installs its own on
// setup(), so the assertion below reads the clipboard back rather than spying.
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: vi.fn().mockResolvedValue(undefined) },
  writable: true,
  configurable: true,
});

const GUIDE = "iot.devices.firmware.guide";

describe("FirmwareDeliveryGuide", () => {
  it("explains that rollouts are started by JII, not from this page", async () => {
    const user = userEvent.setup();
    render(<FirmwareDeliveryGuide family="ambyte" />);

    await user.click(screen.getByText("iot.devices.firmware.guide.title"));

    expect(screen.getByText("iot.devices.firmware.guide.intro")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.guide.step1")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.guide.step4")).toBeInTheDocument();
  });

  it("copies the job document example and confirms it", async () => {
    const user = userEvent.setup();
    render(<FirmwareDeliveryGuide family="ambyte" />);

    await user.click(screen.getByText("iot.devices.firmware.guide.title"));
    await user.click(screen.getByRole("button", { name: "common.copy" }));

    expect(await screen.findByRole("button", { name: "common.copied" })).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toContain(
      '"operation": "firmware-update"',
    );
  });

  it.each([
    {
      family: "ambit" as const,
      steps: ["ambit.step1", "ambit.step2", "ambit.step3", "ambit.step4"],
    },
    { family: "minipar" as const, steps: ["minipar.step1", "minipar.step2", "minipar.step3"] },
  ])("lists the $family's own steps and offers no job document", ({ family, steps }) => {
    render(<FirmwareDeliveryGuide family={family} defaultOpen />);

    expect(screen.getByText(`${GUIDE}.${family}.intro`)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      steps.map((step) => `${GUIDE}.${step}`),
    );
    expect(screen.queryByText(/firmware-update/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "common.copy" })).not.toBeInTheDocument();
  });
});
