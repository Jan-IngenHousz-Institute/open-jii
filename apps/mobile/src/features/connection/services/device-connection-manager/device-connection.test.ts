import { beforeEach, describe, expect, it, vi } from "vitest";

import { calibratesOver, connectToDevice, connectedAddress } from "./device-connection";

const bluetooth = vi.hoisted(() => ({
  connectToDevice: vi.fn(),
  disconnectFromDevice: vi.fn(),
}));
vi.mock("react-native-bluetooth-classic", () => ({ default: bluetooth }));
vi.mock("./serial-port-connection", () => ({}));

describe("connectToDevice", () => {
  const sensor = { type: "bluetooth-classic", id: "A0:B1:C2:D3:E4:F5", name: "MultispeQ" } as const;

  beforeEach(() => {
    bluetooth.connectToDevice.mockReset().mockResolvedValue({});
    bluetooth.disconnectFromDevice.mockReset().mockResolvedValue(true);
  });

  it("opens Bluetooth without a delimiter, so a reply without a line break is not kept back", async () => {
    await connectToDevice(sensor);

    expect(bluetooth.connectToDevice.mock.calls).toEqual([[sensor.id, { delimiter: "" }]]);
  });

  it("opens it the same way on the second try", async () => {
    bluetooth.connectToDevice.mockRejectedValueOnce(new Error("socket closed"));

    await connectToDevice(sensor);

    expect(bluetooth.connectToDevice.mock.calls).toEqual([
      [sensor.id, { delimiter: "" }],
      [sensor.id, { delimiter: "" }],
    ]);
  });
});

describe("connectedAddress", () => {
  it("is the Bluetooth address the phone connected to", () => {
    expect(
      connectedAddress({ type: "bluetooth-classic", id: "A0:B1:C2:D3:E4:F5", name: "MultispeQ" }),
    ).toBe("A0:B1:C2:D3:E4:F5");
  });

  it("is unknown over USB, whose id names the port", () => {
    expect(connectedAddress({ type: "usb", id: "1002", name: "MultispeQ" })).toBeUndefined();
  });

  it("is a locally administered address for a mock device", () => {
    expect(connectedAddress({ type: "mock-device", id: "2", name: "MultispeQ Dummy 2" })).toBe(
      "02:00:00:00:00:02",
    );
  });
});

describe("calibratesOver", () => {
  it("calibrates a real unit over Bluetooth or USB", () => {
    expect(calibratesOver({ type: "bluetooth-classic", id: "A0:B1:C2:D3:E4:F5", name: "M" })).toBe(
      true,
    );
    expect(calibratesOver({ type: "usb", id: "1002", name: "MiniPAR" })).toBe(true);
  });

  it("never calibrates a mock device, whose readings are simulated", () => {
    expect(calibratesOver({ type: "mock-device", id: "2", name: "MultispeQ Dummy 2" })).toBe(false);
  });
});
