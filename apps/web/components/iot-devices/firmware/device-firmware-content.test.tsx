import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { orpc } from "@/lib/orpc";
import { releasesNotFound } from "@/test/bench-release";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createCapabilities,
  createFirmwareRelease,
  createFlashAction,
  createIotDeviceDetail,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import DeviceFirmwareContent from "./device-firmware-content";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function release(overrides: Record<string, unknown> = {}) {
  return {
    version: "v1.3.0",
    name: "Spring release",
    publishedAt: "2026-08-01T10:00:00.000Z",
    prerelease: false,
    latest: true,
    notesHtml: "<ul><li>fixes a thing</li></ul>",
    releaseUrl: "https://github.com/org/repo/releases/tag/v1.3.0",
    assets: [
      {
        name: "firmware.bin",
        sizeBytes: 2048,
        downloadUrl: "https://github.com/org/repo/releases/download/v1.3.0/firmware.bin",
      },
    ],
    ...overrides,
  };
}

function mountAll(
  options: {
    deviceType?: "ambyte" | "ambit" | "mobile" | "multispeq";
    canManage?: boolean;
    reportedVersion?: string | null;
    releases?: ReturnType<typeof release>[] | ReturnType<typeof createFirmwareRelease>[];
    flashes?: ReturnType<typeof createFlashAction>[];
  } = {},
) {
  server.mount(contract.iot.getIotDevice, {
    body: createIotDeviceDetail({
      id: DEVICE_ID,
      deviceType: options.deviceType ?? "ambyte",
      capabilities: createCapabilities({ canManage: options.canManage ?? true }),
    }),
  });
  const history = server.mount(contract.iot.getDeviceFirmwareHistory, {
    body: {
      versions:
        options.reportedVersion === undefined || options.reportedVersion === null
          ? []
          : [
              {
                version: options.reportedVersion,
                firstSeen: "2026-08-01T00:00:00.000Z",
                lastSeen: "2026-08-14T00:00:00.000Z",
                count: 5,
              },
            ],
    },
  });
  const releases = server.mount(contract.iot.listIotFirmwareReleases, {
    body: { releases: options.releases ?? [release()] },
  });
  const flashItems = options.flashes ?? [];
  const flashes = server.mount(contract.iot.listDeviceActions, {
    body: {
      items: flashItems,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      totalCount: flashItems.length,
    },
  });

  return { releases, history, flashes };
}

beforeEach(() => {
  vi.mocked(useParams).mockReturnValue({ deviceId: DEVICE_ID });
});

describe("DeviceFirmwareContent", () => {
  it("says the device is current when it reports the newest release", async () => {
    mountAll({ reportedVersion: "v1.3.0" });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.upToDateShort")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.latest")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.installed")).toBeInTheDocument();
  });

  it("flags an available update when the device is behind", async () => {
    mountAll({ reportedVersion: "v1.2.0" });

    render(<DeviceFirmwareContent />);

    expect(
      await screen.findByText("iot.devices.firmware.updateAvailableShort"),
    ).toBeInTheDocument();
  });

  it("admits it does not know the version when the device has not reported", async () => {
    mountAll({ reportedVersion: null });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.unknownVersion")).toBeInTheDocument();
  });

  it("renders release notes, assets and the delivery guide", async () => {
    mountAll({ reportedVersion: "v1.3.0" });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("fixes a thing")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /firmware.bin/ })).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.guide.title")).toBeInTheDocument();
  });

  it("shows an empty state when the family has no published releases", async () => {
    mountAll({ reportedVersion: "v1.3.0", releases: [] });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.noReleases")).toBeInTheDocument();
  });

  it("reports a failure to read releases without blanking the tab", async () => {
    mountAll({ reportedVersion: "v1.3.0" });
    server.mount(contract.iot.listIotFirmwareReleases, { status: 500 });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.loadError")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.currentTitle")).toBeInTheDocument();
  });

  it("keeps the flash panel and the releases when a later read of them fails", async () => {
    mountAll({ deviceType: "ambit", releases: [createFirmwareRelease({ version: "v1.4.0" })] });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
    render(<DeviceFirmwareContent />, { queryClient });
    expect(await screen.findByText("iot.devices.firmware.flash.title")).toBeInTheDocument();
    const laterReads = server.mount(contract.iot.listIotFirmwareReleases, { status: 500 });

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: orpc.iot.listIotFirmwareReleases.key() });
      // The page hears of it on a later tick.
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(laterReads.called).toBe(true);
    expect(screen.getByText("iot.devices.firmware.flash.title")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.loadError")).not.toBeInTheDocument();
  });

  it("says the family has no firmware line when the backend has no repository for it", async () => {
    mountAll({ reportedVersion: "v1.3.0" });
    server.mount(contract.iot.listIotFirmwareReleases, releasesNotFound("NOT_FOUND"));

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.noFirmwareLine")).toBeInTheDocument();
    // A configuration gap is not a failure, so the generic error stays away.
    expect(screen.queryByText("iot.devices.firmware.loadError")).not.toBeInTheDocument();
  });

  it("shows a read of GitHub that failed as a failure, and reads again on Retry", async () => {
    mountAll({ deviceType: "ambit" });
    server.mount(contract.iot.listIotFirmwareReleases, releasesNotFound("GITHUB_RELEASES_FAILED"));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
    render(<DeviceFirmwareContent />, { queryClient });

    expect(await screen.findByText("iot.devices.firmware.loadError")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.noFirmwareLine")).not.toBeInTheDocument();

    mountAll({ deviceType: "ambit", releases: [createFirmwareRelease({ version: "v1.4.0" })] });
    await userEvent.click(screen.getByRole("button", { name: "iot.onboarding.retry" }));

    expect(await screen.findByText("iot.devices.firmware.flash.title")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.loadError")).not.toBeInTheDocument();
  });

  it("does not claim the device never reported while the scan is still running", async () => {
    mountAll({ reportedVersion: "v1.3.0" });
    server.mount(contract.iot.getDeviceFirmwareHistory, { delay: "infinite" });

    render(<DeviceFirmwareContent />);

    // The releases panel arrives first, so the tab is rendered and the version
    // line is the only thing still pending.
    expect(await screen.findByText("iot.devices.firmware.currentTitle")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.unknownVersion")).not.toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.versionUnavailable")).not.toBeInTheDocument();
  });

  it("admits the reported version could not be read when the scan fails", async () => {
    mountAll({ reportedVersion: "v1.3.0" });
    server.mount(contract.iot.getDeviceFirmwareHistory, { status: 500 });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.versionUnavailable")).toBeInTheDocument();
    // Claiming the device never reported would be a different, false statement.
    expect(screen.queryByText("iot.devices.firmware.unknownVersion")).not.toBeInTheDocument();
  });

  it("lists the device's flashes in their own card, apart from the reported version", async () => {
    const { flashes } = mountAll({
      reportedVersion: "v1.3.0",
      flashes: [
        createFlashAction({
          deviceId: DEVICE_ID,
          written: { tag: "v1.4.0", version: "1.4.0" },
          outcome: "started",
          finishedAt: null,
        }),
      ],
    });

    render(<DeviceFirmwareContent />);

    expect(
      await screen.findByText("iot.devices.firmware.flashes.outcome.started"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flashes.title")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.currentTitle")).toBeInTheDocument();
    expect(flashes.calls[0].query.kind).toBe("flash");
  });

  // The reports still name the release from before the flash, until the unit is back in the field.
  it("marks a calibration the last flash left behind, under the version on the device", async () => {
    mountAll({
      reportedVersion: "v1.3.0",
      flashes: [createFlashAction({ written: { tag: "v1.4.0", version: "1.4.0" } })],
    });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        blocks: {
          par: createActiveCalibrationBlock({
            firmwareRange: createProvenFirmwareRange({ maxFirmwareVersion: "1.3.0" }),
          }),
        },
      }),
    });

    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceFirmwareContent />
      </CalibrationFlagProvider>,
    );

    expect(await screen.findByText("iot.calibration.recalibration.needed")).toBeInTheDocument();
    expect(
      screen.getByText("iot.calibration.recalibration.reason:1.4.0:errors.firmwareRange.upTo"),
    ).toBeInTheDocument();
  });

  it("says when no flash is on record", async () => {
    mountAll({ reportedVersion: "v1.3.0" });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.flashes.empty")).toBeInTheDocument();
  });

  it("sends a family with no JII firmware line back to the device", async () => {
    const { releases, history, flashes } = mountAll({ deviceType: "mobile" });

    const { container, router } = render(<DeviceFirmwareContent />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/en-US/platform/devices/${DEVICE_ID}`);
    });
    expect(container).toBeEmptyDOMElement();
    // Neither the release read nor the warehouse scan is worth paying for a
    // family this device cannot run.
    expect(releases.called).toBe(false);
    expect(history.called).toBe(false);
    expect(flashes.called).toBe(false);
  });

  it("shows no Flashes card for a MultispeQ, which has no Firmware tab", async () => {
    const { flashes } = mountAll({ deviceType: "multispeq" });

    const { container, router } = render(<DeviceFirmwareContent />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/en-US/platform/devices/${DEVICE_ID}`);
    });
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText("iot.devices.firmware.flashes.title")).not.toBeInTheDocument();
    expect(flashes.called).toBe(false);
  });

  it("offers Flash at the bench on an Ambit to someone who may flash it", async () => {
    mountAll({ deviceType: "ambit", releases: [createFirmwareRelease()] });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.flash.title")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.guide.bench")).toBeInTheDocument();
  });

  it("offers no flash to a viewer who may not flash the device", async () => {
    mountAll({ deviceType: "ambit", canManage: false, releases: [createFirmwareRelease()] });

    render(<DeviceFirmwareContent />);

    expect((await screen.findAllByText("v1.4.0")).length).toBeGreaterThan(0);
    expect(screen.queryByText("iot.devices.firmware.flash.title")).not.toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.guide.bench")).not.toBeInTheDocument();
  });

  it("offers Flash at the bench on an Ambyte, with its settings image", async () => {
    mountAll({
      deviceType: "ambyte",
      releases: [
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
      ],
    });

    render(<DeviceFirmwareContent />);

    expect(await screen.findByText("iot.devices.firmware.flash.title")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flash.ambyteDescription")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.guide.bench")).toBeInTheDocument();
  });
});
