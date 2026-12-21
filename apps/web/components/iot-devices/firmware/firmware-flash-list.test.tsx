import { createFlashAction } from "@/test/factories";
import { render, screen, within } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { FirmwareFlashList } from "./firmware-flash-list";

const SERIALS = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };

function renderList(flashes: ReturnType<typeof createFlashAction>[]) {
  return render(<FirmwareFlashList flashes={flashes} isLoading={false} isError={false} />);
}

describe("FirmwareFlashList", () => {
  it("shows each flash's release version, bench operator and outcome", () => {
    renderList([
      createFlashAction({
        written: { tag: "v1.4.0", version: "1.4.0" },
        performedBy: { id: crypto.randomUUID(), name: "Bea Bench" },
      }),
    ]);

    const row = screen.getByRole("listitem");
    expect(within(row).getByText("1.4.0")).toBeInTheDocument();
    expect(within(row).getByText("iot.devices.firmware.flashes.by:Bea Bench")).toBeInTheDocument();
    expect(
      within(row).getByText("iot.devices.firmware.flashes.outcome.succeeded"),
    ).toBeInTheDocument();
    // The tag says nothing the version does not.
    expect(within(row).queryByText(/flashes\.release/)).not.toBeInTheDocument();
  });

  it("names the tag of a release candidate that ships the stable version", () => {
    renderList([createFlashAction({ written: { tag: "v1.4.0-rc.3", version: "1.4.0" } })]);

    expect(
      screen.getByText("iot.devices.firmware.flashes.release:v1.4.0-rc.3"),
    ).toBeInTheDocument();
  });

  it("says a flash that never reported a result has none, and nothing more", () => {
    renderList([createFlashAction({ outcome: "started", finishedAt: null })]);

    const row = screen.getByRole("listitem");
    expect(
      within(row).getByText("iot.devices.firmware.flashes.outcome.started"),
    ).toBeInTheDocument();
    expect(within(row).queryByText(/stoppedAt/)).not.toBeInTheDocument();
  });

  it("shows where a failed flash stopped and the reason code's sentence", () => {
    renderList([
      createFlashAction({
        outcome: "failed",
        failure: { step: "write_app", code: "UNIT_MISMATCH", values: SERIALS },
      }),
    ]);

    const row = screen.getByRole("listitem");
    expect(
      within(row).getByText("iot.devices.firmware.flashes.outcome.failed"),
    ).toBeInTheDocument();
    expect(
      within(row).getByText("iot.devices.firmware.flashes.stoppedAt:write_app"),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(/errors\.reason\.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1/),
    ).toBeInTheDocument();
    expect(
      within(row).queryByText("iot.devices.firmware.flashes.deviceMessage"),
    ).not.toBeInTheDocument();
  });

  it("shows what the unit printed as it printed it, labelled as coming from the device", () => {
    const deviceMessage = "E (412) esp_image: image at 0x10000 has invalid magic byte\n  rst:0x3";
    renderList([
      createFlashAction({
        outcome: "failed",
        failure: { step: "verify", code: "UNIT_MISMATCH", values: SERIALS, deviceMessage },
      }),
    ]);

    const figure = screen.getByRole("figure");
    expect(
      within(figure).getByText("iot.devices.firmware.flashes.deviceMessage"),
    ).toBeInTheDocument();
    expect(
      within(figure).getByText((_, element) => element?.textContent === deviceMessage),
    ).toBeInTheDocument();
  });

  it("says when the device has no flash on record", () => {
    renderList([]);

    expect(screen.getByText("iot.devices.firmware.flashes.empty")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("admits the flashes could not be loaded", () => {
    render(<FirmwareFlashList flashes={undefined} isLoading={false} isError />);

    expect(screen.getByText("iot.devices.firmware.flashes.loadError")).toBeInTheDocument();
  });
});
