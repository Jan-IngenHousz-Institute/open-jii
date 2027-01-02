import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import type { Mock } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExperimentJoinCta } from "./experiment-join-cta";

interface AlertButton {
  text: string;
  variant?: string;
  onPress?: () => void;
}

interface CtaTestState {
  online: boolean | undefined;
  requestId: string | undefined;
  isRequestNone: boolean;
  cancelRequest: Mock<(input: { id: string; requestId: string }) => void>;
  isCancelling: boolean;
  presentedRequestSheet: Mock<() => void>;
  presentedCodeSheet: Mock<() => void>;
  alertButtons: AlertButton[];
  alertTitle: string;
  alertMessage: string;
}

const state = vi.hoisted<CtaTestState>(() => ({
  online: true,
  requestId: "req-1",
  isRequestNone: false,
  cancelRequest: vi.fn<(input: { id: string; requestId: string }) => void>(),
  isCancelling: false,
  presentedRequestSheet: vi.fn<() => void>(),
  presentedCodeSheet: vi.fn<() => void>(),
  alertButtons: [],
  alertTitle: "",
  alertMessage: "",
}));

vi.mock("~/shared/ui/hooks/use-is-online", () => ({ useIsOnline: () => ({ data: state.online }) }));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({
    statusStaleForeground: "#92400e",
    primary: "#005e5e",
    foreground: "#121212",
  }),
}));
vi.mock("~/features/experiments/hooks/use-my-experiment-join-request", () => ({
  useMyExperimentJoinRequest: () => ({
    requestId: state.requestId,
    isNone: state.isRequestNone,
  }),
}));
vi.mock("~/features/experiments/hooks/use-cancel-my-experiment-join-request", () => ({
  useCancelMyExperimentJoinRequest: () => ({
    cancelRequest: state.cancelRequest,
    isPending: state.isCancelling,
  }),
}));
vi.mock("~/features/experiments/components/experiment-join-request-sheet", () => ({
  ExperimentJoinRequestSheet: function ExperimentJoinRequestSheet({
    visible,
  }: {
    visible: boolean;
  }) {
    React.useEffect(() => {
      if (visible) state.presentedRequestSheet();
    }, [visible]);
    return null;
  },
}));
vi.mock("~/features/experiments/components/join-code-entry-sheet", () => ({
  JoinCodeEntrySheet: function JoinCodeEntrySheet({ visible }: { visible: boolean }) {
    React.useEffect(() => {
      if (visible) state.presentedCodeSheet();
    }, [visible]);
    return null;
  },
}));
vi.mock("~/shared/ui/AlertDialog", () => ({
  showAlert: (title: string, message: string, buttons: AlertButton[]) => {
    state.alertTitle = title;
    state.alertMessage = message;
    state.alertButtons = buttons;
  },
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string }) => {
      if (key === "experiments:join.cancelConfirmBody") {
        return `Withdraw your request to ${String(values?.name)}`;
      }
      return (
        {
          "common:cancel": "Cancel",
          "experiments:join.cta": "Request to join",
          "experiments:join.pending": "Your request is pending",
          "experiments:join.cancel": "Cancel request",
          "experiments:join.cancelConfirmTitle": "Cancel your request?",
          "experiments:join.offlineHint": "You're offline. Reconnect to send this.",
          "experiments:join.haveCode": "Have a join code?",
        }[key] ?? key
      );
    },
  }),
}));

const BASE = {
  id: "exp-1",
  name: "Canopy Phi2 Sweep",
  onRefreshAccess: vi.fn(),
};

beforeEach(() => {
  state.online = true;
  state.requestId = "req-1";
  state.isRequestNone = false;
  state.isCancelling = false;
  state.cancelRequest.mockClear();
  state.presentedRequestSheet.mockClear();
  state.presentedCodeSheet.mockClear();
  state.alertButtons = [];
  state.alertTitle = "";
  state.alertMessage = "";
  BASE.onRefreshAccess.mockClear();
});

describe("ExperimentJoinCta", () => {
  describe("pending_request", () => {
    it("shows the pending banner and Cancel, not the join CTA", () => {
      render(<ExperimentJoinCta {...BASE} membershipStatus="pending_request" />);

      expect(screen.getByText("Your request is pending")).toBeTruthy();
      expect(screen.getByText("Cancel request")).toBeTruthy();
      expect(screen.queryByText("Request to join")).toBeNull();
    });

    it("confirms before cancelling, and only mutates once confirmed", () => {
      render(<ExperimentJoinCta {...BASE} membershipStatus="pending_request" />);

      fireEvent.press(screen.getByText("Cancel request"));

      expect(state.cancelRequest).not.toHaveBeenCalled();
      expect(state.alertTitle).toBe("Cancel your request?");
      expect(state.alertMessage).toBe("Withdraw your request to Canopy Phi2 Sweep");

      state.alertButtons[0]?.onPress?.();
      expect(state.cancelRequest).toHaveBeenCalledWith({ id: "exp-1", requestId: "req-1" });
    });

    it("leaves the request alone when the dialog is dismissed", () => {
      render(<ExperimentJoinCta {...BASE} membershipStatus="pending_request" />);

      fireEvent.press(screen.getByText("Cancel request"));
      state.alertButtons[1]?.onPress?.();

      expect(state.cancelRequest).not.toHaveBeenCalled();
    });

    it("refreshes access instead of offering a broken Cancel when the request is gone", () => {
      state.requestId = undefined;
      state.isRequestNone = true;

      render(<ExperimentJoinCta {...BASE} membershipStatus="pending_request" />);

      expect(BASE.onRefreshAccess).toHaveBeenCalledOnce();
      fireEvent.press(screen.getByText("Cancel request"));
      expect(state.alertButtons).toEqual([]);
    });

    it("does not re-ask for access on every render", () => {
      state.requestId = undefined;
      state.isRequestNone = true;

      const { rerender } = render(
        <ExperimentJoinCta {...BASE} membershipStatus="pending_request" />,
      );
      rerender(<ExperimentJoinCta {...BASE} membershipStatus="pending_request" />);

      expect(BASE.onRefreshAccess).toHaveBeenCalledOnce();
    });
  });

  describe("none", () => {
    it("offers Request to join and presents the sheet", () => {
      render(<ExperimentJoinCta {...BASE} membershipStatus="none" />);

      fireEvent.press(screen.getByText("Request to join"));

      expect(state.presentedRequestSheet).toHaveBeenCalledOnce();
      expect(screen.queryByText("Cancel request")).toBeNull();
    });

    it("offers the code entry sheet as the second way in", () => {
      render(<ExperimentJoinCta {...BASE} membershipStatus="none" />);

      fireEvent.press(screen.getByText("Have a join code?"));

      expect(state.presentedCodeSheet).toHaveBeenCalledOnce();
    });

    it("explains why Request to join is unavailable while offline", () => {
      state.online = false;

      render(<ExperimentJoinCta {...BASE} membershipStatus="none" />);

      expect(screen.getByText("You're offline. Reconnect to send this.")).toBeTruthy();
    });
  });
});
