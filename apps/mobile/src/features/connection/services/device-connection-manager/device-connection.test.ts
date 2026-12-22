import { describe, expect, it, vi } from "vitest";

import { connectedAddress } from "./device-connection";

vi.mock("react-native-bluetooth-classic", () => ({ default: {} }));
vi.mock("./serial-port-connection", () => ({}));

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
