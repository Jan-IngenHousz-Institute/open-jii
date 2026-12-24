import { createFlashAction } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, within } from "@/test/test-utils";
import { formatDateTimeWithYear } from "@/util/date";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { FirmwareFlashList } from "./firmware-flash-list";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const PAGE_SIZE = 20;
const SERIALS = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };

type Flash = ReturnType<typeof createFlashAction>;

function pageOf(flashes: Flash[], page: number) {
  return {
    items: flashes.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    page,
    pageSize: PAGE_SIZE,
    totalPages: Math.ceil(flashes.length / PAGE_SIZE),
    totalCount: flashes.length,
  };
}

function mountFlashes(flashes: Flash[]) {
  return server.mount(contract.iot.listDeviceActions, {
    body: (call: SpyCall) => pageOf(flashes, Number(call.query.page)),
  });
}

async function renderList(flashes: Flash[]) {
  mountFlashes(flashes);
  render(<FirmwareFlashList deviceId={DEVICE_ID} />);

  return screen.findAllByRole("listitem");
}

describe("FirmwareFlashList", () => {
  it("shows each flash's release version, bench operator and outcome", async () => {
    const [row] = await renderList([
      createFlashAction({
        written: { tag: "v1.4.0", version: "1.4.0" },
        performedBy: { id: crypto.randomUUID(), name: "Bea Bench" },
      }),
    ]);

    expect(within(row).getByText("1.4.0")).toBeInTheDocument();
    expect(within(row).getByText("iot.devices.firmware.flashes.by:Bea Bench")).toBeInTheDocument();
    expect(
      within(row).getByText("iot.devices.firmware.flashes.outcome.succeeded"),
    ).toBeInTheDocument();
    // The tag says nothing the version does not.
    expect(within(row).queryByText(/flashes\.release/)).not.toBeInTheDocument();
  });

  it("dates each flash with its year, so a lifetime of flashes stays apart", async () => {
    const newerStart = "2027-12-01T12:00:00.000Z";
    const olderStart = "2026-12-01T12:00:00.000Z";
    const [newer, older] = await renderList([
      createFlashAction({ startedAt: newerStart }),
      createFlashAction({ startedAt: olderStart }),
    ]);

    const newerText = formatDateTimeWithYear(newerStart, "en-US");
    const olderText = formatDateTimeWithYear(olderStart, "en-US");
    expect(newerText).not.toBe(olderText);
    expect(within(newer).getByText(newerText)).toBeInTheDocument();
    expect(within(older).getByText(olderText)).toBeInTheDocument();
  });

  it("names the tag of a release candidate that ships the stable version", async () => {
    await renderList([createFlashAction({ written: { tag: "v1.4.0-rc.3", version: "1.4.0" } })]);

    expect(
      screen.getByText("iot.devices.firmware.flashes.release:v1.4.0-rc.3"),
    ).toBeInTheDocument();
  });

  it("says a flash that never reported a result has none, and nothing more", async () => {
    const [row] = await renderList([createFlashAction({ outcome: "started", finishedAt: null })]);

    expect(
      within(row).getByText("iot.devices.firmware.flashes.outcome.started"),
    ).toBeInTheDocument();
    expect(within(row).queryByText(/stoppedAt/)).not.toBeInTheDocument();
  });

  it("shows where a failed flash stopped, as stored when the page has no name for it, and the reason code's sentence", async () => {
    const [row] = await renderList([
      createFlashAction({
        outcome: "failed",
        failure: { step: "write_app", code: "UNIT_MISMATCH", values: SERIALS },
      }),
    ]);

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

  it("names a step the page knows in the reader's language", async () => {
    const [row] = await renderList([
      createFlashAction({
        outcome: "failed",
        failure: { step: "check_partition_table", code: "PARTITION_TABLE_MISMATCH", values: {} },
      }),
    ]);

    expect(
      within(row).getByText(
        "iot.devices.firmware.flashes.stoppedBeforeWriting:iot.devices.firmware.flashes.step.check_partition_table",
      ),
    ).toBeInTheDocument();
  });

  it("shows the code itself for stored values that no longer fit it", async () => {
    const [row] = await renderList([
      createFlashAction({
        outcome: "failed",
        failure: { step: "write_app", code: "UNIT_MISMATCH", values: { serial: "a4cf12aa93b1" } },
      }),
    ]);

    expect(within(row).getByText(/· UNIT_MISMATCH$/)).toBeInTheDocument();
    expect(within(row).queryByText(/errors\.reason/)).not.toBeInTheDocument();
  });

  it("shows what the unit printed as it printed it, labelled as coming from the device", async () => {
    const deviceMessage = "E (412) esp_image: image at 0x10000 has invalid magic byte\n  rst:0x3";
    await renderList([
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

  it("pages through every flash of a device with more than one page", async () => {
    const flashes = Array.from({ length: PAGE_SIZE + 1 }, (_, index) =>
      createFlashAction({ written: { tag: `v1.${index}.0`, version: `1.${index}.0` } }),
    );
    const spy = mountFlashes(flashes);
    render(<FirmwareFlashList deviceId={DEVICE_ID} />);

    expect(await screen.findAllByRole("listitem")).toHaveLength(PAGE_SIZE);
    expect(screen.getByText("iot.devices.pageOf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.devices.monitoring.previous" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "iot.devices.monitoring.next" }));

    expect(await screen.findByText("1.20.0")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(spy.calls.at(-1)?.query.page).toBe("2");
    expect(screen.getByRole("button", { name: "iot.devices.monitoring.next" })).toBeDisabled();
  });

  it("offers no pages when every flash fits on one", async () => {
    await renderList([createFlashAction()]);

    expect(screen.queryByText("iot.devices.pageOf")).not.toBeInTheDocument();
  });

  it("says when the device has no flash on record", async () => {
    mountFlashes([]);
    render(<FirmwareFlashList deviceId={DEVICE_ID} />);

    expect(await screen.findByText("iot.devices.firmware.flashes.empty")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("admits the flashes could not be loaded", async () => {
    server.mount(contract.iot.listDeviceActions, { status: 500 });
    render(<FirmwareFlashList deviceId={DEVICE_ID} />);

    expect(await screen.findByText("iot.devices.firmware.flashes.loadError")).toBeInTheDocument();
  });
});
