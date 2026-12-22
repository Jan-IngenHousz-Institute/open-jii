import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { BackHandler, Keyboard, Text, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Sheet } from "./sheet";

const sheetState = vi.hoisted(() => ({
  present: vi.fn(),
  dismiss: vi.fn(),
  onDismiss: undefined as (() => void) | undefined,
}));

interface ModalProps {
  children?: React.ReactNode;
  handleComponent: () => React.ReactNode;
  footerComponent?: (props: object) => React.ReactNode;
  onDismiss?: () => void;
}

vi.mock("@gorhom/bottom-sheet", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => <View>{children}</View>;
  const BottomSheetModal = React.forwardRef<unknown, ModalProps>((props, ref) => {
    React.useImperativeHandle(ref, () => ({
      present: sheetState.present,
      dismiss: sheetState.dismiss,
    }));
    sheetState.onDismiss = props.onDismiss;
    return (
      <View>
        {props.handleComponent()}
        {props.children}
        {props.footerComponent?.({})}
      </View>
    );
  });
  return {
    BottomSheetBackdrop: () => null,
    BottomSheetFooter: Passthrough,
    BottomSheetModal,
    BottomSheetScrollView: Passthrough,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe("Sheet", () => {
  let pressBack: (() => boolean) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    pressBack = undefined;
    vi.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
    vi.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
      pressBack = handler as () => boolean;
      return { remove: vi.fn() };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sheet = (props: Partial<React.ComponentProps<typeof Sheet>> = {}) => (
    <Sheet visible onClose={() => undefined} title="App settings" {...props}>
      <Text>content</Text>
    </Sheet>
  );

  it("follows the visible prop", () => {
    const { rerender } = render(sheet());
    expect(sheetState.present).toHaveBeenCalledTimes(1);

    rerender(sheet({ visible: false }));
    expect(sheetState.dismiss).toHaveBeenCalledTimes(1);
  });

  it("names its title and close button for a screen reader", () => {
    render(sheet());

    expect(screen.getByRole("header", { name: "App settings" })).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "close" }));
    expect(sheetState.dismiss).toHaveBeenCalledTimes(1);
  });

  it("closes on Android back while visible and lets back through otherwise", () => {
    const { rerender } = render(sheet());
    expect(pressBack?.()).toBe(true);
    expect(sheetState.dismiss).toHaveBeenCalledTimes(1);

    rerender(sheet({ visible: false }));
    expect(pressBack?.()).toBe(false);
  });

  it("puts the keyboard away and reports once it has closed", () => {
    const onClose = vi.fn();
    render(sheet({ onClose }));
    expect(onClose).not.toHaveBeenCalled();

    act(() => sheetState.onDismiss?.());

    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the description and footer when given", () => {
    render(sheet({ description: "Theme and language", footer: <Text>footer</Text> }));

    expect(screen.getByText("Theme and language")).toBeTruthy();
    expect(screen.getByText("footer")).toBeTruthy();
  });
});
