import type { RigRole } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { CalibrationDeclareDialog } from "./calibration-declare-dialog";

const LAMP_ROLE: RigRole = {
  role: "lamp",
  handshake: "DP832",
  required: true,
  status: { kind: "unrecognised", replies: ["ERR"] },
};

const REPLY = "RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14";

function renderDialog(ask = vi.fn(() => Promise.resolve([REPLY]))) {
  const onDeclared = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CalibrationDeclareDialog
      role={LAMP_ROLE}
      onOpenChange={onOpenChange}
      ask={ask}
      onDeclared={onDeclared}
    />,
  );
  return { ask, onDeclared, onOpenChange };
}

function field(label: string) {
  return screen.getByRole("textbox", { name: label });
}

async function chooseOption(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("CalibrationDeclareDialog", () => {
  it("sends the identity command only when the operator presses Send, at the chosen settings", async () => {
    const user = userEvent.setup();
    const { ask } = renderDialog();

    await chooseOption(user, "iot.calibration.declare.baudRateLabel", "9600");
    await chooseOption(
      user,
      "iot.calibration.declare.lineEndingLabel",
      "iot.calibration.declare.lineEndings.crlf",
    );
    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");

    expect(ask).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));

    expect(ask).toHaveBeenCalledExactlyOnceWith("lamp", {
      command: "*IDN?",
      baudRate: 9600,
      lineEnding: "crlf",
    });
  });

  it("refuses to send a command that is empty", async () => {
    const user = userEvent.setup();
    const { ask } = renderDialog();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));

    expect(ask).not.toHaveBeenCalled();
  });

  it("shows what the port answered and takes the picked line as the identity text", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    await user.click(
      await screen.findByRole("button", { name: "iot.calibration.declare.pickLine" }),
    );

    expect(field("iot.calibration.declare.identityTextLabel")).toHaveValue(REPLY);
  });

  it("says when the port answered nothing, and when it could not be asked", async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("The device has been lost."));
    renderDialog(ask);

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    expect(await screen.findByText("iot.calibration.declare.noReply")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    expect(await screen.findByText("iot.calibration.declare.askFailed")).toBeInTheDocument();
  });

  it("declares the instrument in the operator's default organization and hands it back for its role", async () => {
    const declaration = createBenchInstrumentDeclaration();
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: declaration,
    });
    const user = userEvent.setup();
    const { onDeclared, onOpenChange } = renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    await user.click(
      await screen.findByRole("button", { name: "iot.calibration.declare.pickLine" }),
    );
    await user.type(field("iot.calibration.declare.nameLabel"), "Lamp supply");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.addSetpoint" }));
    await user.type(field("iot.calibration.declare.setpoint.name"), "current_a");
    await user.type(field("iot.calibration.declare.setpoint.unit"), "A");
    await user.type(field("iot.calibration.declare.setpoint.command"), "CURR {{value}");
    const maximum = screen.getByRole("spinbutton", {
      name: "iot.calibration.declare.setpoint.max",
    });
    await user.clear(maximum);
    await user.type(maximum, "3");
    await user.type(field("iot.calibration.declare.safeCommandLabel"), "OUTP OFF");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.submit" }));

    await waitFor(() => {
      expect(onDeclared).toHaveBeenCalledWith(
        "lamp",
        expect.objectContaining({ id: declaration.id }),
      );
    });
    expect(spy.body).toEqual({
      name: "Lamp supply",
      identityCommand: "*IDN?",
      identityText: REPLY,
      baudRate: 115200,
      lineEnding: "lf",
      setpoints: [
        { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 3, decimals: 3 },
      ],
      readings: [],
      safeCommand: "OUTP OFF",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("refuses an identity text that leaves out the role's handshake, and names the handshake", async () => {
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    await user.click(
      await screen.findByRole("button", { name: "iot.calibration.declare.pickLine" }),
    );
    const identityText = field("iot.calibration.declare.identityTextLabel");
    await user.clear(identityText);
    await user.type(identityText, "RIGOL TECHNOLOGIES");
    await user.type(field("iot.calibration.declare.nameLabel"), "Lamp supply");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.addReading" }));
    await user.type(field("iot.calibration.declare.reading.name"), "current_out");
    await user.type(field("iot.calibration.declare.reading.unit"), "A");
    await user.type(field("iot.calibration.declare.reading.command"), "MEAS:CURR?");
    await user.type(field("iot.calibration.declare.reading.pattern"), "(\\d+)");
    await user.type(field("iot.calibration.declare.safeCommandLabel"), "OUTP OFF");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.submit" }));

    expect(
      await screen.findByText("iot.calibration.declare.identityTextMissingHandshake"),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("holds back an instrument with nothing to set or read", async () => {
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.type(field("iot.calibration.declare.identityTextLabel"), "DP832");
    await user.type(field("iot.calibration.declare.nameLabel"), "Lamp supply");
    await user.type(field("iot.calibration.declare.safeCommandLabel"), "OUTP OFF");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.submit" }));

    expect(
      await screen.findByText("An instrument needs at least one setpoint or reading"),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });
});
