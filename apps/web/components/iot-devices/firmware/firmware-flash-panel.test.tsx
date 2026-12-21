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

import { FirmwareFlashPanel } from "./firmware-flash-panel";

vi.mock("@/hooks/iot/useBenchFlash/useBenchFlash", () => ({ useBenchFlash: vi.fn() }));
vi.mock("@/hooks/iot/useIotBrowserSupport", () => ({ useIotBrowserSupport: vi.fn() }));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const SERIAL = "94A9901C2B3D";

const flash = vi.fn<(release: FirmwareRelease) => Promise<void>>();
const chooseAgain = vi.fn<() => Promise<void>>();

function withState(state: BenchFlashState) {
  vi.mocked(useBenchFlash).mockReturnValue({
    state,
    flash,
    chooseAgain,
    reset: vi.fn(),
  });
}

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

  it("picks the newest stable release at first and flashes it on click", async () => {
    renderPanel("1.3.0");

    const button = screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ });
    await userEvent.setup().click(button);

    expect(screen.getByRole("combobox")).toHaveTextContent("v1.4.0");
    expect(flash).toHaveBeenCalledWith(expect.objectContaining({ version: "v1.4.0" }));
  });

  it("offers only releases with a version tag and the Ambit's images", async () => {
    renderPanel("1.3.0");

    await userEvent.setup().click(screen.getByRole("combobox"));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "v1.5.0-rc.1 · iot.devices.firmware.prerelease",
      "v1.4.0",
      "v1.3.0",
    ]);
  });

  it("picks nothing when the unit already runs the newest release, and offers it as a reflash", async () => {
    renderPanel("1.4.0");

    expect(screen.queryByRole("button", { name: /flash\./ })).not.toBeInTheDocument();

    await pick("v1.4.0");

    expect(screen.getByText("iot.devices.firmware.flash.reflashHint:1.4.0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.reflash:v1\.4\.0/ })).toBeEnabled();
  });

  it("counts a version flashed at the bench as the one the unit runs", async () => {
    mountFlashes([createFlashAction({ written: { tag: "v1.4.0", version: "1.4.0" } })]);

    renderPanel(null);

    expect(await screen.findByText("iot.devices.firmware.flash.pickRelease")).toBeInTheDocument();
  });

  it("refuses a release older than the one the unit runs", async () => {
    renderPanel("1.4.0");

    await pick("v1.3.0");

    expect(
      screen.getByText("iot.devices.firmware.flash.olderRefused:v1.3.0:1.4.0"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /flash\.update:v1\.3\.0/ })).toBeDisabled();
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
    expect(screen.getByRole("button", { name: /flash\.update/ })).toBeDisabled();
  });

  it("asks for the port, then shows the connect, and keeps the picker shut while it runs", () => {
    withState({ kind: "choosingPort" });
    const { unmount } = renderPanel("1.3.0");
    expect(screen.getByText("iot.devices.firmware.flash.stage.choosingPort")).toBeInTheDocument();
    unmount();

    withState({ kind: "running", stage: "connecting" });
    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.stage.connecting")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: /flash\.update/ })).toBeDisabled();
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
      .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.chooseAgainAction" }));

    expect(screen.getByText("iot.devices.firmware.flash.chooseAgain")).toBeInTheDocument();
    expect(chooseAgain).toHaveBeenCalled();
  });

  it("says what the unit runs once it is done", () => {
    withState({ kind: "done", version: "1.4.0" });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.done:1.4.0")).toBeInTheDocument();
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
  ])("refuses %s with the step and its translated sentence", (_name, failure, sentence) => {
    withState({ kind: "failed", failure });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent(
      `iot.devices.firmware.flash.failed:${failure.step}`,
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
