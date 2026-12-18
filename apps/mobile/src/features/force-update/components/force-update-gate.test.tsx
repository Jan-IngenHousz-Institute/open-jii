import { BLOCKS } from "@contentful/rich-text-types";
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Linking, Text } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PageForceUpdateFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { ForceUpdateGate } from "./force-update-gate";

const { mockGateResult } = vi.hoisted(() => ({
  mockGateResult: {
    value: {
      status: "allowed",
      gated: false,
      gate: null,
    } as any,
  },
}));

vi.mock("~/features/force-update/hooks/use-force-update-gate", () => ({
  useForceUpdateGate: () => mockGateResult.value,
}));

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("expo-application", () => ({
  nativeApplicationVersion: "1.0.0",
}));

function makeGate(): PageForceUpdateFieldsFragment {
  return {
    __typename: "PageForceUpdate",
    sys: { id: "force-update-1" },
    internalName: "force-update",
    title: "Please update",
    body: null,
    updateCta: null,
    minVersion: "2.0.0",
    effectiveAt: null,
    active: true,
  };
}

beforeEach(() => {
  mockGateResult.value = {
    status: "allowed",
    gated: false,
    gate: null,
  };
});

describe("ForceUpdateGate", () => {
  it("renders nothing while the gate status is checking", () => {
    mockGateResult.value = {
      status: "checking",
      gated: false,
      gate: null,
    };

    render(
      <ForceUpdateGate>
        <Text>App content</Text>
      </ForceUpdateGate>,
    );

    expect(screen.queryByText("App content")).toBeNull();
  });

  it("renders children when the app is allowed", () => {
    render(
      <ForceUpdateGate>
        <Text>App content</Text>
      </ForceUpdateGate>,
    );

    expect(screen.getByText("App content")).toBeTruthy();
  });

  it("renders the force-update screen when gated", () => {
    mockGateResult.value = {
      status: "gated",
      gated: true,
      gate: makeGate(),
    };

    render(
      <ForceUpdateGate>
        <Text>App content</Text>
      </ForceUpdateGate>,
    );

    expect(screen.queryByText("App content")).toBeNull();
    expect(screen.getByText("Please update")).toBeTruthy();
  });

  it("opens the CTA url when the update button is pressed", () => {
    const openURL = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    mockGateResult.value = {
      status: "gated",
      gated: true,
      gate: {
        ...makeGate(),
        body: { json: { nodeType: BLOCKS.DOCUMENT, data: {}, content: [] } },
        updateCta: {
          __typename: "ComponentButton",
          sys: { id: "btn-1", publishedAt: null, environmentId: "master" },
          label: "Update now",
          url: "https://play.google.com/store/apps/details?id=com.openjii.app",
        },
      },
    };

    render(
      <ForceUpdateGate>
        <Text>App content</Text>
      </ForceUpdateGate>,
    );

    fireEvent.press(screen.getByText("Update now"));

    expect(openURL).toHaveBeenCalledWith(
      "https://play.google.com/store/apps/details?id=com.openjii.app",
    );
  });

  it("reports the status to onStatusChange", () => {
    const onStatusChange = vi.fn();

    render(
      <ForceUpdateGate onStatusChange={onStatusChange}>
        <Text>App content</Text>
      </ForceUpdateGate>,
    );

    expect(onStatusChange).toHaveBeenCalledWith("allowed");
  });
});
