import { render, screen } from "@testing-library/react-native";
import React from "react";
import { TextInput } from "react-native";
import type { Mock } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { JoinRequestSheet } from "./join-request-sheet";

interface SheetTestState {
  online: boolean | undefined;
  isPending: boolean;
  requestJoin: Mock<(input: unknown, callbacks?: { onSuccess?: () => void }) => void>;
}

const state = vi.hoisted<SheetTestState>(() => ({
  online: true,
  isPending: false,
  requestJoin: vi.fn<(input: unknown, callbacks?: { onSuccess?: () => void }) => void>(),
}));

vi.mock("~/shared/ui/hooks/use-is-online", () => ({ useIsOnline: () => ({ data: state.online }) }));
vi.mock("~/features/organizations/hooks/use-request-join-organization", () => ({
  useRequestJoinOrganization: () => ({
    requestJoin: state.requestJoin,
    isPending: state.isPending,
  }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ mutedForeground: "#777777", card: "#FFFFFF" }),
}));
vi.mock("@gorhom/bottom-sheet", async () => {
  const { TextInput: RNTextInput } = await import("react-native");
  return { BottomSheetTextInput: RNTextInput };
});
vi.mock("~/shared/ui/sheet", () => ({
  Sheet: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        "common:cancel": "Cancel",
        "organizations:join.send": "Send request",
        "organizations:join.sending": "Sending…",
        "organizations:join.sheetTitle": "Request to join",
        "organizations:join.sheetHint": "Optional message",
        "organizations:join.messagePlaceholder": "Tell them who you are",
        "organizations:join.messageCounter": "0 / 250",
        "organizations:join.offlineHint": "You're offline. Reconnect to send this.",
      })[key] ?? key,
  }),
}));

const isDisabled = (name: string) =>
  screen.getByRole("button", { name }).props.accessibilityState.disabled as boolean;

function renderSheet() {
  return render(
    <JoinRequestSheet
      visible
      onClose={() => undefined}
      organizationId="org-1"
      organizationName="Photosynthesis Lab"
    />,
  );
}

beforeEach(() => {
  state.online = true;
  state.isPending = false;
  state.requestJoin.mockReset();
});

describe("JoinRequestSheet", () => {
  it("offers Send while online, with no offline hint", () => {
    const { queryByText } = renderSheet();

    expect(isDisabled("Send request")).toBe(false);
    expect(queryByText("You're offline. Reconnect to send this.")).toBeNull();
  });

  it("disables Send and explains why when connectivity drops with the sheet open", () => {
    state.online = false;

    const { getByText } = renderSheet();

    expect(isDisabled("Send request")).toBe(true);
    expect(getByText("You're offline. Reconnect to send this.")).toBeTruthy();
  });

  it("keeps Cancel usable while offline, so the sheet is never a dead end", () => {
    state.online = false;

    renderSheet();

    expect(isDisabled("Cancel")).toBe(false);
  });

  it("stays enabled on the first render, before connectivity is known", () => {
    state.online = undefined;

    const { queryByText } = renderSheet();

    expect(isDisabled("Send request")).toBe(false);
    expect(queryByText("You're offline. Reconnect to send this.")).toBeNull();
  });

  it("gives the message box an accessible name", () => {
    const { UNSAFE_getAllByType } = renderSheet();
    const input = UNSAFE_getAllByType(TextInput)[0];

    expect(input?.props.accessibilityLabel).toBe("Optional message");
    expect(input?.props.placeholder).toBe("Tell them who you are");
  });

  it("disables both buttons while a request is in flight", () => {
    state.isPending = true;

    renderSheet();

    expect(isDisabled("Sending…")).toBe(true);
    expect(isDisabled("Cancel")).toBe(true);
  });
});
