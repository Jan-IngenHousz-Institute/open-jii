import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import type { AmbyteClockOutcome } from "@/hooks/iot/useBenchFlash/ambyte-unit-check";
import type { AmbyteWifiOutcome } from "@/hooks/iot/useBenchFlash/ambyte-wifi-check";
import type {
  BenchFlashFailure,
  BenchFlashResult,
  KeptRelease,
} from "@/hooks/iot/useBenchFlash/bench-flash";
import type { SettingsWrite } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { CheckedRelease } from "@/hooks/iot/useBenchFlash/checked-release";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashState, ReadyUnit } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { UnitStorage } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { checkedRelease, manifestImages } from "@/test/bench-release";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createFirmwareRelease,
  createFlashAction,
  createIotDeviceDetail,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import type { SerialPort } from "@repo/iot/transport/web";

import { FirmwareFlashPanel } from "./firmware-flash-panel";

vi.mock("@/hooks/iot/useBenchFlash/useBenchFlash", () => ({ useBenchFlash: vi.fn() }));
vi.mock("@/hooks/iot/useIotBrowserSupport", () => ({ useIotBrowserSupport: vi.fn() }));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const SERIAL = "94A9901C2B3D";

const connect = vi.fn<() => Promise<void>>();
const check =
  vi.fn<
    (
      ready: ReadyUnit,
      release: FirmwareRelease,
      unfinished: FlashWritten | null,
    ) => Promise<CheckedRelease | undefined>
  >();
const flash =
  vi.fn<
    (
      unit: Pick<ReadyUnit, "port" | "serial">,
      release: CheckedRelease,
      settings?: SettingsWrite,
    ) => Promise<BenchFlashResult | undefined>
  >();
const writeSettings =
  vi.fn<
    (
      unit: Pick<ReadyUnit, "port" | "serial">,
      kept: KeptRelease,
      settings: SettingsWrite,
    ) => Promise<BenchFlashResult | undefined>
  >();
const confirmUnit = vi.fn<(ready: ReadyUnit) => Promise<ReadyUnit | undefined>>();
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
  vi.mocked(useBenchFlash).mockReturnValue({
    state,
    connect,
    check,
    confirmUnit,
    flash,
    writeSettings,
    chooseAgain,
  });
}

function withUnitReporting(reported: string | null, unit: Partial<ReadyUnit> = {}) {
  const storage: UnitStorage = { kind: "declared", formats: null };
  withState({ kind: "ready", port: PORT, serial: SERIAL, reported, storage, ...unit });
}

/** What the check hands back for any release: the panel passes it on without looking inside. */
let checked: CheckedRelease;

beforeAll(async () => {
  checked = await checkedRelease({
    family: "ambit",
    images: manifestImages("ambit-fw-v1.4.0.bin"),
    version: "1.4.0",
  });
});

const NOT_SIGNED: BenchFlashFailure = {
  step: "check_release",
  code: "RELEASE_NOT_SIGNED",
  values: { version: "2.3.0" },
};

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

const DEVICE = createIotDeviceDetail({ id: DEVICE_ID, serialNumber: SERIAL, deviceType: "ambit" });

function renderPanel(reportedVersion: string | null, releases: FirmwareRelease[] = RELEASES) {
  return render(
    <FirmwareFlashPanel
      family="ambit"
      device={DEVICE}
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
  check.mockReset().mockImplementation(() => Promise.resolve(checked));
  confirmUnit.mockReset().mockImplementation((ready) => Promise.resolve(ready));
  flash.mockReset().mockResolvedValue(undefined);
  writeSettings.mockReset().mockResolvedValue(undefined);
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

  it("says before the flash that an Ambit must be on its serial adapter, and nothing of an Ambyte", () => {
    const { unmount } = renderPanel("1.3.0");
    expect(screen.getByText("iot.devices.firmware.flash.ambitAdapter")).toBeInTheDocument();
    unmount();

    renderAmbyte();

    expect(screen.getByText("iot.devices.firmware.flash.plugIn")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.flash.ambitAdapter")).not.toBeInTheDocument();
  });

  it("asks the unit on a port it was handed at once, with no port to choose meanwhile", () => {
    withState({ kind: "readingUnit" });
    const handed = { port: PORT, mac: SERIAL, grantedBefore: [PORT] };

    render(
      <FirmwareFlashPanel
        family="ambit"
        device={DEVICE}
        releases={RELEASES}
        reportedVersion={null}
        port={handed}
      />,
    );

    expect(useBenchFlash).toHaveBeenCalledWith(
      { deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" },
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
    expect(check).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "ready", port: PORT }),
      expect.objectContaining({ version: "v1.4.0" }),
      null,
    );
    expect(flash).toHaveBeenCalledWith(
      expect.objectContaining({ port: PORT, serial: SERIAL }),
      checked,
    );
  });

  describe("on a device registered under a typed serial", () => {
    const LABELLED = { ...DEVICE, name: "Ambit 7", serialNumber: "AMB-07" };

    async function askToFlash() {
      withUnitReporting("1.3.0");
      render(
        <FirmwareFlashPanel
          family="ambit"
          device={LABELLED}
          releases={RELEASES}
          reportedVersion={null}
        />,
      );
      await userEvent.setup().click(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ }));
      return screen.findByRole("alertdialog", {
        name: "iot.devices.firmware.flash.unchecked.title:v1.4.0:Ambit 7",
      });
    }

    it("flashes once a person confirms the unit, which the platform cannot check", async () => {
      const dialog = await askToFlash();

      expect(
        within(dialog).getByText("iot.devices.firmware.flash.unchecked.serial:AMB-07"),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText("iot.devices.firmware.flash.unchecked.body"),
      ).toBeInTheDocument();
      expect(check).not.toHaveBeenCalled();

      await userEvent.setup().click(
        within(dialog).getByRole("button", {
          name: "iot.devices.firmware.flash.unchecked.action",
        }),
      );

      await waitFor(() =>
        expect(flash).toHaveBeenCalledWith(
          expect.objectContaining({ port: PORT, serial: SERIAL }),
          checked,
        ),
      );
    });

    it("writes nothing when the person backs out", async () => {
      const dialog = await askToFlash();

      await userEvent.setup().click(
        within(dialog).getByRole("button", {
          name: "iot.devices.firmware.flash.unchecked.cancel",
        }),
      );

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(check).not.toHaveBeenCalled();
      expect(flash).not.toHaveBeenCalled();
    });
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

  describe("on a device with a calibration made up to 1.3.0", () => {
    function renderCalibrated() {
      server.mount(contract.iot.getActiveDeviceCalibration, {
        body: createActiveDeviceCalibration({
          blocks: {
            par: createActiveCalibrationBlock({
              firmwareRange: createProvenFirmwareRange({ maxFirmwareVersion: "1.3.0" }),
            }),
          },
        }),
      });
      return render(
        <CalibrationFlagProvider isEnabled>
          <FirmwareFlashPanel
            family="ambit"
            device={DEVICE}
            releases={RELEASES}
            reportedVersion={null}
          />
        </CalibrationFlagProvider>,
      );
    }

    it("warns before a release leaves the range, and still flashes it", async () => {
      withUnitReporting("1.3.0");
      renderCalibrated();

      expect(
        await screen.findByText(/recalibration\.afterFlash:par:.*:v1\.4\.0/),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ })).toBeEnabled();

      await pick("v1.3.0");

      expect(screen.queryByText(/recalibration\.afterFlash/)).not.toBeInTheDocument();
    });

    it("leaves the warning out for a release that is refused anyway", async () => {
      withUnitReporting("1.5.0");
      renderCalibrated();

      await pick("v1.5.0-rc.1 · iot.devices.firmware.prerelease");
      expect(await screen.findByText(/recalibration\.afterFlash/)).toBeInTheDocument();

      await pick("v1.4.0");
      expect(screen.getByText(/olderRefused/)).toBeInTheDocument();
      expect(screen.queryByText(/recalibration\.afterFlash/)).not.toBeInTheDocument();
    });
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

  it("says to plug a unit in again that stays silent after its restart, with no port to choose", () => {
    withState({ kind: "running", stage: "restarting", route: "silent" });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flash.stillSilent")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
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

  it("says a flash still runs on the chosen port, and offers to choose the port again", () => {
    withState({ kind: "portFlashing" });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent("iot.devices.firmware.flash.portFlashing");
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).toBeEnabled();
  });

  it("says what the unit runs once it is done, and offers to choose the port again", () => {
    withState({ kind: "done", version: "1.4.0", written: "release" });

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
    [
      "an Ambyte naming another thing",
      {
        step: "check_identity",
        code: "THING_NAME_MISMATCH",
        values: { expected: "ambyte-A", reported: "ambyte-B" },
      },
      "errors.reason.THING_NAME_MISMATCH:ambyte-A:ambyte-B",
    ],
  ])("refuses %s with the step's name and its translated sentence", (_name, failure, sentence) => {
    withState({ kind: "failed", failure, isUnrecorded: false });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent(
      `iot.devices.firmware.flashes.step.${failure.step}`,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(screen.getByRole("alert")).not.toHaveTextContent("flashes.notRecorded");
  });

  it.each([
    ["connect", "stoppedBeforeWriting"],
    ["check_partition_table", "stoppedBeforeWriting"],
    ["verify", "stoppedAt"],
  ] as const)(
    "says whether anything was written by %s, and that the platform did not record it",
    (step, stopped) => {
      withState({
        kind: "failed",
        failure: { step, code: "BOOTLOADER_NO_ANSWER", values: {} },
        isUnrecorded: true,
      });

      renderPanel("1.3.0");

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        `iot.devices.firmware.flashes.${stopped}:iot.devices.firmware.flashes.step.${step}`,
      );
      expect(alert).toHaveTextContent("errors.reason.BOOTLOADER_NO_ANSWER");
      expect(alert).toHaveTextContent("iot.devices.firmware.flashes.notRecorded");
    },
  );

  it("shows what the unit printed, labelled as coming from the device", () => {
    withState({
      kind: "failed",
      failure: {
        step: "restart",
        code: "RESTART_VERSION_MISMATCH",
        values: { expected: "1.4.0", reported: "1.3.2" },
        deviceMessage: "NEW AmbitV003 Ready FW:1.3.2",
      },
      isUnrecorded: false,
    });

    renderPanel("1.3.0");

    expect(screen.getByText("iot.devices.firmware.flashes.deviceMessage")).toBeInTheDocument();
    expect(screen.getByText("NEW AmbitV003 Ready FW:1.3.2")).toBeInTheDocument();
  });

  it("holds the picker still while a release is checked, and flashes nothing when it is refused", async () => {
    withUnitReporting("1.3.0", { check: { kind: "checking" } });
    const { unmount } = renderPanel(null);

    expect(screen.getByRole("status")).toHaveTextContent(
      "iot.devices.firmware.flash.stage.downloading",
    );
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: FLASH_BUTTON })).toBeDisabled();
    unmount();

    check.mockResolvedValue(undefined);
    withUnitReporting("1.3.0", {
      check: {
        kind: "refused",
        failure: { step: "download", code: "RELEASE_UNREADABLE", values: {} },
      },
    });
    renderPanel(null);
    await userEvent.setup().click(screen.getByRole("button", { name: FLASH_BUTTON }));

    expect(screen.getByRole("alert")).toHaveTextContent("errors.reason.RELEASE_UNREADABLE");
    expect(check).toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
  });

  it("offers a release to a unit on a developer build of the same numbers, not as a reflash", () => {
    withUnitReporting("1.4.0-2-gabc123-dirty");
    renderPanel(null);

    expect(screen.getByRole("button", { name: /flash\.update:v1\.4\.0/ })).toBeEnabled();
    expect(screen.queryByText(/reflashHint/)).not.toBeInTheDocument();
  });

  it("says the unit lacks the credentials issued for it when a write with settings never started", () => {
    withState({ kind: "notStarted", withSettings: true });

    renderPanel("1.3.0");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.ambyte.recordRefused",
    );
  });
});

const THING_NAME = "ambyte_bench_1";
const WRITE_ID = "33333333-3333-4333-8333-333333333333";
const RETRY_WRITE_ID = "44444444-4444-4444-8444-444444444444";
const EXPERIMENT = { id: "55555555-5555-4555-8555-555555555555", name: "Canopy run" };
const PASSWORD = "sunflower-field-42";
/** Stands in for the private key the image carries. */
const IMAGE_TEXT = "NVS-----BEGIN PRIVATE KEY-----S3CR3T";

const AMBYTE_RELEASES = [
  createFirmwareRelease({
    version: "v2.3.0",
    assets: [
      {
        name: "ambyte-iot-v2.3.0.zip",
        sizeBytes: 1024,
        downloadUrl: "https://example.org/ambyte-iot-v2.3.0.zip",
      },
    ],
  }),
  createFirmwareRelease({ version: "schedule-v4", assets: [] }),
];

const IDENTITY_FAILURE: BenchFlashFailure = {
  step: "check_identity",
  code: "THING_NAME_MISMATCH",
  values: { expected: THING_NAME, reported: "ambyte_other" },
};

function serveSettingsImage() {
  server.mount(contract.experiments.listExperiments, { body: [EXPERIMENT] });
  server.mount(contract.experiments.getExperimentLocations, { body: [] });
  const issue = server.mount(contract.iot.issueIotSettingsImage, {
    body: {
      thingName: THING_NAME,
      endpoint: "example-ats.iot.eu-central-1.amazonaws.com",
      offset: 0x9000,
      image: btoa(IMAGE_TEXT),
      credentialsWriteId: WRITE_ID,
    },
  });
  const start = server.mount(contract.iot.startDeviceCredentialsWrite, {
    body: { id: RETRY_WRITE_ID },
  });
  const finish = server.mount(contract.iot.finishDeviceCredentialsWrite, { body: {} });
  serveCertificates("cert-1", "cert-1");

  return { issue, start, finish };
}

/** The certificate the device has when it is read before an image is issued, and after. */
function serveCertificates(...read: (string | null)[]) {
  let reads = 0;
  return server.mount(contract.iot.getIotDevice, {
    body: () => {
      const certificateId = read[Math.min(reads, read.length - 1)];
      reads += 1;
      return createIotDeviceDetail({ serialNumber: SERIAL, certificateId });
    },
  });
}

function ambytePanel(device = createIotDeviceDetail({ serialNumber: SERIAL })) {
  return (
    <FirmwareFlashPanel
      family="ambyte"
      device={device}
      releases={AMBYTE_RELEASES}
      reportedVersion={null}
    />
  );
}

/** The page's text without what session replay masks. */
function textReplayKeeps(container: HTMLElement) {
  const copy = document.createElement("div");
  copy.innerHTML = container.innerHTML;
  copy.querySelectorAll(".ph-no-capture").forEach((masked) => masked.remove());
  return copy.textContent;
}

function renderAmbyte(device?: IotDeviceDetail) {
  return render(ambytePanel(device));
}

/** Runs the held image's credentials row as a bench session would, ending as `result`. */
function sessionEnding(result: BenchFlashResult) {
  return async (_unit: unknown, _release: unknown, settings?: SettingsWrite) => {
    await settings?.record.start();
    await settings?.record.finish(result);
    return result;
  };
}

async function fillSettings() {
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
  );
  await user.click(await screen.findByRole("option", { name: EXPERIMENT.name }));
  await user.type(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid"), "JII-Field");
  await user.type(screen.getByLabelText("iot.devices.firmware.flash.ambyte.password"), PASSWORD);
  await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneFrom.noSite");
  await user.click(
    screen.getByRole("checkbox", { name: "iot.devices.firmware.flash.ambyte.timezoneConfirm" }),
  );

  return user;
}

describe("FirmwareFlashPanel for an Ambyte", () => {
  it("offers only the firmware releases, and asks for the experiment, one network and the time zone", () => {
    withUnitReporting("2.2.0");

    renderAmbyte();

    expect(
      screen.getByRole("combobox", { name: "iot.devices.firmware.flash.release" }),
    ).toHaveTextContent("v2.3.0");
    expect(screen.getAllByLabelText("iot.devices.firmware.flash.ambyte.ssid")).toHaveLength(1);
    expect(screen.getByText("iot.devices.firmware.flash.ambyte.networkHint")).toBeInTheDocument();
    expect(screen.getByLabelText("iot.devices.firmware.flash.ambyte.timezone")).toHaveValue(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it("offers a release and no settings for a device registered under a typed serial, saying why", async () => {
    const { issue } = serveSettingsImage();
    withUnitReporting("2.2.0");
    renderAmbyte(createIotDeviceDetail({ serialNumber: "AMB-07" }));
    const user = userEvent.setup();

    expect(screen.getByText("errors.reason.UNIT_NOT_COMPARABLE:AMB-07")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: FLASH_BUTTON }));
    await user.click(
      await screen.findByRole("button", { name: "iot.devices.firmware.flash.unchecked.action" }),
    );

    await waitFor(() =>
      expect(flash).toHaveBeenCalledWith(
        expect.objectContaining({ port: PORT, serial: SERIAL }),
        checked,
      ),
    );
    expect(issue.called).toBe(false);
  });

  it("offers only another port while another unit is on this one, and issues nothing", async () => {
    const { issue } = serveSettingsImage();
    withState({
      kind: "otherUnit",
      values: { deviceSerial: SERIAL, reportedSerial: "94:A9:90:1C:2B:3E" },
    });
    renderAmbyte();

    expect(screen.getByRole("alert")).toHaveTextContent(
      `errors.reason.UNIT_MISMATCH:${SERIAL}:94:A9:90:1C:2B:3E`,
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "iot.devices.firmware.flash.chooseOtherPort",
    ]);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("iot.devices.firmware.flash.ambyte.ssid"),
    ).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button"));

    expect(connect).toHaveBeenCalled();
    expect(issue.called).toBe(false);
  });

  it("names both families when the unit is another than the device, and offers only another port", () => {
    withState({ kind: "otherFamily", named: "minipar", registered: "ambyte" });

    renderAmbyte();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.otherFamily:MiniPAR:Ambyte",
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "iot.devices.firmware.flash.chooseOtherPort",
    ]);
  });

  it.each([
    ["portInUse", "iot.groups.bench.unit.failed.portInUse"],
    ["openFailed", "iot.groups.bench.unit.failed.openFailed"],
    ["portLost", "iot.devices.firmware.flash.portLost"],
  ] as const)("says why the port gave no unit: %s, and offers no release", (reason, text) => {
    withState({ kind: "portUnread", reason });

    renderAmbyte();

    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "iot.devices.firmware.flash.choosePort",
    ]);
  });

  it("writes to the port the unit came back on when it was read once more", async () => {
    withUnitReporting(null, { serial: undefined, storage: { kind: "blank" } });
    const back = { ...PORT };
    confirmUnit.mockImplementation((ready) => Promise.resolve({ ...ready, port: back }));
    serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "succeeded" }));
    renderAmbyte();
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    await waitFor(() => expect(flash).toHaveBeenCalledTimes(1));
    expect(flash.mock.calls[0]?.[0].port).toBe(back);
  });

  it("issues nothing until the time zone is confirmed", async () => {
    withUnitReporting("2.2.0");
    const { issue } = serveSettingsImage();
    renderAmbyte();
    const user = await fillSettings();

    await user.click(
      screen.getByRole("checkbox", { name: "iot.devices.firmware.flash.ambyte.timezoneConfirm" }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneUnconfirmed"),
    ).toBeInTheDocument();
    expect(issue.called).toBe(false);
    expect(flash).not.toHaveBeenCalled();
  });

  it("issues the image once, writes it with the release, and marks the issued row succeeded", async () => {
    withUnitReporting("2.2.0");
    const { issue, start, finish } = serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "succeeded" }));
    renderAmbyte();
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    await waitFor(() => expect(finish.called).toBe(true));
    expect(issue.body).toEqual({
      experimentId: EXPERIMENT.id,
      network: { ssid: "JII-Field", password: PASSWORD },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      firmwareVersion: "2.3.0",
    });
    const settings = flash.mock.calls[0]?.[2];
    expect(check.mock.calls[0]?.[1]).toMatchObject({ version: "v2.3.0" });
    expect(flash.mock.calls[0]?.[1]).toBe(checked);
    expect(settings?.held.thingName).toBe(THING_NAME);
    expect(settings?.held.image).toMatchObject({ name: "settings", offset: 0x9000 });
    expect(new TextDecoder().decode(settings?.held.image.data)).toBe(IMAGE_TEXT);
    expect(start.called).toBe(false);
    expect(finish.params).toMatchObject({ writeId: WRITE_ID });
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(
      screen.queryByText("iot.devices.firmware.flash.ambyte.heldTitle"),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["a release and its settings", "flashWithSettings:v2.3.0"],
    ["the settings alone", "writeSettingsOnly"],
  ])(
    "asks the unit once more before it issues for %s, and issues nothing for one that is gone",
    async (_name, action) => {
      withUnitReporting("2.2.0");
      confirmUnit.mockResolvedValue(undefined);
      const { issue } = serveSettingsImage();
      renderAmbyte();
      const user = await fillSettings();

      await user.click(
        screen.getByRole("button", { name: `iot.devices.firmware.flash.ambyte.${action}` }),
      );

      await waitFor(() => expect(confirmUnit).toHaveBeenCalledTimes(1));
      expect(confirmUnit.mock.calls[0]?.[0]).toMatchObject({ port: PORT, reported: "2.2.0" });
      expect(issue.called).toBe(false);
      expect(flash).not.toHaveBeenCalled();
      expect(writeSettings).not.toHaveBeenCalled();
    },
  );

  it("says it is checking the unit while it asks once more, with the form held", () => {
    withUnitReporting("2.2.0", { check: { kind: "confirming" } });
    serveSettingsImage();

    renderAmbyte();

    expect(screen.getByRole("status")).toHaveTextContent(
      "iot.devices.firmware.flash.stage.confirmingUnit",
    );
    expect(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid")).toBeDisabled();
  });

  it("writes the settings image alone over the release the unit runs", async () => {
    withUnitReporting("2.2.0");
    const { issue } = serveSettingsImage();
    writeSettings.mockResolvedValue({ outcome: "succeeded" });
    renderAmbyte();
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.ambyte.writeSettingsOnly" }),
    );

    await waitFor(() => expect(writeSettings).toHaveBeenCalled());
    expect(issue.body).toMatchObject({ firmwareVersion: "2.2.0" });
    expect(writeSettings.mock.calls[0]?.[1]).toEqual({ keeps: "2.2.0" });
    expect(check).not.toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
  });

  it("issues nothing for a refused release, so the device keeps its certificate and the form its values", async () => {
    withUnitReporting("2.2.0", { check: { kind: "refused", failure: NOT_SIGNED } });
    check.mockResolvedValue(undefined);
    const { issue } = serveSettingsImage();
    renderAmbyte(createIotDeviceDetail({ serialNumber: SERIAL, status: "active" }));
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("errors.reason.RELEASE_NOT_SIGNED:2.3.0");
    expect(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid")).toHaveValue(
      "JII-Field",
    );
    expect(issue.called).toBe(false);
    expect(flash).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<ReadyUnit>, string]>([
    ["did not answer", { storage: { kind: "unknown" } }, "unitUnanswered"],
    ["holds no firmware", { storage: { kind: "blank" } }, "unitErased"],
    ["answered without naming its firmware", {}, "unitUnnamed"],
  ])(
    "says when the unit %s, and has the release checked for that unit",
    async (_name, unit, text) => {
      withUnitReporting(null, unit);
      check.mockResolvedValue(undefined);
      const { issue } = serveSettingsImage();
      renderAmbyte();

      expect(screen.getByText(`iot.devices.firmware.flash.ambyte.${text}`)).toBeInTheDocument();
      const user = await fillSettings();
      await user.click(
        screen.getByRole("button", {
          name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
        }),
      );

      await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
      expect(check.mock.calls[0]?.[0]).toMatchObject(unit);
      expect(issue.called).toBe(false);
    },
  );

  describe("for a silent unit whose last write was cut off", () => {
    const UNANSWERED = "iot.devices.firmware.flash.ambyte.unitUnanswered";
    const UNFINISHED = "iot.devices.firmware.flash.ambyte.unitUnfinished:v2.3.0";
    const written: FlashWritten = { tag: "v2.3.0", version: "2.3.0" };

    beforeEach(() => {
      withUnitReporting(null, { storage: { kind: "unknown" } });
      mountFlashes([
        createFlashAction({
          written,
          outcome: "failed",
          failure: { step: "write", code: "FLASH_WRITE_FAILED", values: {} },
        }),
      ]);
    });

    it("names the release that can be flashed again, and hands it to the check", async () => {
      check.mockResolvedValue(undefined);
      serveSettingsImage();
      renderAmbyte();

      expect(await screen.findByText(UNFINISHED)).toBeInTheDocument();
      const user = await fillSettings();
      await user.click(
        screen.getByRole("button", {
          name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
        }),
      );

      await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
      expect(check.mock.calls[0]?.[2]).toEqual(written);
    });

    it("counts the unit as unanswered once the flashes could not be read again", async () => {
      const queryClient = createTestQueryClient();
      render(ambytePanel(), { queryClient });
      await screen.findByText(UNFINISHED);

      server.mount(contract.iot.listDeviceActions, { status: 500 });
      void queryClient.invalidateQueries();

      expect(await screen.findByText(UNANSWERED)).toBeInTheDocument();
    });

    it("counts the unit as unanswered while its own flashes load, whatever another device's say", async () => {
      const { rerender } = renderAmbyte();
      await screen.findByText(UNFINISHED);

      server.mount(contract.iot.listDeviceActions, { delay: "infinite" });
      rerender(ambytePanel(createIotDeviceDetail({ serialNumber: "94A9901C2BFF" })));

      expect(await screen.findByText(UNANSWERED)).toBeInTheDocument();
    });
  });

  it("offers an older release as a fallback the check decides, and never picks one itself", async () => {
    withUnitReporting("2.4.0");
    renderAmbyte();
    const release = screen.getByRole("combobox", { name: "iot.devices.firmware.flash.release" });
    expect(release).toHaveTextContent("iot.devices.firmware.flash.pickRelease");

    const user = userEvent.setup();
    await user.click(release);
    await user.click(await screen.findByRole("option", { name: "v2.3.0" }));

    expect(
      screen.getByText("iot.devices.firmware.flash.fallbackHint:v2.3.0:2.4.0"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    ).toBeEnabled();
  });

  it("offers no settings-only write when the unit names no firmware", () => {
    withUnitReporting(null);

    renderAmbyte();

    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.ambyte.writeSettingsOnly" }),
    ).toBeDisabled();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.writeSettingsNeedsVersion"),
    ).toBeInTheDocument();
  });

  it("holds the image after a failed write and retries it without issuing again, each write on its own row", async () => {
    withUnitReporting("2.2.0");
    const { issue, start, finish } = serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "failed", failure: IDENTITY_FAILURE }));
    const { rerender } = renderAmbyte();
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.heldNote"),
    ).toBeInTheDocument();
    expect(finish.params).toMatchObject({ writeId: WRITE_ID });
    expect(finish.body).toEqual({ outcome: "failed", failure: IDENTITY_FAILURE });

    flash.mockImplementation(sessionEnding({ outcome: "succeeded" }));
    withUnitReporting("2.2.0");
    rerender(
      <FirmwareFlashPanel
        family="ambyte"
        device={createIotDeviceDetail({ serialNumber: SERIAL })}
        releases={AMBYTE_RELEASES}
        reportedVersion={null}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.ambyte.retryRelease:v2.3.0" }),
    );

    await waitFor(() => expect(flash).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(finish.calls).toHaveLength(2));
    expect(issue.calls).toHaveLength(1);
    expect(flash.mock.calls[1]?.[2]?.held).toBe(flash.mock.calls[0]?.[2]?.held);
    expect(start.body).toEqual({ retriedWriteId: WRITE_ID });
    expect(finish.params).toMatchObject({ writeId: RETRY_WRITE_ID });
    expect(finish.body).toEqual({ outcome: "succeeded" });
  });

  it("warns that a device with a certificate gets a new one before anything is issued", async () => {
    withUnitReporting("2.2.0");
    const { issue } = serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "succeeded" }));
    renderAmbyte(createIotDeviceDetail({ serialNumber: SERIAL, status: "active" }));
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("iot.devices.credentials.rotateConfirm")).toBeInTheDocument();
    expect(issue.called).toBe(false);

    await user.click(
      within(dialog).getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    await waitFor(() => expect(issue.called).toBe(true));
  });

  it("issues nothing for a device without a certificate before writing, with no warning", async () => {
    withUnitReporting("2.2.0");
    const { issue } = serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "succeeded" }));
    renderAmbyte(createIotDeviceDetail({ serialNumber: SERIAL, status: "registered" }));
    const user = await fillSettings();

    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );

    await waitFor(() => expect(issue.called).toBe(true));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  describe("when no settings image comes back", () => {
    const refusal = {
      defined: false,
      code: "BAD_REQUEST",
      status: 400,
      message: "Cannot issue a settings image",
      data: { code: "DEVICE_RETIRED", details: {} },
    };

    async function failToIssue(answer: Parameters<typeof failIssue>[0]) {
      withUnitReporting("2.2.0");
      failIssue(answer);
      renderAmbyte();
      const user = await fillSettings();

      await user.click(
        screen.getByRole("button", {
          name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
        }),
      );

      const alert = await screen.findByRole("alert");
      expect(
        screen.queryByText("iot.devices.firmware.flash.ambyte.heldNote"),
      ).not.toBeInTheDocument();
      expect(flash).not.toHaveBeenCalled();
      return alert;
    }

    function failIssue({ body, reads }: { body: unknown; reads: (string | null)[] | "unread" }) {
      serveSettingsImage();
      server.mount(contract.iot.issueIotSettingsImage, { status: 400, body });
      if (reads === "unread") {
        server.mount(contract.iot.getIotDevice, { status: 500 });
      } else {
        serveCertificates(...reads);
      }
    }

    it("says none was issued while the device keeps its certificate, with the refusal's reason", async () => {
      const alert = await failToIssue({ body: refusal, reads: ["cert-1", "cert-1"] });

      expect(alert).toHaveTextContent("iot.devices.firmware.flash.ambyte.issueFailed");
      expect(alert).toHaveTextContent("errors.reason.DEVICE_RETIRED");
      expect(alert).not.toHaveTextContent("ambyte.certificate");
    });

    it("says the certificate was replaced when the device has another one after it", async () => {
      const alert = await failToIssue({ body: refusal, reads: ["cert-1", "cert-2"] });

      expect(alert).toHaveTextContent("errors.reason.SETTINGS_IMAGE_NOT_RECEIVED");
      expect(alert).toHaveTextContent("iot.devices.firmware.flash.ambyte.certificate.replaced");
      expect(alert).not.toHaveTextContent("ambyte.issueFailed");
    });

    it.each([
      ["the device cannot be read", { body: refusal, reads: "unread" as const }],
      ["the platform never answered the request", { body: {}, reads: ["cert-1", "cert-1"] }],
    ])("says the certificate may have been replaced when %s", async (_case, answer) => {
      const alert = await failToIssue(answer);

      expect(alert).toHaveTextContent("iot.devices.firmware.flash.ambyte.certificate.unknown");
      expect(alert).not.toHaveTextContent("ambyte.issueFailed");
    });
  });

  it("drops a held image whose certificate was replaced, and asks for the settings again", async () => {
    withUnitReporting("2.2.0");
    serveSettingsImage();
    flash.mockImplementation(sessionEnding({ outcome: "failed", failure: IDENTITY_FAILURE }));
    renderAmbyte();
    const user = await fillSettings();
    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );
    await screen.findByText("iot.devices.firmware.flash.ambyte.heldNote");
    const failure = { step: "record", code: "CREDENTIALS_REPLACED", values: {} } as const;
    flash.mockResolvedValue({ outcome: "failed", failure });

    await user.click(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.ambyte.retryRelease:v2.3.0" }),
    );

    expect(
      await screen.findByLabelText("iot.devices.firmware.flash.ambyte.ssid"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("iot.devices.firmware.flash.ambyte.heldNote"),
    ).not.toBeInTheDocument();
  });

  it("shows what the unit reported after a write: firmware, schedule, clock, and a network it was not asked about", () => {
    withState({
      kind: "done",
      version: "2.3.0",
      written: "release",
      unit: {
        firmware: "2.3.0",
        schedule: {
          source: "INSTALLED",
          sha256: "ab",
          workbookVersionId: null,
          scriptVersion: "4",
        },
        clock: { outcome: "refused", unitMessage: "E: RTC busy" },
        wifi: { outcome: "notChecked" },
      },
    });

    renderAmbyte();

    expect(screen.getByText("iot.devices.firmware.flash.ambyte.done:2.3.0")).toBeInTheDocument();
    expect(
      screen.getByText(
        "iot.devices.firmware.flash.ambyte.report.scheduleRelease:iot.devices.firmware.flash.ambyte.report.source.INSTALLED:4",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.clockRefused"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flashes.deviceMessage")).toBeInTheDocument();
    expect(screen.getByText("E: RTC busy")).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.wifiNotChecked"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.brokerNotChecked"),
    ).toBeInTheDocument();
  });

  it("names the network a unit joined, or did not join with what to check, and never claims the broker", () => {
    const report = (wifi: AmbyteWifiOutcome): BenchFlashState => ({
      kind: "done",
      version: "2.3.0",
      written: "release",
      unit: {
        firmware: "2.3.0",
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        clock: { outcome: "set", utc: "2026-12-22 20:00:00" },
        wifi,
      },
    });
    const network = "JII-Field";

    withState(report({ outcome: "joined", network }));
    const { container, unmount } = renderAmbyte();

    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.wifiJoined:JII-Field"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.brokerNotChecked"),
    ).toBeInTheDocument();
    expect(textReplayKeeps(container)).not.toContain("JII-Field");
    unmount();

    withState(report({ outcome: "notJoined", network, seconds: 60 }));
    const notJoined = renderAmbyte();

    expect(screen.getByText("iot.devices.firmware.flash.ambyte.done:2.3.0")).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.wifiNotJoined:JII-Field:60"),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.ambyte.report.wifiNotJoinedNext:JII-Field",
    );
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.brokerNotChecked"),
    ).toBeInTheDocument();
    expect(textReplayKeeps(notJoined.container)).not.toContain("JII-Field");
  });

  it("shows what the unit answered to status as the device's when it refused it", () => {
    withState({
      kind: "done",
      version: "2.3.0",
      written: "release",
      unit: {
        firmware: "2.3.0",
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        clock: { outcome: "set", utc: "2026-12-22 20:00:00" },
        wifi: { outcome: "notChecked", unitMessage: "Unrecognized command" },
      },
    });

    renderAmbyte();

    expect(screen.getByText("iot.devices.firmware.flashes.deviceMessage")).toBeInTheDocument();
    expect(screen.getByText("Unrecognized command")).toBeInTheDocument();
  });

  it("shows the wait for the unit's network, and no image to retry once the unit took it", async () => {
    withUnitReporting("2.2.0");
    serveSettingsImage();
    flash.mockImplementation(() => new Promise(() => undefined));
    const { rerender } = renderAmbyte();
    const user = await fillSettings();
    await user.click(
      screen.getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v2.3.0",
      }),
    );
    await screen.findByText("iot.devices.firmware.flash.ambyte.heldNote");

    withState({ kind: "running", stage: "joining" });
    rerender(
      <FirmwareFlashPanel
        family="ambyte"
        device={createIotDeviceDetail({ serialNumber: SERIAL })}
        releases={AMBYTE_RELEASES}
        reportedVersion={null}
      />,
    );

    expect(screen.getByText("iot.devices.firmware.flash.stage.joining")).toBeInTheDocument();
    expect(
      screen.queryByText("iot.devices.firmware.flash.ambyte.heldNote"),
    ).not.toBeInTheDocument();
  });

  it.each<[AmbyteClockOutcome, string]>([
    [{ outcome: "unknown" }, "clockUnknown"],
    [{ outcome: "unreachable" }, "clockUnreachable"],
    [{ outcome: "set", utc: "2026-12-22 20:00:00" }, "clockSet:2026-12-22 20:00:00"],
  ])("reports the clock as %o", (clock, sentence) => {
    withState({
      kind: "done",
      version: "2.2.0",
      written: "settings",
      unit: {
        firmware: null,
        schedule: { source: null, sha256: null, workbookVersionId: null, scriptVersion: null },
        clock,
        wifi: { outcome: "notChecked" },
      },
    });

    renderAmbyte();

    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.settingsDone:2.2.0"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`iot.devices.firmware.flash.ambyte.report.${sentence}`),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("iot.devices.firmware.flashes.deviceMessage"),
    ).not.toBeInTheDocument();
  });
});
