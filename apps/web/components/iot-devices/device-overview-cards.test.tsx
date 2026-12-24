import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createExperiment,
  createIotDeviceDetail,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen } from "@/test/test-utils";
import { useIsFetching } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { DeviceOverviewCards } from "./device-overview-cards";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

const boundExperiment = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Soil Health",
  status: "active" as const,
  addedAt: new Date().toISOString(),
};

function renderWithCalibration(device: ReturnType<typeof makeDevice>) {
  return render(
    <CalibrationFlagProvider isEnabled>
      <DeviceOverviewCards device={device} />
    </CalibrationFlagProvider>,
  );
}

function makeDevice(overrides: Parameters<typeof createIotDeviceDetail>[0] = {}) {
  return createIotDeviceDetail({ id: DEVICE_ID, status: "active", ...overrides });
}

/** The keys of the queries whose last request failed. */
function failedQueries(queryClient: QueryClient) {
  return queryClient
    .getQueryCache()
    .findAll({ predicate: (query) => query.state.status === "error" })
    .map((query) => JSON.stringify(query.queryKey))
    .join();
}

function FetchingProbe() {
  return <output>{`fetching:${useIsFetching()}`}</output>;
}

/** Asks every read again and waits until the cards have rendered the answers. */
async function refreshAll(queryClient: QueryClient) {
  act(() => {
    void queryClient.refetchQueries();
  });
  await screen.findByText(/^fetching:[1-9]/);
  await screen.findByText("fetching:0");
}

function firmwareRelease(overrides: Record<string, unknown> = {}) {
  return {
    version: "v1.3.0",
    name: null,
    publishedAt: "2026-08-01T10:00:00.000Z",
    prerelease: false,
    latest: true,
    notesHtml: null,
    releaseUrl: "https://github.com/org/repo/releases/tag/v1.3.0",
    assets: [],
    ...overrides,
  };
}

describe("DeviceOverviewCards", () => {
  beforeEach(() => {
    server.mount(contract.iot.getIotDeviceActivity, {
      body: { lastDataAt: null, pipelineUnavailable: false },
    });
    server.mount(contract.iot.getDeviceFirmwareHistory, { body: { versions: [] } });
    server.mount(contract.iot.listDeviceObservedExperiments, { body: { experiments: [] } });
    server.mount(contract.experiments.listExperiments, { body: [] });
    server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [] } });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
  });

  it("allows overview cards to shrink inside the phone grid", () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [boundExperiment] });

    const { container } = render(<DeviceOverviewCards device={makeDevice()} />);

    for (const card of container.querySelectorAll(".bg-card")) {
      expect(card).toHaveClass("min-w-0");
    }
  });

  it("gives each card one distinct destination, none of them repeated", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [boundExperiment] });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(
      await screen.findByRole("link", { name: "iot.devices.detail.cards.onboardLink" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/onboarding`);
    expect(
      screen.getByRole("link", { name: "iot.devices.detail.cards.monitoringLink" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/monitoring`);
    expect(
      screen.getByRole("link", { name: "iot.devices.detail.cards.firmwareLink" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/firmware`);
    // Credential state lives in the page header and its own tab, not here.
    expect(screen.queryByText("iot.devices.detail.cards.credentialsTitle")).not.toBeInTheDocument();
  });

  it("lists bound experiments as links under the count figure", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [boundExperiment] });

    render(<DeviceOverviewCards device={makeDevice()} />);

    const link = await screen.findByRole("link", { name: "Soil Health" });
    expect(link).toHaveAttribute("href", `/en-US/platform/experiments/${boundExperiment.id}`);
    expect(screen.getByText("iot.devices.detail.cards.onboarded")).toBeInTheDocument();
  });

  it("says so when the device streams nowhere yet", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(
      await screen.findByText("iot.devices.detail.cards.experimentsEmpty"),
    ).toBeInTheDocument();
  });

  it("surfaces a failed experiment read with a retry, never an empty list", async () => {
    server.mount(contract.iot.listDeviceExperiments, { status: 500 });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(
      await screen.findByText("iot.devices.detail.cards.experimentsError"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.onboarding.retry" })).toBeInTheDocument();
  });

  it("gives a phone one card carrying uploads and recency together", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getIotDeviceActivity, {
      body: { lastDataAt: "2026-08-24T09:00:00.000Z", pipelineUnavailable: false },
    });
    server.mount(contract.iot.listDeviceObservedExperiments, {
      body: {
        experiments: [{ experimentId: null, count: 3, lastAt: "2026-08-24T00:00:00.000Z" }],
      },
    });

    render(<DeviceOverviewCards device={makeDevice({ deviceType: "mobile" })} />);

    expect(
      await screen.findByText("iot.devices.detail.cards.activityFigureCaption"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.devices.detail.cards.observedShortCaption")).toBeInTheDocument();
    // One card, one destination: no separate Activity card doubling the link.
    expect(screen.queryByText("iot.devices.detail.cards.activityTitle")).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "iot.devices.detail.cards.monitoringLink" }),
    ).toHaveLength(1);
  });

  it("reads a phone's experiments from the warehouse: named when the viewer is a member, opaque otherwise", async () => {
    const MINE = "33333333-3333-4333-8333-333333333333";
    const THEIRS = "44444444-4444-4444-8444-444444444444";
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.listDeviceObservedExperiments, {
      body: {
        experiments: [
          { experimentId: MINE, count: 42, lastAt: "2026-08-24T00:00:00.000Z" },
          { experimentId: THEIRS, count: 7, lastAt: null },
          { experimentId: null, count: 3, lastAt: null },
        ],
      },
    });
    server.mount(contract.experiments.listExperiments, {
      body: [createExperiment({ id: MINE, name: "Greenhouse pilot" })],
    });

    render(<DeviceOverviewCards device={makeDevice({ deviceType: "mobile" })} />);

    expect(await screen.findByRole("link", { name: /Greenhouse pilot/ })).toHaveAttribute(
      "href",
      `/en-US/platform/experiments/${MINE}`,
    );
    expect(screen.getByText("iot.devices.monitoring.privateExperiment")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.detail.cards.observedUnattributed")).toBeInTheDocument();
    expect(screen.getAllByText("iot.devices.detail.cards.measurementCount")).toHaveLength(3);
  });

  it("says plainly when no data has arrived yet", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(await screen.findByText("iot.devices.detail.cards.activityNoData")).toBeInTheDocument();
  });

  it("surfaces a failed warehouse read on the phone card with a retry", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.listDeviceObservedExperiments, { status: 500 });

    render(<DeviceOverviewCards device={makeDevice({ deviceType: "mobile" })} />);

    expect(
      await screen.findByText("iot.devices.detail.cards.experimentsError"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.onboarding.retry" })).toBeInTheDocument();
  });

  it("says so when the phone has not delivered to any experiment yet", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    render(<DeviceOverviewCards device={makeDevice({ deviceType: "mobile" })} />);

    expect(await screen.findByText("iot.devices.detail.cards.observedEmpty")).toBeInTheDocument();
  });

  it("says the pipeline is unavailable rather than claiming silence", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getIotDeviceActivity, {
      body: { lastDataAt: null, pipelineUnavailable: true },
    });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(
      await screen.findByText("iot.devices.monitoring.lastDataUnavailable"),
    ).toBeInTheDocument();
  });

  it("says the last data arrival is unavailable when its request fails", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getIotDeviceActivity, { status: 500 });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(
      await screen.findByText("iot.devices.monitoring.lastDataUnavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.detail.cards.activityLoading")).not.toBeInTheDocument();
  });

  it("says the firmware version could not be read when its request fails", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getDeviceFirmwareHistory, { status: 500 });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(await screen.findByText("iot.devices.firmware.versionUnavailable")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.detail.cards.firmwareUnknown")).not.toBeInTheDocument();
  });

  it("keeps the firmware version it read when a later refresh fails", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getDeviceFirmwareHistory, {
      body: {
        versions: [
          { version: "1.3.0", firstSeen: "a", lastSeen: "2026-08-23T00:00:00.000Z", count: 9 },
        ],
      },
    });
    const queryClient = createTestQueryClient();
    render(
      <>
        <DeviceOverviewCards device={makeDevice()} />
        <FetchingProbe />
      </>,
      { queryClient },
    );
    expect(await screen.findByText("1.3.0")).toBeInTheDocument();

    server.mount(contract.iot.getDeviceFirmwareHistory, { status: 500, delay: 50 });
    await refreshAll(queryClient);

    expect(failedQueries(queryClient)).toContain("getDeviceFirmwareHistory");
    expect(screen.getByText("1.3.0")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.versionUnavailable")).not.toBeInTheDocument();
  });

  it("keeps saying no data has arrived when a later activity refresh fails", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    const queryClient = createTestQueryClient();
    render(
      <>
        <DeviceOverviewCards device={makeDevice()} />
        <FetchingProbe />
      </>,
      { queryClient },
    );
    expect(await screen.findByText("iot.devices.detail.cards.activityNoData")).toBeInTheDocument();

    server.mount(contract.iot.getIotDeviceActivity, { status: 500, delay: 50 });
    await refreshAll(queryClient);

    expect(failedQueries(queryClient)).toContain("getIotDeviceActivity");
    expect(screen.getByText("iot.devices.detail.cards.activityNoData")).toBeInTheDocument();
    expect(
      screen.queryByText("iot.devices.monitoring.lastDataUnavailable"),
    ).not.toBeInTheDocument();
  });

  it("admits an unknown firmware version instead of guessing one", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(await screen.findByText("iot.devices.detail.cards.firmwareUnknown")).toBeInTheDocument();
  });

  it("verdicts the reported version against the latest release, both ways", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getDeviceFirmwareHistory, {
      body: {
        versions: [
          { version: "1.3.0", firstSeen: "a", lastSeen: "2026-08-23T00:00:00.000Z", count: 9 },
        ],
      },
    });
    server.mount(contract.iot.listIotFirmwareReleases, {
      body: { releases: [firmwareRelease({ version: "v2.0.0", latest: true })] },
    });

    const { unmount } = render(<DeviceOverviewCards device={makeDevice()} />);
    expect(
      await screen.findByText("iot.devices.firmware.updateAvailableShort"),
    ).toBeInTheDocument();
    unmount();

    server.mount(contract.iot.listIotFirmwareReleases, {
      body: { releases: [firmwareRelease({ version: "v1.3.0", latest: true })] },
    });
    render(<DeviceOverviewCards device={makeDevice()} />);
    expect(await screen.findByText("iot.devices.firmware.upToDateShort")).toBeInTheDocument();
  });

  it("shows the reported firmware version for a managed family, linking its tab", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getDeviceFirmwareHistory, {
      body: {
        versions: [
          { version: "1.2.0", firstSeen: "a", lastSeen: "2026-08-20T00:00:00.000Z", count: 5 },
          { version: "1.3.0", firstSeen: "b", lastSeen: "2026-08-23T00:00:00.000Z", count: 9 },
        ],
      },
    });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(await screen.findByText("1.3.0")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "iot.devices.detail.cards.firmwareLink" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/firmware`);
  });

  it("says so when the device has never been calibrated, linking its tab", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    renderWithCalibration(makeDevice());

    expect(await screen.findByText("iot.devices.detail.cards.calibrationNone")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "iot.devices.detail.cards.calibrationLink" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/calibration`);
  });

  // The date alone would flatter a device whose coefficients never made it onto the hardware.
  it("dates the calibration in force and flags a block the device never confirmed", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        blocks: {
          par: createActiveCalibrationBlock({
            coefficients: { slope: 0.96 },
            calibrationId: "55555555-5555-4555-8555-555555555555",
            runId: "66666666-6666-4666-8666-666666666666",
            validFrom: "2026-09-01T10:05:00.000Z",
            writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
            writeResult: { verified: true },
          }),
          led: createActiveCalibrationBlock({
            coefficients: { act: 0.24 },
            calibrationId: "77777777-7777-4777-8777-777777777777",
            runId: "88888888-8888-4888-8888-888888888888",
            validFrom: "2026-09-02T10:05:00.000Z",
            writtenToDeviceAt: null,
            writeResult: { verified: false, error: "readback disagreed" },
          }),
        },
      }),
    });

    renderWithCalibration(makeDevice());

    expect(await screen.findByText("iot.calibration.active.unconfirmed")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.detail.cards.calibrationCaption")).toBeInTheDocument();
  });

  // React warns of this nesting once per page load, so the log would miss it after another test.
  it("keeps the firmware and calibration badges out of a paragraph, which cannot hold them", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.iot.getDeviceFirmwareHistory, {
      body: {
        versions: [
          { version: "1.3.0", firstSeen: "a", lastSeen: "2026-08-23T00:00:00.000Z", count: 9 },
        ],
      },
    });
    server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [firmwareRelease()] } });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        blocks: { par: createActiveCalibrationBlock({ writtenToDeviceAt: null }) },
      }),
    });

    renderWithCalibration(makeDevice());

    const firmwareBadge = await screen.findByText("iot.devices.firmware.upToDateShort");
    const calibrationBadge = await screen.findByText("iot.calibration.active.notWritten");
    expect(firmwareBadge.closest("p")).toBeNull();
    expect(calibrationBadge.closest("p")).toBeNull();
  });

  // The server refuses the read while calibration is flagged off, so it is not even asked.
  it("gives no calibration card, and asks nothing, while calibration is flagged off", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    const activeCalibration = server.mount(contract.iot.getActiveDeviceCalibration, { body: null });

    render(<DeviceOverviewCards device={makeDevice()} />);

    expect(await screen.findByText("iot.devices.detail.cards.firmwareTitle")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.detail.cards.calibrationTitle")).toBeNull();
    expect(activeCalibration.called).toBe(false);
  });

  it("gives a phone no calibration card", async () => {
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    render(<DeviceOverviewCards device={makeDevice({ deviceType: "mobile" })} />);

    expect(await screen.findByText("iot.devices.detail.cards.observedEmpty")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.detail.cards.calibrationTitle")).toBeNull();
  });
});
