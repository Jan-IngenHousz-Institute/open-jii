import type { RigRole } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { render, screen, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UnitIdentity } from "@repo/api/domains/iot/iot.schema";
import { MiniParDriver } from "@repo/iot";

import type { CalibrationRig } from "./calibration-connect-step";
import { CalibrationConnectStep } from "./calibration-connect-step";
import type { UnitRefusal } from "./unit-admission";

const OWNER_ID = "7d0c0a52-6f0e-4d0a-9d55-0d6f1f0a5299";

// The memberships behind an owner's name are the label hook's own business.
vi.mock("@/components/organizations/use-owning-organization-label", () => ({
  useOwningOrganizationLabel: (organizationId: string) =>
    organizationId === OWNER_ID ? "Plant Physiology Lab" : null,
}));

function role(overrides: Partial<RigRole> = {}): RigRole {
  return {
    role: "lamp",
    handshake: "KIPRIM",
    required: true,
    status: { kind: "idle" },
    ...overrides,
  };
}

function stubRig(roles: RigRole[], overrides: Partial<CalibrationRig> = {}): CalibrationRig {
  return {
    roles,
    bindings: {},
    instruments: [],
    restFailures: [],
    hasEveryRequiredRole: roles.every(
      (entry) => !entry.required || entry.status.kind === "connected",
    ),
    isConnecting: roles.some((entry) => entry.status.kind === "connecting"),
    connectRole: vi.fn(() => Promise.resolve()),
    askRole: vi.fn(() => Promise.resolve([])),
    connectDeclaration: vi.fn(() => Promise.resolve()),
    retryRole: vi.fn(() => Promise.resolve()),
    acceptRole: vi.fn(),
    disconnectRole: vi.fn(() => Promise.resolve()),
    rest: vi.fn(() => Promise.resolve([])),
    shutdownAll: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

function renderStep(rig: CalibrationRig) {
  render(
    <CalibrationConnectStep
      family="minipar"
      connection={undefined}
      unit={undefined}
      refusal={null}
      isConnecting={false}
      error={null}
      rig={rig}
      onConnect={vi.fn()}
      onDisconnect={vi.fn()}
    />,
  );
  return rig;
}

const CONNECTION = {
  id: "conn-1",
  label: "MiniPAR",
  family: "minipar",
  identity: { family: "minipar", firmwareVersion: "1.03", raw: {} },
  driver: new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 }),
} as const;

function renderConnected(
  unit: UnitIdentity,
  refusal: UnitRefusal | null = null,
  isWriteOnly = false,
) {
  render(
    <CalibrationConnectStep
      family="minipar"
      connection={{ ...CONNECTION }}
      unit={unit}
      refusal={refusal}
      isWriteOnly={isWriteOnly}
      isConnecting={false}
      error={null}
      rig={stubRig([role()])}
      onConnect={vi.fn()}
      onDisconnect={vi.fn()}
    />,
  );
}

function benchRows() {
  const bench = screen.getByRole("list", { name: "iot.calibration.connect.roleHeading" });
  return within(bench).getAllByRole("listitem");
}

/** The unit's own port is out with the flasher or the bootloader read. */
function renderHeld(connection?: typeof CONNECTION) {
  render(
    <CalibrationConnectStep
      family="minipar"
      connection={connection && { ...connection }}
      unit={undefined}
      refusal={null}
      isConnecting={false}
      isUnitPortHeld
      error={null}
      rig={stubRig([role()])}
      onConnect={vi.fn()}
      onDisconnect={vi.fn()}
    />,
  );
}

describe("CalibrationConnectStep", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });

  it("lists one row per bench instrument the procedure declares, with the handshake it expects", () => {
    renderStep(stubRig([role({ role: "lamp" }), role({ role: "par_ref", handshake: "raw REPL" })]));

    const rows = benchRows();
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("lamp")).toBeInTheDocument();
    expect(within(rows[0]).getByText("KIPRIM")).toBeInTheDocument();
    expect(within(rows[1]).getByText("par_ref")).toBeInTheDocument();
    expect(within(rows[1]).getByText("raw REPL")).toBeInTheDocument();
  });

  it("says nothing about a bench for a procedure that declares no instruments", () => {
    renderStep(stubRig([]));

    expect(screen.queryByText("iot.calibration.connect.roleHeading")).toBeNull();
  });

  it("holds Connect while the unit's port is out, and leaves the instruments' buttons live", () => {
    renderHeld();

    expect(screen.getByRole("button", { name: "iot.calibration.connect.action" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.roleAction" }),
    ).toBeEnabled();
  });

  it("holds Disconnect while the unit's port is out, and leaves the instruments' buttons live", () => {
    renderHeld(CONNECTION);

    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.disconnect" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.roleAction" }),
    ).toBeEnabled();
  });

  it("connects only the role whose own button was pressed", async () => {
    const rig = renderStep(stubRig([role({ role: "lamp" }), role({ role: "par_ref" })]));

    await userEvent.click(
      within(benchRows()[1]).getByRole("button", { name: "iot.calibration.connect.roleAction" }),
    );

    expect(rig.connectRole).toHaveBeenCalledWith("par_ref");
    expect(rig.connectRole).toHaveBeenCalledTimes(1);
  });

  it("names the instrument a connected row answered with, and offers to disconnect it", async () => {
    const rig = renderStep(
      stubRig([
        role({
          status: {
            kind: "connected",
            model: "kiprim-dc",
            reply: "KIPRIM,DC310S",
            acceptedByOperator: false,
          },
        }),
      ]),
    );

    const row = benchRows()[0];
    expect(within(row).getByText("iot.calibration.connect.roleConnected")).toBeInTheDocument();
    expect(within(row).getByText("kiprim-dc")).toBeInTheDocument();

    await userEvent.click(
      within(row).getByRole("button", { name: "iot.calibration.connect.disconnect" }),
    );

    expect(rig.disconnectRole).toHaveBeenCalledWith("lamp");
  });

  it("says what a mismatched port answered instead", () => {
    renderStep(
      stubRig([
        role({
          status: {
            kind: "mismatch",
            model: "micropython-par-reference",
            reply: "raw REPL; CTRL-B to exit",
          },
        }),
      ]),
    );

    expect(screen.getByText("iot.calibration.connect.roleMismatch")).toBeInTheDocument();
    expect(screen.getByText("raw REPL; CTRL-B to exit")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.roleAction" }),
    ).toBeInTheDocument();
  });

  it("offers to accept a unit of the right model that answered to another name", async () => {
    const rig = renderStep(
      stubRig([
        role({
          role: "par_ref",
          handshake: "Par_REF",
          status: {
            kind: "nameMismatch",
            model: "minipar-reference",
            reply: "MiniPAR,1.1,1.05 | NoName",
          },
        }),
      ]),
    );

    const row = benchRows()[0];
    expect(
      within(row).getByText("iot.calibration.connect.roleOtherName:minipar-reference:Par_REF"),
    ).toBeInTheDocument();
    expect(within(row).getByText("MiniPAR,1.1,1.05 | NoName")).toBeInTheDocument();

    await userEvent.click(
      within(row).getByRole("button", { name: "iot.calibration.connect.roleAccept" }),
    );

    expect(rig.acceptRole).toHaveBeenCalledWith("par_ref");
  });

  it("lets the operator release a unit held under another name instead", async () => {
    const rig = renderStep(
      stubRig([
        role({
          role: "par_ref",
          status: { kind: "nameMismatch", model: "minipar-reference", reply: "MiniPAR | NoName" },
        }),
      ]),
    );

    await userEvent.click(
      within(benchRows()[0]).getByRole("button", { name: "iot.calibration.connect.disconnect" }),
    );

    expect(rig.disconnectRole).toHaveBeenCalledWith("par_ref");
    expect(rig.acceptRole).not.toHaveBeenCalled();
  });

  it("says a connected unit was accepted for its role by hand", () => {
    renderStep(
      stubRig([
        role({
          role: "par_ref",
          status: {
            kind: "connected",
            model: "minipar-reference",
            reply: "MiniPAR | NoName",
            acceptedByOperator: true,
          },
        }),
      ]),
    );

    expect(screen.getByText("iot.calibration.connect.roleAccepted")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.connect.roleAccept")).toBeNull();
  });

  // Without the reply, a third-party unit that answers differently than expected cannot
  // be told apart from a dead port.
  it("says when nothing on the port identified itself, and what it answered", () => {
    renderStep(
      stubRig([
        role({
          status: {
            kind: "unrecognised",
            replies: ["DATALOGGER, 8 channel, 2.1", "error:unknown_command"],
          },
        }),
      ]),
    );

    expect(screen.getByText("iot.calibration.connect.roleUnrecognised")).toBeInTheDocument();
    expect(screen.getByText("DATALOGGER, 8 channel, 2.1")).toBeInTheDocument();
    expect(screen.getByText("error:unknown_command")).toBeInTheDocument();
  });

  it("offers to declare the instrument on a port nothing recognised, for that role alone", async () => {
    renderStep(
      stubRig([
        role({ role: "par_ref", handshake: "raw REPL" }),
        role({ status: { kind: "unrecognised", replies: ["RIGOL TECHNOLOGIES,DP832"] } }),
      ]),
    );

    expect(
      within(benchRows()[0]).queryByRole("button", { name: "iot.calibration.connect.roleDeclare" }),
    ).toBeNull();
    await userEvent.click(
      within(benchRows()[1]).getByRole("button", { name: "iot.calibration.connect.roleDeclare" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "iot.calibration.declare.title" });
    expect(within(dialog).getByText("iot.calibration.declare.description")).toBeInTheDocument();
  });

  describe("a saved declaration that did not answer", () => {
    const saved = createBenchInstrumentDeclaration();

    function renderUnanswered(declarations = [saved]) {
      renderStep(
        stubRig([
          role({
            handshake: "DP832",
            status: { kind: "declarationsUnanswered", declarations, replies: ["ERR"] },
          }),
        ]),
      );
      return within(benchRows()[0]);
    }

    it("says so with what the port answered, and what each choice does to the saved instrument", () => {
      const row = renderUnanswered();

      expect(
        row.getByText("iot.calibration.connect.roleDeclarationUnanswered"),
      ).toBeInTheDocument();
      expect(row.getByText("ERR")).toBeInTheDocument();
      expect(row.getByText("iot.calibration.connect.roleDeclarationSame")).toBeInTheDocument();
      expect(row.getByText("iot.calibration.connect.roleDeclarationOther")).toBeInTheDocument();
    });

    it("opens the saved declaration to edit when it is the same instrument", async () => {
      const row = renderUnanswered();

      await userEvent.click(
        row.getByRole("button", { name: "iot.calibration.connect.roleDeclarationEdit" }),
      );

      const dialog = await screen.findByRole("dialog", {
        name: "iot.calibration.declare.titleEdit",
      });
      expect(within(dialog).getByText("iot.calibration.declare.editing")).toBeInTheDocument();
      expect(
        within(dialog).getByRole("textbox", { name: "iot.calibration.declare.nameLabel" }),
      ).toHaveValue(saved.latestRevision.name);
    });

    it("opens an empty declaration when it is another instrument", async () => {
      const row = renderUnanswered();

      await userEvent.click(
        row.getByRole("button", { name: "iot.calibration.connect.roleDeclareAnother" }),
      );

      const dialog = await screen.findByRole("dialog", { name: "iot.calibration.declare.title" });
      expect(within(dialog).queryByText("iot.calibration.declare.editing")).toBeNull();
      expect(
        within(dialog).getByRole("textbox", { name: "iot.calibration.declare.nameLabel" }),
      ).toHaveValue("");
    });

    describe("when several are saved for the role", () => {
      const loadBase = createBenchInstrumentDeclaration();
      const load = {
        ...loadBase,
        latestRevision: {
          ...loadBase.latestRevision,
          name: "Rigol load",
          identityText: "RIGOL TECHNOLOGIES,DL3021,",
        },
      };

      it("says the port answered as none of them, and tells them apart by their identity text", () => {
        const row = renderUnanswered([saved, load]);

        expect(
          row.getByText("iot.calibration.connect.roleDeclarationsUnanswered"),
        ).toBeInTheDocument();
        expect(row.getByText("iot.calibration.connect.roleDeclarationsSame")).toBeInTheDocument();
        expect(row.getByText("iot.calibration.connect.roleDeclarationsOther")).toBeInTheDocument();
        expect(row.getByText(saved.latestRevision.identityText)).toBeInTheDocument();
        expect(row.getByText(load.latestRevision.identityText)).toBeInTheDocument();
      });

      it("opens the one the operator picks to edit, and an empty declaration for another", async () => {
        const row = renderUnanswered([saved, load]);
        const edits = row.getAllByRole("button", {
          name: "iot.calibration.connect.roleDeclarationEdit",
        });
        expect(edits).toHaveLength(2);

        await userEvent.click(edits[1]);

        const dialog = await screen.findByRole("dialog", {
          name: "iot.calibration.declare.titleEdit",
        });
        expect(
          within(dialog).getByRole("textbox", { name: "iot.calibration.declare.nameLabel" }),
        ).toHaveValue("Rigol load");

        await userEvent.click(within(dialog).getByRole("button", { name: "common.cancel" }));
        await userEvent.click(
          row.getByRole("button", { name: "iot.calibration.connect.roleDeclareAnother" }),
        );

        expect(
          within(
            await screen.findByRole("dialog", { name: "iot.calibration.declare.title" }),
          ).getByRole("textbox", { name: "iot.calibration.declare.nameLabel" }),
        ).toHaveValue("");
      });
    });
  });

  describe("a role that names a declared revision", () => {
    const NAMED = { revision: 2, name: "Rigol lamp supply", isLoading: false };

    it("names the revision the calibration expects when the port does not answer as it, and offers Retry, not Declare instrument", async () => {
      const rig = renderStep(
        stubRig([
          role({
            handshake: "DP832",
            named: NAMED,
            status: { kind: "namedUnanswered", replies: ["KEYSIGHT TECHNOLOGIES,E36312A"] },
          }),
        ]),
      );

      const row = benchRows()[0];
      expect(
        within(row).getByText("iot.calibration.connect.roleNamedUnanswered:Rigol lamp supply:2"),
      ).toBeInTheDocument();
      expect(within(row).getByText("KEYSIGHT TECHNOLOGIES,E36312A")).toBeInTheDocument();
      expect(
        within(row).queryByRole("button", { name: "iot.calibration.connect.roleDeclare" }),
      ).toBeNull();

      await userEvent.click(
        within(row).getByRole("button", { name: "iot.calibration.connect.roleRetry" }),
      );

      expect(rig.retryRole).toHaveBeenCalledWith("lamp");
    });

    it("says the named revision could not be read, still offering no Declare instrument", () => {
      renderStep(
        stubRig([
          role({
            handshake: "DP832",
            named: { revision: 2, isLoading: false },
            status: { kind: "namedUnanswered", replies: [] },
          }),
        ]),
      );

      const row = benchRows()[0];
      expect(
        within(row).getByText("iot.calibration.connect.roleNamedUnreadable:2"),
      ).toBeInTheDocument();
      expect(
        within(row).getByText("iot.calibration.connect.roleDeclarationSilent"),
      ).toBeInTheDocument();
      expect(
        within(row).queryByRole("button", { name: "iot.calibration.connect.roleDeclare" }),
      ).toBeNull();
    });

    it("holds Connect while the revision is still being read through the calibration", () => {
      renderStep(stubRig([role({ handshake: "DP832", named: { revision: 2, isLoading: true } })]));

      const row = benchRows()[0];
      expect(
        within(row).getByText("iot.calibration.connect.roleNamedLoading:2"),
      ).toBeInTheDocument();
      expect(
        within(row).getByRole("button", { name: "iot.calibration.connect.roleAction" }),
      ).toBeDisabled();
    });
  });

  it("says when a saved declaration's instrument sent nothing back at all", () => {
    renderStep(
      stubRig([
        role({
          handshake: "DP832",
          status: {
            kind: "declarationsUnanswered",
            declarations: [createBenchInstrumentDeclaration()],
            replies: [],
          },
        }),
      ]),
    );

    expect(screen.getByText("iot.calibration.connect.roleDeclarationSilent")).toBeInTheDocument();
  });

  // Another lab's declaration connects the same way, and the step says whose it is.
  it("names a connected declared instrument and the organization that owns it", () => {
    renderStep(
      stubRig([
        role({
          handshake: "DP832",
          status: {
            kind: "connected",
            model: "declared:6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
            reply: "RIGOL TECHNOLOGIES,DP832,DP8B123",
            acceptedByOperator: false,
            declaration: {
              id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
              revision: 1,
              name: "Rigol lamp supply",
              organizationId: OWNER_ID,
            },
          },
        }),
      ]),
    );

    const row = benchRows()[0];
    expect(within(row).getByText("Rigol lamp supply")).toBeInTheDocument();
    expect(within(row).getByText("Plant Physiology Lab")).toBeInTheDocument();
    expect(within(row).getByText(/iot.calibration.connect.roleDeclaredIn/)).toBeInTheDocument();
  });

  it("says when the organization that declared the instrument was deleted", () => {
    renderStep(
      stubRig([
        role({
          handshake: "DP832",
          status: {
            kind: "connected",
            model: "declared:6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
            reply: "RIGOL TECHNOLOGIES,DP832,DP8B123",
            acceptedByOperator: false,
            declaration: {
              id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
              revision: 1,
              name: "Rigol lamp supply",
              organizationId: null,
            },
          },
        }),
      ]),
    );

    const row = benchRows()[0];
    expect(
      within(row).getByText("iot.calibration.connect.roleDeclaredInDeleted"),
    ).toBeInTheDocument();
    expect(within(row).queryByText("organizations.picker.personal")).toBeNull();
  });

  // A bench outside the declaring lab is told its name by the calibration it runs.
  it("names the owner of a declared instrument the operator's organizations do not include", () => {
    renderStep(
      stubRig([
        role({
          handshake: "DP832",
          status: {
            kind: "connected",
            model: "declared:6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
            reply: "RIGOL TECHNOLOGIES,DP832,DP8B123",
            acceptedByOperator: false,
            declaration: {
              id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
              revision: 2,
              name: "Rigol lamp supply",
              organizationId: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b",
              organizationName: "Wageningen Plant Lab",
            },
          },
        }),
      ]),
    );

    expect(within(benchRows()[0]).getByText("Wageningen Plant Lab")).toBeInTheDocument();
  });

  it("says why a port could not be opened", () => {
    renderStep(stubRig([role({ status: { kind: "failed", message: "No port was selected" } })]));

    expect(screen.getByText("iot.calibration.connect.roleFailed")).toBeInTheDocument();
    expect(screen.getByText("No port was selected")).toBeInTheDocument();
  });

  // Being needed is the default and the list below names what is still missing, so only
  // the row that can be left out says anything about it.
  it("marks the row whose steps the run can skip, and says nothing on the ones it needs", () => {
    renderStep(stubRig([role({ role: "lamp" }), role({ role: "stray_ref", required: false })]));

    const rows = benchRows();
    expect(within(rows[0]).queryByText("iot.calibration.connect.roleOptional")).toBeNull();
    expect(within(rows[1]).getByText("iot.calibration.connect.roleOptional")).toBeInTheDocument();
  });

  it("names the required roles that still have to answer before the run can go on", () => {
    renderStep(
      stubRig([
        role({ role: "lamp" }),
        role({ role: "par_ref" }),
        role({ role: "stray_ref", required: false }),
      ]),
    );

    expect(screen.getByText("iot.calibration.connect.roleMissing")).toBeInTheDocument();
    expect(screen.getByText("lamp, par_ref")).toBeInTheDocument();
  });

  it("stops naming missing roles once every required one is connected", () => {
    renderStep(
      stubRig([
        role({
          role: "lamp",
          status: {
            kind: "connected",
            model: "kiprim-dc",
            reply: "KIPRIM,DC310S",
            acceptedByOperator: false,
          },
        }),
        role({ role: "stray_ref", required: false }),
      ]),
    );

    expect(screen.queryByText("iot.calibration.connect.roleMissing")).toBeNull();
  });

  it("disables every port button while one port is being opened", () => {
    renderStep(
      stubRig([
        role({ role: "lamp", status: { kind: "connecting" } }),
        role({
          role: "par_ref",
          status: {
            kind: "connected",
            model: "micropython-par-reference",
            reply: "raw REPL",
            acceptedByOperator: false,
          },
        }),
      ]),
    );

    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.roleConnecting" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.disconnect" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "iot.calibration.connect.action" })).toBeDisabled();
  });

  it("disables every port button in a browser that has no serial", () => {
    Reflect.deleteProperty(navigator, "serial");
    renderStep(stubRig([role()]));

    expect(
      screen.getByRole("button", { name: "iot.calibration.connect.roleAction" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "iot.calibration.connect.action" })).toBeDisabled();
  });

  // The device is one more port on the rig, so it gets the same card as every instrument.
  it("shows the device as a card of its own, with what answered on its port", () => {
    renderConnected({ kind: "unnamed" });

    expect(screen.getByText("iot.calibration.connect.deviceTitle")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.connect.connected")).toBeInTheDocument();
    expect(screen.getByText("1.03")).toBeInTheDocument();
    // The instrument beside it is still idle, so the device's is the only Disconnect.
    expect(
      screen.getAllByRole("button", { name: "iot.calibration.connect.disconnect" }),
    ).toHaveLength(1);
  });

  // Coefficients go to whatever answers the port, so the unit has to be the one the
  // session is for. Two units of a family on one bench is the ordinary case.
  describe("the unit that answered", () => {
    it("confirms the serial when it is this device's", () => {
      renderConnected({ kind: "match", serial: "A4:CF:12:AA:93:B0" });

      expect(screen.getByText("iot.calibration.connect.unitConfirmed")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
    });

    it("refuses a unit registered as another device, naming both serials", () => {
      const serials = { reported: "A4:CF:12:AA:93:B0", expected: "A4:CF:12:AA:93:B1" };
      renderConnected({ kind: "mismatch", ...serials }, { kind: "wrongUnit", ...serials });

      expect(screen.getByText("iot.calibration.connect.wrongUnit")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.unitConfirmed")).toBeNull();
    });

    // No run starts in a session opened only to write, so the run's wording would mislead.
    it("refuses another unit in a write's words in a session opened to write", () => {
      const serials = { reported: "A4:CF:12:AA:93:B0", expected: "A4:CF:12:AA:93:B1" };
      renderConnected({ kind: "mismatch", ...serials }, { kind: "wrongUnit", ...serials }, true);

      expect(screen.getByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
    });

    it("refuses a bench reference by name, with the way to its mark for who may remove it", () => {
      const marked = {
        kind: "benchReference",
        deviceId: "11111111-1111-4111-8111-111111111111",
        deviceSerial: "A4:CF:12:AA:93:B0",
      } as const;
      renderConnected({ kind: "reported", serial: "a4cf12aa93b0" }, { ...marked, mayUnmark: true });

      expect(
        screen.getByText("errors.reason.BENCH_REFERENCE:A4:CF:12:AA:93:B0"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "iot.devices.flashUnit.openDevice" }),
      ).toHaveAttribute("href", `/en-US/platform/devices/${marked.deviceId}`);
    });

    it("offers someone who may not edit a bench reference no way to its mark", () => {
      renderConnected(
        { kind: "reported", serial: "a4cf12aa93b0" },
        {
          kind: "benchReference",
          deviceId: "11111111-1111-4111-8111-111111111111",
          deviceSerial: "A4:CF:12:AA:93:B0",
          mayUnmark: false,
        },
      );

      expect(screen.queryByRole("link")).toBeNull();
    });

    // The unit named itself, and nothing on record can confirm or contradict it.
    it("warns that a unit cannot be checked against a registered serial that is not an address", () => {
      renderConnected({ kind: "uncomparable", serial: "A4:CF:12:6B:3E:01", expected: "MP-07" });

      expect(screen.getByText("iot.calibration.connect.uncomparableUnit")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.connect.unitNamed")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
    });

    // A MiniPAR or an Ambit that did not answer the serial read leaves nothing to compare, and
    // the row says so rather than letting silence read as a match.
    it("says when the unit on the port announced no serial", () => {
      renderConnected({ kind: "unnamed" });

      expect(screen.getByText("iot.calibration.connect.unnamedUnit")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.unitConfirmed")).toBeNull();
    });
  });
});
