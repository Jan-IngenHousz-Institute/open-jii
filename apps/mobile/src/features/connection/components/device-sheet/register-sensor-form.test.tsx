import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorKey } from "~/features/connection/domain/sensor-registration";

import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";
import type { MyOrganization } from "@repo/api/domains/organization/organization.schema";

import { RegisterSensorForm } from "./register-sensor-form";

const mocks = vi.hoisted(() => {
  const state: {
    online: boolean | undefined;
    refusal: string | null;
    organizations: MyOrganization[];
  } = { online: true, refusal: null, organizations: [] };
  return {
    register: vi.fn<(body: RegisterIotDeviceBody, onRegistered: () => void) => void>(),
    state,
  };
});

vi.mock("@gorhom/bottom-sheet", () => ({ BottomSheetTextInput: TextInput }));
vi.mock("~/features/connection/hooks/use-register-sensor", () => ({
  useRegisterSensor: () => ({
    register: mocks.register,
    isPending: false,
    refusal: mocks.state.refusal,
  }),
}));
vi.mock("~/features/organizations/hooks/use-my-organizations", () => ({
  useMyOrganizations: () => ({ data: mocks.state.organizations }),
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => ({ data: mocks.state.online }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/shared/ui/Dropdown", () => ({
  Dropdown: ({
    options,
    selectedValue,
    onSelect,
  }: {
    options: { value: string; label: string }[];
    selectedValue?: string;
    onSelect: (value: string) => void;
  }) => (
    <View>
      {options.map((option) => (
        <Pressable key={option.value} onPress={() => onSelect(option.value)}>
          <Text>{option.value === selectedValue ? `chosen ${option.label}` : option.label}</Text>
        </Pressable>
      ))}
    </View>
  ),
}));

function organization(id: string, name: string, isPersonal: boolean): MyOrganization {
  return {
    id,
    name,
    slug: null,
    description: null,
    visibility: "private",
    role: "member",
    isPersonal,
    memberCount: 1,
    resourceCount: 0,
    showOnProfile: false,
  };
}

const PERSONAL = organization("11111111-1111-4111-8111-111111111111", "Ada", true);
const LAB = organization("22222222-2222-4222-8222-222222222222", "Plant Lab", false);
const FIELD = organization("33333333-3333-4333-8333-333333333333", "Field Station", false);

const OVER_BLUETOOTH: SensorKey = {
  kind: "serial",
  family: "multispeq",
  serial: "A0:B1:C2:D3:E4:F5",
};
const OVER_USB: SensorKey = {
  kind: "addressPart",
  family: "multispeq",
  addressPart: "a0:b1:c2:d3",
};

function renderForm(sensorKey: SensorKey, reportedName = "MultispeQ 02") {
  const onDone = vi.fn();
  render(<RegisterSensorForm sensorKey={sensorKey} reportedName={reportedName} onDone={onDone} />);
  return { onDone };
}

function pressRegister() {
  fireEvent.press(screen.getByText("registerSensor.submit"));
}

function typeAddress(address: string) {
  fireEvent.changeText(screen.getByPlaceholderText("registerSensor.addressPlaceholder"), address);
}

beforeEach(() => {
  mocks.register.mockReset();
  mocks.state.online = true;
  mocks.state.refusal = null;
  mocks.state.organizations = [PERSONAL, LAB, FIELD];
});

describe("RegisterSensorForm", () => {
  it("registers a MultispeQ over Bluetooth by its address, named, in the first lab the operator is in", async () => {
    const { onDone } = renderForm(OVER_BLUETOOTH);

    expect(screen.getByText("chosen Plant Lab")).toBeTruthy();
    expect(screen.queryByPlaceholderText("registerSensor.addressPlaceholder")).toBeNull();
    pressRegister();

    await vi.waitFor(() =>
      expect(mocks.register).toHaveBeenCalledWith(
        {
          deviceType: "multispeq",
          serialNumber: "A0:B1:C2:D3:E4:F5",
          name: "MultispeQ 02",
          organizationId: LAB.id,
        },
        onDone,
      ),
    );
  });

  it("registers in the organization the operator chose", async () => {
    renderForm(OVER_BLUETOOTH);

    fireEvent.press(screen.getByText("Field Station"));
    pressRegister();

    await vi.waitFor(() =>
      expect(mocks.register).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: FIELD.id }),
        expect.any(Function),
      ),
    );
  });

  it("leaves the organization out for the personal workspace, as the web does", async () => {
    mocks.state.organizations = [PERSONAL];
    renderForm(OVER_BLUETOOTH);

    expect(screen.getByText("chosen registerSensor.personalWorkspace")).toBeTruthy();
    pressRegister();

    await vi.waitFor(() => expect(mocks.register).toHaveBeenCalled());
    expect(mocks.register.mock.calls[0]?.[0]).not.toHaveProperty("organizationId");
  });

  it("asks for a name", async () => {
    renderForm(OVER_BLUETOOTH, "");

    pressRegister();
    fireEvent.changeText(screen.getByPlaceholderText("registerSensor.namePlaceholder"), "  ");
    pressRegister();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.register).not.toHaveBeenCalled();
  });

  describe("a MultispeQ over USB", () => {
    it("keeps Register off until the typed address is six hexadecimal pairs", async () => {
      renderForm(OVER_USB);

      typeAddress("A0:B1:C2:D3:E4");
      pressRegister();
      typeAddress("A0:B1:C2:D3:E4:G5");
      pressRegister();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mocks.register).not.toHaveBeenCalled();
      expect(screen.queryByText(/registerSensor.addressOtherUnit/)).toBeNull();
    });

    it.each(["A0 B1 C2 D3 E4 F5", "A0B-1C2D3E4F5"])(
      "keeps Register off for six bytes spelled %j, which the contract refuses or the hint does not ask for",
      async (spelled) => {
        renderForm(OVER_USB);

        typeAddress(spelled);
        pressRegister();

        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mocks.register).not.toHaveBeenCalled();
      },
    );

    it.each(["A0:B1:C2:D3:E4:F5", "a0b1c2d3e4f5"])(
      "registers six pairs spelled %j as typed",
      async (spelled) => {
        renderForm(OVER_USB);

        typeAddress(spelled);
        pressRegister();

        await vi.waitFor(() =>
          expect(mocks.register).toHaveBeenCalledWith(
            expect.objectContaining({ serialNumber: spelled }),
            expect.any(Function),
          ),
        );
      },
    );

    it("refuses a full address that does not hold the reported bytes at either end", async () => {
      renderForm(OVER_USB);

      typeAddress("E4:A0:B1:C2:D3:F5");
      pressRegister();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(
        screen.getByText('registerSensor.addressOtherUnit {"reported":"a0:b1:c2:d3"}'),
      ).toBeTruthy();
      expect(mocks.register).not.toHaveBeenCalled();
    });

    it("registers under the typed address once it holds the bytes, with or without colons", async () => {
      renderForm(OVER_USB);

      typeAddress(" e4f5a0b1c2d3 ");
      pressRegister();

      await vi.waitFor(() =>
        expect(mocks.register).toHaveBeenCalledWith(
          expect.objectContaining({ deviceType: "multispeq", serialNumber: "e4f5a0b1c2d3" }),
          expect.any(Function),
        ),
      );
    });
  });

  it("says the phone is offline and registers nothing", async () => {
    mocks.state.online = false;
    renderForm(OVER_BLUETOOTH);

    pressRegister();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("registerSensor.offlineHint")).toBeTruthy();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("shows a refusal's sentence and keeps what was typed", () => {
    mocks.state.refusal =
      "The sensor is registered to another organization. Ask its owner to move it.";
    renderForm(OVER_BLUETOOTH);

    expect(
      screen.getByText(
        "The sensor is registered to another organization. Ask its owner to move it.",
      ),
    ).toBeTruthy();
    expect(screen.getByDisplayValue("MultispeQ 02")).toBeTruthy();
  });
});
