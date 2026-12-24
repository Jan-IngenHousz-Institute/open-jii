import {
  createBenchInstrumentDeclaration,
  createCalibrationDefinitionDetail,
  createCalibrationDefinitionVersion,
  createCalibrationDefinitionVersionSummary,
  readOnlyCapabilities,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationDetailsSidebar } from "./calibration-details-sidebar";

function renderSidebar(definition = createCalibrationDefinitionDetail()) {
  render(<CalibrationDetailsSidebar definitionId={definition.id} definition={definition} />);
}

// Version 1 for firmware up to 1.05, and version 2 for 1.06 and later, released after it.
const VERSION_1 = createCalibrationDefinitionVersionSummary({
  version: 1,
  minFirmwareVersion: "1.03",
  maxFirmwareVersion: "1.05",
  releasedByName: "Ada Bench",
  createdAt: "2026-11-02T10:00:00.000Z",
});
const VERSION_2 = createCalibrationDefinitionVersionSummary({
  version: 2,
  minFirmwareVersion: "1.06",
  releasedByName: "Bo Lab",
  createdAt: "2026-12-01T10:00:00.000Z",
});

describe("CalibrationDetailsSidebar", () => {
  beforeEach(() => {
    server.mount(contract.iot.listCalibrationDefinitionVersions, { body: [] });
  });

  // A calibration method is worth more to the institute the further it travels, so it
  // carries the same owner and publish controls every other shared resource has.
  it("says who owns it and offers publishing", () => {
    renderSidebar(
      createCalibrationDefinitionDetail({
        organizationId: crypto.randomUUID(),
        organizationName: "Plant Physiology",
        visibility: "private",
      }),
    );

    expect(screen.getByText("Plant Physiology")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "resourceVisibility.statusLabel" })).toBeEnabled();
  });

  it("shows Private under Visibility for a private calibration", () => {
    renderSidebar(createCalibrationDefinitionDetail({ visibility: "private" }));

    expect(
      screen.getByRole("combobox", { name: "resourceVisibility.statusLabel" }),
    ).toHaveTextContent("resourceVisibility.privateStatus");
  });

  it("locks publishing for someone who cannot manage it", () => {
    renderSidebar(createCalibrationDefinitionDetail({ capabilities: readOnlyCapabilities }));

    expect(screen.getByRole("combobox", { name: "resourceVisibility.statusLabel" })).toBeDisabled();
  });

  it("names the calibration by its id and keeps the family and the firmware floor editable", () => {
    const definition = createCalibrationDefinitionDetail({ minFirmwareVersion: "1.03" });
    renderSidebar(definition);

    expect(screen.getByText(definition.id)).toBeInTheDocument();
    expect(screen.getByDisplayValue("1.03")).toBeEnabled();
    expect(screen.getByLabelText("iot.calibration.sidebar.family")).toBeInTheDocument();
  });

  it("saves the family, which decides what the rest of the document is checked against", async () => {
    const definition = createCalibrationDefinitionDetail({ family: "minipar" });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, {
      body: { ...definition, family: "ambit" },
    });
    renderSidebar(definition);

    await userEvent.click(screen.getByLabelText("iot.calibration.sidebar.family"));
    await userEvent.click(await screen.findByRole("option", { name: /ambit/i }));

    await waitFor(() => {
      expect(updateSpy.called).toBe(true);
    });
    expect(updateSpy.body).toMatchObject({ family: "ambit" });
  });

  // Released versions and their runs read the family from the calibration.
  it("shows the family as text in the draft after a release", () => {
    renderSidebar(
      createCalibrationDefinitionDetail({
        family: "minipar",
        isDraft: true,
        version: 2,
        latestReleasedVersion: 1,
      }),
    );

    expect(screen.queryByRole("combobox", { name: "iot.calibration.sidebar.family" })).toBeNull();
    expect(screen.getByText("MiniPAR")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.sidebar.familyFixedHint")).toBeInTheDocument();
    expect(screen.getByLabelText("iot.calibration.sidebar.firmware")).toBeEnabled();
  });

  it("saves a firmware floor once the author leaves the field", async () => {
    const definition = createCalibrationDefinitionDetail({ minFirmwareVersion: null });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, {
      body: { ...definition, minFirmwareVersion: "1.1.3" },
    });
    renderSidebar(definition);

    await userEvent.type(screen.getByLabelText("iot.calibration.sidebar.firmware"), "1.1.3");
    await userEvent.tab();

    await waitFor(() => {
      expect(updateSpy.called).toBe(true);
    });
    expect(updateSpy.body).toMatchObject({ minFirmwareVersion: "1.1.3" });
  });

  // Families disagree on shape, but "1.03.x" is no family's version, and saving it would
  // gate every run against a floor no firmware can clear.
  it("refuses a firmware floor that is not a version, and saves nothing", async () => {
    const definition = createCalibrationDefinitionDetail({ minFirmwareVersion: null });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, { body: definition });
    renderSidebar(definition);

    const field = screen.getByLabelText("iot.calibration.sidebar.firmware");
    await userEvent.type(field, "1.03.x");
    await userEvent.tab();

    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("iot.calibration.sidebar.firmwareInvalid")).toBeInTheDocument();
    expect(updateSpy.called).toBe(false);
  });

  it("clears the floor rather than saving an empty version", async () => {
    const definition = createCalibrationDefinitionDetail({ minFirmwareVersion: "1.03" });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, {
      body: { ...definition, minFirmwareVersion: null },
    });
    renderSidebar(definition);

    await userEvent.clear(screen.getByLabelText("iot.calibration.sidebar.firmware"));
    await userEvent.tab();

    await waitFor(() => {
      expect(updateSpy.called).toBe(true);
    });
    expect(updateSpy.body).toMatchObject({ minFirmwareVersion: null });
  });

  it("marks a draft beside its version", () => {
    renderSidebar(createCalibrationDefinitionDetail({ isDraft: true }));

    expect(screen.getByText("iot.calibration.versions.title")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.detail.draftBadge")).toBeInTheDocument();
  });

  describe("the Versions list", () => {
    beforeEach(() => {
      server.mount(contract.iot.listCalibrationDefinitionVersions, {
        body: [VERSION_2, VERSION_1],
      });
    });

    it("lists the open draft as Draft, then each release with who, when and its firmware", async () => {
      renderSidebar(
        createCalibrationDefinitionDetail({ isDraft: true, version: 3, latestReleasedVersion: 2 }),
      );

      await waitFor(() => {
        expect(screen.getAllByRole("listitem")).toHaveLength(3);
      });
      const items = screen.getAllByRole("listitem");
      expect(items[0]).toHaveTextContent("iot.calibration.runs.definition:3");
      expect(within(items[0]).getByText("iot.calibration.detail.draftBadge")).toBeInTheDocument();
      expect(items[1]).toHaveTextContent("iot.calibration.runs.definition:2");
      expect(items[1]).toHaveTextContent("Bo Lab");
      expect(items[1]).toHaveTextContent(
        "iot.calibration.versions.appliesTo:errors.firmwareRange.from",
      );
      expect(items[2]).toHaveTextContent("iot.calibration.runs.definition:1");
      expect(items[2]).toHaveTextContent("Ada Bench");
      expect(items[2]).toHaveTextContent(
        "iot.calibration.versions.appliesTo:errors.firmwareRange.between",
      );
      expect(within(items[2]).queryByText("iot.calibration.detail.draftBadge")).toBeNull();
    });

    // The sentence lists every range, each against the version that holds it.
    it("names the released versions' ranges in one sentence", async () => {
      renderSidebar(createCalibrationDefinitionDetail({ isDraft: false, version: 2 }));

      expect(
        await screen.findByText(
          "iot.calibration.versions.ranges:iot.calibration.versions.rangeOf:2:errors.firmwareRange.from,iot.calibration.versions.rangeOf:1:errors.firmwareRange.between",
        ),
      ).toBeInTheDocument();
    });

    it("names the declared instrument an earlier version's rig was released with", async () => {
      const lamp = createBenchInstrumentDeclaration();
      const version = createCalibrationDefinitionVersion({
        version: 1,
        captureProcedure: {
          instruments: [
            { role: "dut" },
            { role: "lamp", handshake: "RIGOL", declaration: { id: lamp.id, revision: 1 } },
          ],
          steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
        },
      });
      server.mount(contract.iot.getCalibrationDefinitionVersion, { body: version });
      const named = server.mount(contract.iot.getCalibrationRigDeclaration, {
        body: { ...lamp.latestRevision, organizationId: lamp.organizationId },
      });
      renderSidebar(createCalibrationDefinitionDetail({ isDraft: false, version: 2 }));

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.runs.definition:1" }),
      );

      const dialog = await screen.findByRole("dialog");
      expect(await within(dialog).findByText("Rigol lamp supply")).toBeInTheDocument();
      expect(named.calls[0].params).toEqual({
        definitionId: version.definitionId,
        declarationId: lamp.id,
        revision: "1",
      });
    });

    it("opens an earlier version read-only, and leaves the one the page shows as text", async () => {
      const versionSpy = server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: createCalibrationDefinitionVersion({
          version: 1,
          captureProcedure: {
            instruments: [
              { role: "dut" },
              { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" },
            ],
            steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
          },
        }),
      });
      renderSidebar(createCalibrationDefinitionDetail({ isDraft: false, version: 2 }));

      expect(await screen.findByText("iot.calibration.runs.definition:2")).not.toHaveRole("button");
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.runs.definition:1" }),
      );

      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).getByText("iot.calibration.versions.dialogTitle:1"),
      ).toBeInTheDocument();
      expect(within(dialog).getByText("iot.calibration.versions.readOnly")).toBeInTheDocument();
      expect(await within(dialog).findByText("KIPRIM")).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "iot.calibration.rig.handshake" }),
      ).toBeNull();
      expect(versionSpy.params).toMatchObject({ version: "1" });
    });
  });

  it("saves the newest firmware once the author leaves the field, and reads empty as any", async () => {
    const definition = createCalibrationDefinitionDetail({ maxFirmwareVersion: null });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, {
      body: { ...definition, maxFirmwareVersion: "1.05" },
    });
    renderSidebar(definition);

    const field = screen.getByLabelText("iot.calibration.sidebar.newestFirmware");
    expect(field).toHaveAttribute("placeholder", "iot.calibration.sidebar.firmwarePlaceholder");
    await userEvent.type(field, "1.05");
    await userEvent.tab();

    await waitFor(() => {
      expect(updateSpy.called).toBe(true);
    });
    expect(updateSpy.body).toEqual({ maxFirmwareVersion: "1.05" });
  });

  it("says in the field that the newest firmware is below the minimum, and sends nothing", async () => {
    const definition = createCalibrationDefinitionDetail({
      minFirmwareVersion: "1.06",
      maxFirmwareVersion: null,
    });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, { body: definition });
    renderSidebar(definition);
    const newest = screen.getByLabelText("iot.calibration.sidebar.newestFirmware");

    await userEvent.type(newest, "1.05");
    await userEvent.tab();

    expect(newest).toHaveValue("1.05");
    expect(newest).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("iot.calibration.sidebar.newestBelowMinimum")).toBeInTheDocument();
    expect(updateSpy.called).toBe(false);
  });

  it("saves both ends once the newest is raised above a minimum that had passed it", async () => {
    const definition = createCalibrationDefinitionDetail({
      minFirmwareVersion: "1.03",
      maxFirmwareVersion: "1.05",
    });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, { body: definition });
    renderSidebar(definition);
    const minimum = screen.getByLabelText("iot.calibration.sidebar.firmware");
    const newest = screen.getByLabelText("iot.calibration.sidebar.newestFirmware");

    await userEvent.clear(minimum);
    await userEvent.type(minimum, "1.06");
    await userEvent.tab();
    expect(updateSpy.called).toBe(false);

    await userEvent.clear(newest);
    await userEvent.type(newest, "1.07");
    await userEvent.tab();

    await waitFor(() => {
      expect(updateSpy.called).toBe(true);
    });
    expect(updateSpy.body).toEqual({ minFirmwareVersion: "1.06", maxFirmwareVersion: "1.07" });
  });

  it("puts a refused newest firmware back to the saved one, so leaving the field again sends nothing", async () => {
    const definition = createCalibrationDefinitionDetail({
      minFirmwareVersion: null,
      maxFirmwareVersion: null,
    });
    const updateSpy = server.mount(contract.iot.updateCalibrationDefinition, {
      status: 403,
      body: { code: "FORBIDDEN", status: 403, message: "You may not edit this calibration" },
    });
    renderSidebar(definition);
    const newest = screen.getByLabelText("iot.calibration.sidebar.newestFirmware");

    await userEvent.type(newest, "1.05");
    await userEvent.tab();

    await waitFor(() => {
      expect(newest).toHaveValue("");
    });
    expect(toast).toHaveBeenCalledWith({
      title: "iot.calibration.sidebar.saveError",
      description: "You may not edit this calibration",
      variant: "destructive",
    });
    await userEvent.click(newest);
    await userEvent.tab();

    expect(updateSpy.callCount).toBe(1);
  });

  // The server refuses every edit once the definition is released, so a field that looked
  // editable would only end in an error.
  it("reads the family and the firmware floor as text once it is released", () => {
    renderSidebar(
      createCalibrationDefinitionDetail({
        isDraft: false,
        minFirmwareVersion: "1.03",
        maxFirmwareVersion: "1.05",
      }),
    );

    expect(screen.queryByRole("combobox", { name: "iot.calibration.sidebar.family" })).toBeNull();
    expect(screen.queryByDisplayValue("1.03")).toBeNull();
    expect(screen.getByText("1.03")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("1.05")).toBeNull();
    expect(screen.getByText("1.05")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.detail.draftBadge")).toBeNull();
  });

  it("says how long a run waits on itself, and that the operator's steps come on top", () => {
    const definition = createCalibrationDefinitionDetail();
    renderSidebar({
      ...definition,
      captureProcedure: {
        instruments: [{ role: "dut" }],
        steps: [
          { kind: "operator", prompt: "Cover the sensor" },
          { kind: "settle", ms: 1500 },
        ],
        verify: [{ kind: "settle", ms: 500 }],
      },
    });

    expect(screen.getByText("iot.calibration.sidebar.waiting")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.sidebar.waitingValueOperator")).toBeInTheDocument();
  });

  it("gives the waiting alone when no step stops for the operator", () => {
    const definition = createCalibrationDefinitionDetail();
    renderSidebar({
      ...definition,
      captureProcedure: { instruments: [{ role: "dut" }], steps: [{ kind: "settle", ms: 1500 }] },
    });

    expect(screen.getByText("iot.calibration.sidebar.waitingValue")).toBeInTheDocument();
  });
});
