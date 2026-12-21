import type { BenchFlashFailure } from "@/hooks/iot/useBenchFlash/bench-flash";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashState } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { SerialPort } from "@repo/iot/transport/web";

import { FirmwareFlashPanel } from "./firmware-flash-panel";

vi.mock("@/hooks/iot/useBenchFlash/useBenchFlash", () => ({ useBenchFlash: vi.fn() }));
vi.mock("@/hooks/iot/useIotBrowserSupport", () => ({ useIotBrowserSupport: vi.fn() }));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const SERIAL = "94A9901C2B3D";

const connect = vi.fn<() => Promise<void>>();
const flash = vi.fn<(port: SerialPort, release: FirmwareRelease) => Promise<void>>();
const chooseAgain = vi.fn<() => Promise<void>>();

const PORT: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

function withState(state: BenchFlashState) {
  vi.mocked(useBenchFlash).mockReturnValue({ state, connect, flash, chooseAgain });
}

function withUnitReporting(reported: string | null) {
  withState({ kind: "ready", port: PORT, reported });
}

const FLASH_BUTTON = /flash\.(update|reflash):/;

function mountFlashes(flashes: ReturnType<typeof createFlashAction>[] = []) {
  server.mount(contract.iot.listDeviceActions, {
    body: { items: flashes, page: 1, pageSize: 20, totalPages: 1, totalCount: flashes.length },
  });
}

const RELEASES = [
  createFirmwareRelease({ version: "v1.5.0-rc.1", prerelease: true }),
  createFirmwareRelease({ version: "v1.4.0" }),
  createFirmwareRelease({ version: "v1.3.0" }),
  createFirmwareRelease({ version: "calibratron-2" }),
];

function renderPanel(reportedVersion: string | null, releases: FirmwareRelease[] = RELEASES) {
  return render(
    <FirmwareFlashPanel
      deviceId={DEVICE_ID}
      serialNumber={SERIAL}
      releases={releases}
      reportedVersion={reportedVersion}
    />,
  );
}

async function pick(version: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: version }));
}

beforeEach(() => {
  connect.mockReset().mockResolvedValue(undefined);
  flash.mockReset().mockResolvedValue(undefined);
  chooseAgain.mockReset().mockResolvedValue(undefined);
  vi.mocked(useIotBrowserSupport).mockReturnValue({
    bluetooth: false,
    serial: true,
    any: true,
    bluetoothReason: "device",
    serialReason: null,
  });
  withState({ kind: "idle" });
  mountFlashes();
});

describe("FirmwareFlashPanel", () => {
  it("says when no release can be flashed", () => {
    renderPanel("1.3.0", [createFirmwareRelease({ version: "calibratron-2" })]);

    expect(screen.getByText("iot.devices.firmware.flash.noRelease")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks for the unit's port before it offers any release", async () => {
    renderPanel("1.3.0");

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flash.plugIn")).toBeInTheDocument();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }));

    expect(connect).toHaveBeenCalled();
  });

  it("asks the unit on a port it was handed at once, with no port to choose meanwhile", () => {
    withState({ kind: "readingUnit" });
    const handed = { port: PORT, grantedBefore: [PORT] };

    render(
      <FirmwareFlashPanel
        deviceId={DEVICE_ID}
        serialNumber={SERIAL}
        releases={RELEASES}
        reportedVersion={null}
        port={handed}
      />,
    );

    expect(useBenchFlash).toHaveBeenCalledWith(
      { deviceId: DEVICE_ID, serialNumber: SERIAL },
      handed,
    );
    expect(screen.getByText("iot.devices.firmware.flash.stage.readingUnit")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).not.toBeInTheDocument();
  });

  it("says flashing needs a browser that reaches a serial port", () => {
    vi.mocked(useIotBrowserSupport).mockReturnValue({
      bluetooth: false,
      serial: false,
      any: false,
      bluetoothReason: "browser",
      serialReason: "browser",
    });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.noSerial")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).toBeDisabled();
  });

  it("shows the port chooser and then the question to the unit, with no release offered yet", () => {
    withState({ kind: "choosingPort" });
    const { unmount } = renderPanel("1.3.0");
    expect(screen.getByText("iot.devices.firmware.flash.stage.choosingPort")).toBeInTheDocument();
    unmount();

    withState({ kind: "readingUnit" });
    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.stage.readingUnit")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).toBeDisabled();
  });

  it("picks the newest stable release newer than the unit's and flashes it on the chosen port", async () => {
    withUnitReporting("1.3.0");
    renderPanel(null);

    expect(screen.getByText("iot.devices.firmware.flash.unitRuns:1.3.0")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ }));

    expect(screen.getByRole("combobox")).toHaveTextContent("v1.4.0");
    expect(flash).toHaveBeenCalledWith(PORT, expect.objectContaining({ version: "v1.4.0" }));
  });

  it("offers only releases with a version tag and the Ambit's images", async () => {
    withUnitReporting("1.3.0");
    renderPanel("1.3.0");

    await userEvent.setup().click(screen.getByRole("combobox"));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "v1.5.0-rc.1 · iot.devices.firmware.prerelease",
      "v1.4.0",
      "v1.3.0",
    ]);
  });

  it("picks nothing when the unit reports the newest release, and offers it only as a reflash", async () => {
    withUnitReporting("1.4.0");
    renderPanel(null);

    expect(screen.queryByRole("button", { name: FLASH_BUTTON })).not.toBeInTheDocument();

    await pick("v1.4.0");

    expect(screen.getByText("iot.devices.firmware.flash.reflashHint:1.4.0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.reflash:v1\.4\.0/ })).toBeEnabled();

    await pick("v1.3.0");

    expect(
      screen.getByText("iot.devices.firmware.flash.olderRefused:v1.3.0:1.4.0"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.update:v1\.3\.0/ })).toBeDisabled();
  });

  it("judges against the unit when it reports a newer version than the platform knows", async () => {
    withUnitReporting("1.6.0");
    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.pickRelease")).toBeInTheDocument();

    await pick("v1.4.0");

    expect(
      screen.getByText("iot.devices.firmware.flash.olderRefused:v1.4.0:1.6.0"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ })).toBeDisabled();
  });

  it("falls back to the newer of the reported and flashed versions when the unit names none", async () => {
    mountFlashes([createFlashAction({ written: { tag: "v1.4.0", version: "1.4.0" } })]);
    withUnitReporting(null);
    renderPanel("1.3.0");

    expect(
      await screen.findByText("iot.devices.firmware.flash.unitSilent:1.4.0"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flash.pickRelease")).toBeInTheDocument();

    await pick("v1.3.0");

    expect(screen.getByRole("button", { name: /flash\.update:v1\.3\.0/ })).toBeDisabled();
  });

  it("treats a unit that names nothing, with no version known, as blank and refuses nothing", async () => {
    withUnitReporting(null);
    renderPanel(null);

    expect(screen.getByText("iot.devices.firmware.flash.unitBlank")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ })).toBeEnabled();

    await pick("v1.3.0");

    expect(screen.queryByText(/olderRefused/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.update:v1\.3\.0/ })).toBeEnabled();
  });

  it("lets the person choose another port once the unit was read", async () => {
    withUnitReporting("1.3.0");
    renderPanel(null);

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.chooseOtherPort" }));

    expect(connect).toHaveBeenCalled();
  });

  it("shows the connect with no picker while the flash runs", () => {
    withState({ kind: "running", stage: "connecting" });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.stage.connecting")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the write with its progress", () => {
    withState({
      kind: "running",
      stage: "writing",
      progress: { image: "ambit-fw-v1.4.0.bin", written: 50, total: 200 },
    });

    renderPanel("1.3.0");

    expect(
      screen.getByText("iot.devices.firmware.flash.stage.writing:ambit-fw-v1.4.0.bin"),
    ).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "ambit-fw-v1.4.0.bin" })).toBeInTheDocument();
  });

  it("shows the verify", () => {
    withState({ kind: "running", stage: "verifying" });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.stage.verifying")).toBeInTheDocument();
  });

  it("shows the restart, and asks for the port again when it did not come back", async () => {
    withState({ kind: "running", stage: "restarting", route: "same-port" });
    const { unmount } = renderPanel("1.3.0");
    expect(screen.getByText("iot.devices.firmware.flash.stage.restarting")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.flash.chooseAgain")).not.toBeInTheDocument();
    unmount();

    withState({ kind: "running", stage: "restarting", route: "choose-again" });
    renderPanel("1.3.0");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }));

    expect(screen.getByText("iot.devices.firmware.flash.chooseAgain")).toBeInTheDocument();
    expect(chooseAgain).toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("says what the unit runs once it is done, and offers to choose the port again", () => {
    withState({ kind: "done", version: "1.4.0" });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.done:1.4.0")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).toBeEnabled();
  });

  it.each<[string, BenchFlashFailure, string]>([
    [
      "another unit",
      {
        step: "check_unit",
        code: "UNIT_MISMATCH",
        values: { deviceSerial: SERIAL, reportedSerial: "94:a9:90:1c:2b:3e" },
      },
      `errors.reason.UNIT_MISMATCH:${SERIAL}:94:a9:90:1c:2b:3e`,
    ],
    [
      "another partition table",
      { step: "check_partition_table", code: "PARTITION_TABLE_MISMATCH", values: {} },
      "errors.reason.PARTITION_TABLE_MISMATCH",
    ],
    [
      "a digest mismatch",
      { step: "download", code: "IMAGE_DIGEST_MISMATCH", values: { file: "bootloader.bin" } },
      "errors.reason.IMAGE_DIGEST_MISMATCH:bootloader.bin",
    ],
    [
      "a verify mismatch",
      { step: "verify", code: "FLASH_VERIFY_MISMATCH", values: { file: "boot_app0.bin" } },
      "errors.reason.FLASH_VERIFY_MISMATCH:boot_app0.bin",
    ],
    [
      "a restart that timed out",
      { step: "restart", code: "RESTART_TIMEOUT", values: { seconds: 180 } },
      "errors.reason.RESTART_TIMEOUT:180",
    ],
  ])("refuses %s with the step's name and its translated sentence", (_name, failure, sentence) => {
    withState({ kind: "failed", failure });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent(
      `iot.devices.firmware.flashes.stoppedAt:iot.devices.firmware.flashes.step.${failure.step}`,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
  });

  it("shows what the unit printed, labelled as coming from the device", () => {
    withState({
      kind: "failed",
      failure: {
        step: "restart",
        code: "RESTART_VERSION_MISMATCH",
        values: { expected: "1.4.0", reported: "1.3.2" },
        deviceMessage: "NEW AmbitV003 Ready FW:1.3.2",
      },
    });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flashes.deviceMessage")).toBeInTheDocument();
    expect(screen.getByText("NEW AmbitV003 Ready FW:1.3.2")).toBeInTheDocument();
  });

  it("says nothing was written when the release could not be read", () => {
    withState({ kind: "notStarted", reason: "releaseUnreadable" });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.releaseUnreadable",
    );
  });
});
