import { CalibrationRunContent } from "@/components/calibrations/calibration-run-content";
import { useIotConnections } from "@/hooks/iot/useIotConnections/useIotConnections";
import {
  createCalibrationDefinitionDetail,
  createCalibrationRun,
  createIotDevice,
  createIotDeviceDetail,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams, usePathname } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { MiniParDriver } from "@repo/iot";

import CalibrationDefinitionLayout from "../layout";

vi.mock("@/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: vi.fn(),
}));

vi.mock("@/components/navigation/site-header/platform-header-context", () => ({
  PlatformHeaderDetail: () => null,
}));

const DEVICE = createIotDevice({ deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" });

// The operator reads every value, so the bench needs no traffic from the unit.
const DEFINITION = createCalibrationDefinitionDetail({
  family: "minipar",
  captureProcedure: {
    instruments: [{ role: "dut" }],
    steps: [
      {
        kind: "read",
        series: "par_ref",
        read: [{ operator: "Enter the reference meter reading", as: "par_ref", type: "number" }],
      },
    ],
  },
});

describe("the bench under the calibration's layout", () => {
  it("goes on measuring when the calibration cannot be read again", async () => {
    vi.mocked(useParams).mockReturnValue({ locale: "en-US", definitionId: DEFINITION.id });
    vi.mocked(usePathname).mockReturnValue(`/en-US/platform/calibrations/${DEFINITION.id}/run`);
    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          ordinal: 1,
          family: "minipar",
          identity: { family: "minipar", deviceId: DEVICE.serialNumber, raw: {} },
          driver: new MiniParDriver(),
        },
      ],
      isConnecting: false,
      error: null,
      connect: vi.fn(() => Promise.resolve()),
      disconnectDevice: vi.fn(() => Promise.resolve()),
      disconnectAll: vi.fn(() => Promise.resolve()),
    });
    server.mount(contract.iot.getCalibrationDefinition, { body: DEFINITION });
    server.mount(contract.iot.listIotDevices, { body: [DEVICE] });
    server.mount(contract.iot.getIotDevice, { body: createIotDeviceDetail(DEVICE) });
    server.mount(contract.iot.lookupIotDevice, { body: { device: DEVICE } });
    server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [] } });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE.id, definitionVersionId: null }),
    });
    const queryClient = createTestQueryClient();
    render(
      <CalibrationDefinitionLayout>
        <CalibrationRunContent />
      </CalibrationDefinitionLayout>,
      { queryClient },
    );
    await screen.findByText("iot.calibration.connect.connected");
    const next = screen.getByRole("button", { name: "iot.calibration.cta.next" });
    await waitFor(() => expect(next).toBeEnabled());
    await userEvent.click(next);
    await userEvent.type(await screen.findByRole("textbox"), "40");

    const failedRead = server.mount(contract.iot.getCalibrationDefinition, { status: 503 });
    await act(() => queryClient.invalidateQueries());
    expect(failedRead.called).toBe(true);

    await userEvent.type(screen.getByRole("textbox"), "2.12");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));

    expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
    expect(createSpy.body).toMatchObject({ payload: { par_ref: [{ par_ref: 402.12 }] } });
  });
});
