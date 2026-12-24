import { describe, expect, it, vi } from "vitest";

import { connectWithBluetoothDevice } from "./connect-with-bluetooth-device";

const bluetooth = vi.hoisted(() => ({ getBondedDevices: vi.fn(), pairDevice: vi.fn() }));
vi.mock("react-native-bluetooth-classic", () => ({ default: bluetooth }));

describe("connectWithBluetoothDevice", () => {
  it("opens a paired sensor without a delimiter", async () => {
    const sensor = {
      address: "A0:B1:C2:D3:E4:F5",
      name: "MultispeQ",
      isConnected: vi.fn().mockResolvedValue(false),
      connect: vi.fn().mockResolvedValue(true),
    };
    bluetooth.getBondedDevices.mockResolvedValue([sensor]);

    await expect(connectWithBluetoothDevice(sensor.address)).resolves.toBe(sensor);

    expect(sensor.connect).toHaveBeenCalledWith({ delimiter: "" });
  });
});
