import { render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { DeviceChip } from "./device-chip";

vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const connected = { state: "connected", deviceName: "MultispeQ 12", onPress: vi.fn() } as const;

describe("DeviceChip", () => {
  it("shows the name and the battery", () => {
    render(<DeviceChip {...connected} batteryLevel={80} />);

    expect(screen.getByText("MultispeQ 12")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
  });

  it("keeps the name for a screen reader when compact", () => {
    render(<DeviceChip {...connected} batteryLevel={80} compact />);

    expect(screen.queryByText("MultispeQ 12")).toBeNull();
    expect(screen.getByLabelText("MultispeQ 12, 80%")).toBeTruthy();
  });

  it("keeps the action for a screen reader when compact", () => {
    render(<DeviceChip state="last-known" onPress={vi.fn()} compact />);

    expect(screen.queryByText("chip.reconnect")).toBeNull();
    expect(screen.getByLabelText("chip.reconnect")).toBeTruthy();
  });
});
