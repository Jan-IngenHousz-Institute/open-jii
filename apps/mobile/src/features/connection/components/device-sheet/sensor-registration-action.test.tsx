import { QueryClient, QueryClientProvider, skipToken } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { Text } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorKey } from "~/features/connection/domain/sensor-registration";
import { useSensorChoiceStore } from "~/features/connection/stores/use-sensor-choice-store";
import type { Device } from "~/shared/types/device";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type { IotDevice, LookupIotDeviceQuery } from "@repo/api/domains/iot/iot.schema";
import type { DeviceIdentity } from "@repo/iot";

import { SensorRegistrationAction } from "./sensor-registration-action";

const mocks = vi.hoisted(() => {
  const online: { current: boolean | undefined } = { current: true };
  const ambitConnected = { current: true };
  return {
    lookup: vi.fn<(input: LookupIotDeviceQuery) => Promise<unknown>>(),
    readSerialOverInfo: vi.fn<() => Promise<string | undefined>>(),
    online,
    ambitConnected,
  };
});

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      lookupIotDevice: {
        queryOptions: ({
          input,
          ...options
        }: { input: LookupIotDeviceQuery | typeof skipToken } & Record<string, unknown>) => ({
          ...options,
          queryKey: ["lookupIotDevice", input === skipToken ? "skip" : input],
          queryFn: input === skipToken ? skipToken : () => mocks.lookup(input),
        }),
      },
    },
  },
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => ({ data: mocks.online.current }),
}));
vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  connectedAddress: (device: Device) =>
    device.type === "bluetooth-classic" ? device.id : undefined,
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => {
  const ambit = { executor: { readSerialOverInfo: () => mocks.readSerialOverInfo() } };
  return {
    useScannerCommandExecutorStore: (select: (s: { executors: unknown }) => unknown) =>
      select({ executors: new Map(mocks.ambitConnected.current ? [["usb-ambit", ambit]] : []) }),
  };
});
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string; serial?: string }) =>
      values === undefined
        ? key
        : [key, values.name, values.serial].filter((part) => part !== undefined).join(" "),
  }),
}));
vi.mock("./choose-sensor-sheet", () => ({
  ChooseSensorSheet: ({
    isOpen,
    candidates,
    onChoose,
  }: {
    isOpen: boolean;
    candidates: IotDevice[];
    onChoose: (device: IotDevice) => void;
  }) =>
    isOpen
      ? candidates.map((candidate) => (
          <Text key={candidate.id} onPress={() => onChoose(candidate)}>
            {`candidate ${candidate.serialNumber}`}
          </Text>
        ))
      : null,
}));
vi.mock("./register-sensor-sheet", () => ({
  RegisterSensorSheet: ({ sensorKey }: { sensorKey: SensorKey | null }) =>
    sensorKey === null ? null : <Text>{`registering ${JSON.stringify(sensorKey)}`}</Text>,
}));

const REGISTERED: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "multispeq_a0b1c2d3e4f5",
  thingArn: null,
  serialNumber: "A0:B1:C2:D3:E4:F5",
  name: "Plot 4",
  deviceType: "multispeq",
  status: "registered",
  certificateId: null,
  certificateArn: null,
  createdBy: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
  visibility: "private",
  benchReferenceAt: null,
  benchReferenceBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const TYPED_MINIPAR: IotDevice = {
  ...REGISTERED,
  id: "44444444-4444-4444-8444-444444444444",
  deviceType: "minipar",
  serialNumber: "MP-0042",
  name: "Old MiniPAR",
};

const USB_MINIPAR: Device = { type: "usb", id: "usb-minipar", name: "303a:1001 #1002" };
const USB_AMBIT: Device = { type: "usb", id: "usb-ambit", name: "Ambit" };
const USB_MULTISPEQ: Device = { type: "usb", id: "usb-multispeq", name: "MultispeQ" };
const BLUETOOTH_MULTISPEQ: Device = {
  type: "bluetooth-classic",
  id: "A0:B1:C2:D3:E4:F5",
  name: "MultispeQ 02",
};

function identityOf(family: DeviceIdentity["family"], deviceId?: string): DeviceIdentity {
  return { family, ...(deviceId === undefined ? {} : { deviceId }), raw: {} };
}

function renderAction(
  device: Device,
  identity: DeviceIdentity | undefined,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const tree = () => (
    <QueryClientProvider client={client}>
      <SensorRegistrationAction
        device={device}
        identity={identity}
        title="Sensor"
        reportedName=""
      />
    </QueryClientProvider>
  );
  const view = render(tree());
  return {
    ...view,
    rerenderOffline: () => {
      mocks.online.current = false;
      view.rerender(tree());
    },
    rerenderAmbit: (isConnected: boolean) => {
      mocks.ambitConnected.current = isConnected;
      view.rerender(tree());
    },
  };
}

beforeEach(() => {
  mocks.lookup.mockReset();
  mocks.readSerialOverInfo.mockReset();
  mocks.online.current = true;
  mocks.ambitConnected.current = true;
  useSensorChoiceStore.setState({ chosen: {} });
});

describe("SensorRegistrationAction", () => {
  it("offers Register for a MiniPAR whose MAC nobody the operator can see holds", async () => {
    mocks.lookup.mockResolvedValue({ device: null });

    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    expect(await screen.findByText("registerSensor.notRegistered")).toBeTruthy();
    expect(screen.getByText("registerSensor.register")).toBeTruthy();
    expect(mocks.lookup).toHaveBeenCalledWith({
      deviceType: "minipar",
      serialNumber: "A4:CF:12:6B:3E:01",
    });
  });

  it("says a sensor could not be looked up, and asks again", async () => {
    mocks.lookup.mockRejectedValueOnce(new Error("502"));
    mocks.lookup.mockResolvedValueOnce({ device: null });
    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    expect(await screen.findByText("connection:registerSensor.lookupFailed")).toBeTruthy();
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
    fireEvent.press(screen.getByText("common:retry"));

    expect(await screen.findByText("registerSensor.notRegistered")).toBeTruthy();
    expect(screen.queryByText("connection:registerSensor.lookupFailed")).toBeNull();
  });

  it("asks whether a MiniPAR is one registered under a typed serial, and still offers Register", async () => {
    mocks.lookup.mockResolvedValue({ device: null, uncomparable: [TYPED_MINIPAR] });

    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    expect(await screen.findByText("registerSensor.mayBeRegistered")).toBeTruthy();
    expect(screen.getByText("registerSensor.choose")).toBeTruthy();
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();

    fireEvent.press(screen.getByText("registerSensor.register"));

    expect(screen.getByText(/registering .*"serial":"A4:CF:12:6B:3E:01"/)).toBeTruthy();
  });

  it("takes the operator's word for which device a MiniPAR is, until they undo it", async () => {
    mocks.lookup.mockResolvedValue({ device: null, uncomparable: [TYPED_MINIPAR] });
    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    fireEvent.press(await screen.findByText("registerSensor.choose"));
    fireEvent.press(screen.getByText("candidate MP-0042"));

    expect(screen.getByText("registerSensor.chosen Old MiniPAR MP-0042")).toBeTruthy();
    expect(screen.queryByText("candidate MP-0042")).toBeNull();
    expect(screen.queryByText("registerSensor.register")).toBeNull();

    fireEvent.press(screen.getByText("registerSensor.undoChoice"));

    expect(screen.getByText("registerSensor.mayBeRegistered")).toBeTruthy();
    expect(screen.getByText("registerSensor.register")).toBeTruthy();
  });

  it("asks again for another MiniPAR on the port the chosen one had", async () => {
    mocks.lookup.mockResolvedValue({ device: null, uncomparable: [TYPED_MINIPAR] });
    useSensorChoiceStore.getState().choose("A4:CF:12:6B:3E:01", TYPED_MINIPAR.id);

    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:00:00:07"));

    expect(await screen.findByText("registerSensor.mayBeRegistered")).toBeTruthy();
  });

  it("asks an Ambit that named no serial over INFO, then looks that serial up", async () => {
    mocks.readSerialOverInfo.mockResolvedValue("34:85:18:AB:CD:EF");
    mocks.lookup.mockResolvedValue({ device: null });

    renderAction(USB_AMBIT, identityOf("ambit"));

    expect(await screen.findByText("registerSensor.notRegistered")).toBeTruthy();
    expect(mocks.readSerialOverInfo).toHaveBeenCalledTimes(1);
    expect(mocks.lookup).toHaveBeenCalledWith({
      deviceType: "ambit",
      serialNumber: "34:85:18:AB:CD:EF",
    });
  });

  it("asks the Ambit that comes back on the same port for a serial of its own", async () => {
    mocks.readSerialOverInfo.mockResolvedValueOnce("34:85:18:AB:CD:EF");
    mocks.lookup.mockResolvedValue({ device: null });
    const { rerenderAmbit } = renderAction(USB_AMBIT, identityOf("ambit"));
    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());

    rerenderAmbit(false);
    // Lets the query cache drop the first Ambit's answer before the port is taken again.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    mocks.readSerialOverInfo.mockResolvedValueOnce("34:85:18:00:00:01");
    rerenderAmbit(true);

    await waitFor(() =>
      expect(mocks.lookup).toHaveBeenLastCalledWith({
        deviceType: "ambit",
        serialNumber: "34:85:18:00:00:01",
      }),
    );
  });

  it("says nothing about an Ambit that did not answer INFO", async () => {
    mocks.readSerialOverInfo.mockResolvedValue(undefined);

    renderAction(USB_AMBIT, identityOf("ambit"));

    await waitFor(() => expect(mocks.readSerialOverInfo).toHaveBeenCalled());
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });

  it("looks a MultispeQ over Bluetooth up by the address the phone connected to, not its four bytes", async () => {
    mocks.lookup.mockResolvedValue({ device: null });

    renderAction(BLUETOOTH_MULTISPEQ, identityOf("multispeq", "c2:d3:e4:f5"));

    fireEvent.press(await screen.findByText("registerSensor.register"));

    expect(mocks.lookup).toHaveBeenCalledWith({
      deviceType: "multispeq",
      serialNumber: "A0:B1:C2:D3:E4:F5",
    });
    expect(screen.getByText(/registering .*"serial":"A0:B1:C2:D3:E4:F5"/)).toBeTruthy();
  });

  it("offers Register for a MultispeQ over USB whose four bytes fit no device", async () => {
    mocks.lookup.mockResolvedValue({ device: null, fits: [] });

    renderAction(USB_MULTISPEQ, identityOf("multispeq", "a0:b1:c2:d3"));

    fireEvent.press(await screen.findByText("registerSensor.register"));

    expect(mocks.lookup).toHaveBeenCalledWith({
      deviceType: "multispeq",
      serialNumber: "a0:b1:c2:d3",
    });
    expect(screen.getByText(/registering .*"addressPart":"a0:b1:c2:d3"/)).toBeTruthy();
  });

  it("offers nothing for a MultispeQ over USB whose four bytes fit a device the operator can see", async () => {
    mocks.lookup.mockResolvedValue({ device: null, fits: [REGISTERED] });

    renderAction(USB_MULTISPEQ, identityOf("multispeq", "a0:b1:c2:d3"));

    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });

  it("offers nothing for a sensor registered to one of the operator's organizations", async () => {
    mocks.lookup.mockResolvedValue({ device: REGISTERED });

    renderAction(BLUETOOTH_MULTISPEQ, identityOf("multispeq"));

    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });

  it("says nothing before the lookup answers", async () => {
    mocks.lookup.mockReturnValue(new Promise(() => undefined));

    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
  });

  it("says nothing offline and asks nothing", () => {
    mocks.online.current = false;

    renderAction(USB_MINIPAR, identityOf("minipar", "A4:CF:12:6B:3E:01"));

    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
  });

  it("stops saying Not registered once the phone goes offline", async () => {
    mocks.lookup.mockResolvedValue({ device: null });
    const { rerenderOffline } = renderAction(
      USB_MINIPAR,
      identityOf("minipar", "A4:CF:12:6B:3E:01"),
    );
    expect(await screen.findByText("registerSensor.notRegistered")).toBeTruthy();

    rerenderOffline();

    expect(screen.queryByText("registerSensor.notRegistered")).toBeNull();
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });

  it("asks again when the sheet reopens, under the app's query defaults", async () => {
    const client = new QueryClient({ defaultOptions: queryDefaultOptions });
    const minipar = identityOf("minipar", "A4:CF:12:6B:3E:01");
    mocks.lookup.mockResolvedValue({ device: null });
    const firstOpening = renderAction(USB_MINIPAR, minipar, client);
    expect(await screen.findByText("registerSensor.notRegistered")).toBeTruthy();

    firstOpening.unmount();
    mocks.lookup.mockResolvedValue({ device: REGISTERED });
    renderAction(USB_MINIPAR, minipar, client);

    await waitFor(() => expect(mocks.lookup).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("registerSensor.notRegistered")).toBeNull());
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });

  it("says nothing about a family the phone does not register", () => {
    renderAction(USB_MINIPAR, identityOf("generic", "A4:CF:12:6B:3E:01"));

    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(screen.queryByText("registerSensor.register")).toBeNull();
  });
});
