import { createBenchInstrumentDeclaration } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { benchInstrumentSummaries } from "@repo/iot";

import { CalibrationRigStrip } from "./calibration-rig-strip";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [],
};

function renderStrip(props: Partial<Parameters<typeof CalibrationRigStrip>[0]> = {}) {
  const onChange = vi.fn<(procedure: CaptureProcedure) => void>();
  render(
    <CalibrationRigStrip
      procedure={PROCEDURE}
      family="minipar"
      offered={[]}
      declared={[]}
      canEdit
      onChange={onChange}
      {...props}
    />,
  );
  return { onChange };
}

describe("CalibrationRigStrip", () => {
  it("shows the device under test, which every rig declares", () => {
    renderStrip();

    expect(screen.getByText("dut")).toBeInTheDocument();
  });

  // A role becomes a payload key and the steps address it by name, so an added instrument
  // has to arrive under a name nothing else holds.
  it("adds an instrument under its model's name and its own handshake", async () => {
    const first = benchInstrumentSummaries()[0];
    const { onChange } = renderStrip();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.rig.add" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(first.model) }));

    const added = onChange.mock.calls.at(-1)?.[0].instruments.at(-1);
    expect(added).toMatchObject({ model: first.model, handshake: first.identityToken });
  });

  it("numbers a second unit of the same model rather than colliding with the first", async () => {
    const first = benchInstrumentSummaries()[0];
    const role = first.model.replace(/-/g, "_");
    const { onChange } = renderStrip({
      procedure: {
        instruments: [
          { role: "dut" },
          { role, handshake: first.identityToken, model: first.model },
        ],
        steps: [],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.rig.add" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(first.model) }));

    expect(onChange.mock.calls.at(-1)?.[0].instruments.at(-1)?.role).toBe(`${role}_2`);
  });

  it("offers the calibration organization's declared instruments beside the built-in ones", async () => {
    const lamp = createBenchInstrumentDeclaration();
    const { onChange } = renderStrip({ offered: [lamp], declared: [lamp.latestRevision] });

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.rig.add" }));
    expect(await screen.findByText("iot.calibration.rig.declaredByOrganization")).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: /Rigol lamp supply/ }));

    expect(onChange.mock.calls.at(-1)?.[0].instruments.at(-1)).toEqual({
      role: "rigol_lamp_supply",
      handshake: "RIGOL TECHNOLOGIES,DP832",
      declaration: { id: lamp.id, revision: 1 },
    });
  });

  it("says what a declared role drives and answers, from the revision it names", () => {
    const lamp = createBenchInstrumentDeclaration();
    renderStrip({
      procedure: {
        instruments: [
          { role: "dut" },
          {
            role: "lamp",
            handshake: "RIGOL",
            declaration: { id: lamp.id, revision: 1 },
          },
        ],
        steps: [],
      },
      declared: [lamp.latestRevision],
    });

    expect(screen.getByText("current_out")).toBeInTheDocument();
    expect(screen.getByText(/current_a/)).toBeInTheDocument();
  });

  it("offers nothing to add on a definition a run has closed", () => {
    renderStrip({ canEdit: false });

    expect(screen.queryByRole("button", { name: "iot.calibration.rig.add" })).toBeNull();
  });

  // A model id says nothing to a first-time author; a supply and a reference look alike.
  it("says what each instrument is for, and counts the channels it leaves out", async () => {
    renderStrip();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.rig.add" }));

    expect(await screen.findByText("iot.calibration.rig.purpose.kiprim-dc")).toBeInTheDocument();
    const board = screen.getByRole("menuitem", { name: /calitool-spectral-board/ });
    expect(board).toHaveTextContent("iot.calibration.rig.andMore");
  });
});
