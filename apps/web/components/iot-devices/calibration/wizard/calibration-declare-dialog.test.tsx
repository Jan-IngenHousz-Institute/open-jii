import type { RigRole } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationDeclareDialog } from "./calibration-declare-dialog";

const LAMP_ROLE: RigRole = {
  role: "lamp",
  handshake: "DP832",
  required: true,
  status: { kind: "unrecognised", replies: ["ERR"] },
};

const REPLY = "RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14";
const MAKE_AND_MODEL = "RIGOL TECHNOLOGIES,DP832,";

function renderDialog(
  ask = vi.fn(() => Promise.resolve([REPLY])),
  saved?: BenchInstrumentDeclaration,
) {
  const onDeclared = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CalibrationDeclareDialog
      role={LAMP_ROLE}
      saved={saved}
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

function saveButton() {
  return screen.getByRole("button", { name: "iot.calibration.declare.submit" });
}

function choice(name: "reference" | "driven") {
  return screen.getByRole("radio", { name: new RegExp(`declare\\.use\\.${name} `) });
}

async function askAndPick(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
  await user.click(await screen.findByRole("button", { name: "iot.calibration.declare.pickLine" }));
}

// Everything a declaration needs besides its identity, so a save would go through.
async function describeLamp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field("iot.calibration.declare.nameLabel"), "Lamp supply");
  await user.click(screen.getByRole("button", { name: "iot.calibration.declare.addReading" }));
  await user.type(field("iot.calibration.declare.reading.name"), "current_out");
  await user.type(field("iot.calibration.declare.reading.unit"), "A");
  await user.type(field("iot.calibration.declare.reading.command"), "MEAS:CURR?");
  await user.type(field("iot.calibration.declare.reading.pattern"), "(\\d+)");
  await user.click(choice("driven"));
  await user.type(field("iot.calibration.declare.safeCommandLabel"), "OUTP OFF");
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

  it("sends the identity command again on Enter in its field, rather than saving", async () => {
    const created = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    const { ask } = renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    await describeLamp(user);
    expect(saveButton()).toBeEnabled();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "{Enter}");

    await waitFor(() => {
      expect(ask).toHaveBeenCalledTimes(2);
    });
    expect(created.called).toBe(false);
  });

  it("refuses to send a command that is empty", async () => {
    const user = userEvent.setup();
    const { ask } = renderDialog();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));

    expect(ask).not.toHaveBeenCalled();
  });

  it("takes the make and model of the picked line as the identity text, and marks what they match", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    await user.click(
      await screen.findByRole("button", { name: "iot.calibration.declare.pickLine" }),
    );

    expect(field("iot.calibration.declare.identityTextLabel")).toHaveValue(MAKE_AND_MODEL);
    expect(screen.getByText("iot.calibration.declare.identityMatch")).toBeInTheDocument();
    expect(screen.getByText(MAKE_AND_MODEL, { selector: "mark" })).toBeInTheDocument();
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
    await user.click(choice("driven"));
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
      identityText: MAKE_AND_MODEL,
      baudRate: 115200,
      lineEnding: "lf",
      setpoints: [
        { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 3, decimals: 3 },
      ],
      readings: [],
      isReference: false,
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
    await describeLamp(user);
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.submit" }));

    expect(
      await screen.findByText("iot.calibration.declare.identityTextMissingHandshake"),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("keeps what was described when the request got no answer, and says why it was not saved", async () => {
    server.use(http.post("*/bench-instrument-declarations", () => HttpResponse.error()));
    const user = userEvent.setup();
    const { onDeclared, onOpenChange } = renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    await describeLamp(user);
    await user.click(saveButton());

    await waitFor(() => {
      expect(toast).toHaveBeenLastCalledWith({
        title: "iot.calibration.declare.saveError",
        description: "errors.unreachable",
        variant: "destructive",
      });
    });
    expect(field("iot.calibration.declare.nameLabel")).toHaveValue("Lamp supply");
    expect(onDeclared).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("holds back an instrument with nothing to set or read", async () => {
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    await user.type(field("iot.calibration.declare.nameLabel"), "Lamp supply");
    await user.click(choice("driven"));
    await user.type(field("iot.calibration.declare.safeCommandLabel"), "OUTP OFF");
    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.submit" }));

    expect(
      await screen.findByText("An instrument needs at least one setpoint or reading"),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("asks whether devices are calibrated against it, and saves nothing without an answer", async () => {
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    renderDialog();

    expect(choice("reference")).not.toBeChecked();
    expect(choice("driven")).not.toBeChecked();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    await user.click(saveButton());

    expect(await screen.findByText("iot.calibration.declare.use.missing")).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("holds back a reference without a reading until it has one, and saves it as a reference", async () => {
    const spy = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const user = userEvent.setup();
    renderDialog();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    await user.click(choice("reference"));
    await user.click(saveButton());

    expect(await screen.findByText("iot.calibration.declare.use.needsReading")).toBeInTheDocument();
    expect(spy.called).toBe(false);

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.addReading" }));
    await waitFor(() => {
      expect(
        screen.queryByText("iot.calibration.declare.use.needsReading"),
      ).not.toBeInTheDocument();
    });

    await user.type(field("iot.calibration.declare.nameLabel"), "Light meter");
    await user.type(field("iot.calibration.declare.reading.name"), "light_umol");
    await user.type(field("iot.calibration.declare.reading.unit"), "umol/m2/s");
    await user.type(field("iot.calibration.declare.reading.command"), "READ?");
    await user.type(field("iot.calibration.declare.reading.pattern"), "(\\d+)");
    await user.type(field("iot.calibration.declare.safeCommandLabel"), "ABORT");
    await user.click(saveButton());

    await waitFor(() => {
      expect(spy.body).toMatchObject({ name: "Light meter", isReference: true });
    });
  });

  it("keeps Save off until the port answered at the form's settings and the identity text came from that answer", async () => {
    const user = userEvent.setup();
    renderDialog();

    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("iot.calibration.declare.saveNeedsAnswer")).toBeInTheDocument();

    await user.type(field("iot.calibration.declare.identityCommandLabel"), "*IDN?");
    await askAndPick(user);
    expect(saveButton()).toBeEnabled();

    await chooseOption(user, "iot.calibration.declare.baudRateLabel", "9600");
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    await waitFor(() => {
      expect(saveButton()).toBeEnabled();
    });

    await user.type(field("iot.calibration.declare.identityTextLabel"), " unit 2");
    expect(saveButton()).toBeDisabled();
  });

  it("revises a saved declaration into a new revision rather than declaring it again", async () => {
    const saved = createBenchInstrumentDeclaration();
    const revised = createBenchInstrumentDeclaration({ id: saved.id });
    const created = server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });
    const updated = server.mount(contract.iot.updateBenchInstrumentDeclaration, { body: revised });
    const user = userEvent.setup();
    const { ask, onDeclared } = renderDialog(
      vi.fn(() => Promise.resolve([`${saved.latestRevision.identityText},SN0001,1.0`])),
      saved,
    );

    expect(screen.getByText("iot.calibration.declare.editing")).toBeInTheDocument();
    expect(field("iot.calibration.declare.nameLabel")).toHaveValue(saved.latestRevision.name);
    expect(choice("driven")).toBeChecked();
    const save = screen.getByRole("button", { name: "iot.calibration.declare.submitEdit" });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "iot.calibration.declare.send" }));
    expect(ask).toHaveBeenCalledExactlyOnceWith("lamp", {
      command: "*IDN?",
      baudRate: 9600,
      lineEnding: "crlf",
    });
    await waitFor(() => {
      expect(save).toBeEnabled();
    });
    await user.click(save);

    await waitFor(() => {
      expect(onDeclared).toHaveBeenCalledWith("lamp", expect.objectContaining({ id: saved.id }));
    });
    const {
      declarationId: _id,
      revision: _revision,
      createdBy: _by,
      createdAt: _at,
      ...content
    } = saved.latestRevision;
    expect(updated.params.declarationId).toBe(saved.id);
    expect(updated.body).toEqual(content);
    expect(created.called).toBe(false);
  });
});
