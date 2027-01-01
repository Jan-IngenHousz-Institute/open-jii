import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { View } from "react-native";
import { describe, expect, it, vi } from "vitest";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { ChooseSensorSheet } from "./choose-sensor-sheet";

vi.mock("@gorhom/bottom-sheet", () => ({
  BottomSheetModal: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
  BottomSheetScrollView: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ mutedForeground: "#999", card: "#fff" }),
}));
vi.mock("~/shared/ui/hooks/use-bottom-sheet-controller", () => ({
  useBottomSheetController: () => ({ sheetRef: { current: null }, renderBackdrop: () => null }),
}));

const NAMED: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "minipar_mp-0042",
  thingArn: null,
  serialNumber: "MP-0042",
  name: "Old MiniPAR",
  deviceType: "minipar",
  status: "registered",
  certificateId: null,
  certificateArn: null,
  benchReferenceAt: null,
  benchReferenceBy: null,
  createdBy: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
  visibility: "private",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const UNNAMED: IotDevice = {
  ...NAMED,
  id: "44444444-4444-4444-8444-444444444444",
  serialNumber: "MP-0043",
  name: null,
};

function renderSheet() {
  const onChoose = vi.fn();
  render(
    <ChooseSensorSheet
      isOpen
      title="MiniPAR"
      reportedSerial="A4:CF:12:6B:3E:01"
      candidates={[NAMED, UNNAMED]}
      onChoose={onChoose}
      onClose={vi.fn()}
    />,
  );
  return onChoose;
}

describe("ChooseSensorSheet", () => {
  it("lists each device by its name and the serial it was registered under, beside the serial the sensor reports", () => {
    renderSheet();

    expect(screen.getByText(/chooseHint .*A4:CF:12:6B:3E:01/)).toBeTruthy();
    expect(screen.getByText("Old MiniPAR")).toBeTruthy();
    expect(screen.getByText(/candidateSerial .*MP-0042/)).toBeTruthy();
    expect(screen.getByText("MP-0043")).toBeTruthy();
  });

  it("answers with the device that was pressed", () => {
    const onChoose = renderSheet();

    fireEvent.press(screen.getByText("MP-0043"));

    expect(onChoose).toHaveBeenCalledWith(UNNAMED);
  });
});
