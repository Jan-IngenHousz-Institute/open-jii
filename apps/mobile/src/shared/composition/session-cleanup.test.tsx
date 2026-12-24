import { render } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSensorChoiceStore } from "~/features/connection/stores/use-sensor-choice-store";

import { SessionCleanup } from "./session-cleanup";

const session = vi.hoisted(() => {
  const user: { current: { id: string } | undefined } = { current: undefined };
  return { user };
});

vi.mock("~/features/auth/hooks/use-session", () => ({
  useSession: () => ({ user: session.user.current }),
}));

const CHOICE = { "A4:CF:12:6B:3E:01": "device-1" };

function chosen() {
  return useSensorChoiceStore.getState().chosen;
}

beforeEach(() => {
  session.user.current = { id: "user-1" };
  useSensorChoiceStore.setState({ chosen: {} });
});

describe("SessionCleanup", () => {
  it("keeps a person's choices of sensor while they stay signed in", () => {
    const { rerender } = render(<SessionCleanup />);
    useSensorChoiceStore.setState({ chosen: CHOICE });

    session.user.current = { id: "user-1" };
    rerender(<SessionCleanup />);

    expect(chosen()).toEqual(CHOICE);
  });

  it.each([
    ["nobody is signed in any more", undefined],
    ["somebody else is signed in", { id: "user-2" }],
  ])("forgets them once %s", (_case, next) => {
    const { rerender } = render(<SessionCleanup />);
    useSensorChoiceStore.setState({ chosen: CHOICE });

    session.user.current = next;
    rerender(<SessionCleanup />);

    expect(chosen()).toEqual({});
  });
});
