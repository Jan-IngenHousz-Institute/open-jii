import {
  AutosaveStatusProvider,
  useReportAutosaveStatus,
} from "@/components/shared/autosave/autosave-status-context";
import {
  createCalibrationDefinition,
  createCalibrationDefinitionDetail,
  createCalibrationDefinitionSummary,
  createMyOrganization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useRouter } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { MyOrganization } from "@repo/api/domains/organization/organization.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationDuplicateAction } from "./calibration-duplicate-action";

const memberships = vi.hoisted(() => {
  const state: { current: MyOrganization[] | undefined } = { current: [] };
  return state;
});

// Whose organizations these are is the memberships hook's own business.
vi.mock("@/hooks/organization/useMyOrganizations/useMyOrganizations", () => ({
  useMyOrganizations: () => ({
    data: memberships.current,
    isPending: memberships.current === undefined,
  }),
}));

/** Stands in for the definition page holding an edit it has not saved. */
function UnsavedEdit() {
  useReportAutosaveStatus({ status: "dirty", error: null, hasUnsavedChanges: true });
  return null;
}

/** Stands in for the definition page while an edit taken back to the saved value is still saving. */
function SaveLanding() {
  useReportAutosaveStatus({ status: "saving", error: null, hasUnsavedChanges: false });
  return null;
}

const definition = createCalibrationDefinitionDetail({
  name: "PAR bench",
  family: "minipar",
  description: "Three light levels and darkness",
  minFirmwareVersion: "1.03",
  maxFirmwareVersion: "1.05",
  runCount: 4,
});

describe("CalibrationDuplicateAction", () => {
  // Five coupled artefacts carry over, or the copy is a blank the author retypes.
  it("creates a copy carrying the whole definition, under a free name", async () => {
    const created = createCalibrationDefinition({ name: "PAR bench (copy)" });
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ name: "PAR bench" })],
    });
    const spy = server.mount(contract.iot.createCalibrationDefinition, { body: created });

    render(<CalibrationDuplicateAction definition={definition} />);
    await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

    await waitFor(() => {
      expect(spy.body).toMatchObject({
        name: "PAR bench (copy)",
        family: "minipar",
        description: "Three light levels and darkness",
        captureProcedure: definition.captureProcedure,
        script: definition.script,
        outputSchema: definition.outputSchema,
        minFirmwareVersion: "1.03",
        maxFirmwareVersion: "1.05",
      });
    });

    const router = useRouter();
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/en-US/platform/calibrations/${created.id}`);
    });
  });

  it("makes the copy private, even of a public calibration", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    const spy = server.mount(contract.iot.createCalibrationDefinition, {
      body: createCalibrationDefinition({ visibility: "private" }),
    });

    render(<CalibrationDuplicateAction definition={{ ...definition, visibility: "public" }} />);
    await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

    await waitFor(() => {
      expect(spy.body).toMatchObject({ visibility: "private" });
    });
  });

  // One name is one calibration, so a second copy cannot reuse the first one's name.
  it("numbers the copy when the plain name is taken", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({ name: "PAR bench" }),
        createCalibrationDefinitionSummary({ name: "PAR bench (copy)" }),
      ],
    });
    const spy = server.mount(contract.iot.createCalibrationDefinition, {
      body: createCalibrationDefinition(),
    });

    render(<CalibrationDuplicateAction definition={definition} />);
    await screen.findByRole("button", { name: /duplicate/i });
    await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

    await waitFor(() => {
      expect(spy.body).toMatchObject({ name: "PAR bench (copy) 2" });
    });
  });

  // The button sits on every definition page; the list is only worth fetching to name a copy.
  it("fetches the names in use only when asked to copy", async () => {
    const list = server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    server.mount(contract.iot.createCalibrationDefinition, {
      body: createCalibrationDefinition(),
    });

    render(<CalibrationDuplicateAction definition={definition} />);
    await screen.findByRole("button", { name: /duplicate/i });
    expect(list.called).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

    await waitFor(() => {
      expect(list.called).toBe(true);
    });
  });

  // Naming the copy waits on the list, and a click in that wait would make a second copy.
  it("makes one copy when clicked again while it names the copy", async () => {
    let release: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.mount(contract.iot.listCalibrationDefinitions, { body: [], unblock: inFlight });
    const create = server.mount(contract.iot.createCalibrationDefinition, {
      body: createCalibrationDefinition(),
    });
    const user = userEvent.setup();

    render(<CalibrationDuplicateAction definition={definition} />);
    const button = screen.getByRole("button", { name: /duplicate/i });
    await user.click(button);

    expect(button).toBeDisabled();
    await user.click(button);

    release();
    await waitFor(() => {
      expect(create.called).toBe(true);
    });
    expect(create.callCount).toBe(1);
  });

  // The copy is made from what is saved, so an edit still waiting on autosave would be lost.
  it("says what failed when the copy is refused", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    server.mount(contract.iot.createCalibrationDefinition, {
      status: 403,
      body: { code: "FORBIDDEN", message: "You may not create calibrations" },
    });
    render(<CalibrationDuplicateAction definition={createCalibrationDefinitionDetail()} />);

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.detail.duplicate" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({
        title: "iot.calibration.detail.duplicateError",
        description: "You may not create calibrations",
        variant: "destructive",
      });
    });
  });

  it("waits for an unsaved edit before it can copy", () => {
    render(
      <AutosaveStatusProvider>
        <UnsavedEdit />
        <CalibrationDuplicateAction definition={definition} />
      </AutosaveStatusProvider>,
    );

    expect(screen.getByRole("button", { name: /duplicate/i })).toBeDisabled();
  });

  describe("a rig that names declared instruments", () => {
    const LAB_ID = "5b1d7c2e-3f4a-4b6c-8d9e-0f1a2b3c4d5e";
    const DECLARATION = { id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201", revision: 3 };
    const declaredDefinition = createCalibrationDefinitionDetail({
      name: "Lamp bench",
      organizationId: LAB_ID,
      captureProcedure: {
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: "DP832", declaration: DECLARATION },
        ],
        steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
      },
    });

    function memberOf(organizations: MyOrganization[]) {
      memberships.current = organizations;
      server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
      return server.mount(contract.iot.createCalibrationDefinition, {
        body: createCalibrationDefinition(),
      });
    }

    afterEach(() => {
      memberships.current = [];
    });

    it("copies into the calibration's organization for a member, keeping the declared revisions", async () => {
      const spy = memberOf([createMyOrganization({ id: LAB_ID, name: "Photosynthesis Lab" })]);

      render(<CalibrationDuplicateAction definition={declaredDefinition} />);
      await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

      await waitFor(() => {
        expect(spy.body).toMatchObject({
          organizationId: LAB_ID,
          captureProcedure: declaredDefinition.captureProcedure,
        });
      });
      expect(toast).not.toHaveBeenCalled();
    });

    it("drops the declarations for someone outside the organization, keeps each handshake, and says so", async () => {
      const spy = memberOf([createMyOrganization({ isPersonal: true })]);

      render(<CalibrationDuplicateAction definition={declaredDefinition} />);
      await userEvent.click(screen.getByRole("button", { name: /duplicate/i }));

      await waitFor(() => {
        expect(spy.called).toBe(true);
      });
      expect(spy.body).not.toHaveProperty("organizationId");
      expect(spy.body).toMatchObject({
        captureProcedure: { instruments: [{ role: "dut" }, { role: "lamp", handshake: "DP832" }] },
      });
      expect(spy.body).not.toHaveProperty("captureProcedure.instruments.1.declaration");
      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith({
          description: "iot.calibration.detail.duplicateWithoutDeclarations",
        });
      });
    });

    it("waits for the caller's memberships before it can copy", () => {
      memberships.current = undefined;

      render(<CalibrationDuplicateAction definition={declaredDefinition} />);

      expect(screen.getByRole("button", { name: /duplicate/i })).toBeDisabled();
    });
  });

  // The save still landing changes what is saved, so the copy would miss what comes of it.
  it("waits for a save that is still landing", () => {
    render(
      <AutosaveStatusProvider>
        <SaveLanding />
        <CalibrationDuplicateAction definition={definition} />
      </AutosaveStatusProvider>,
    );

    expect(screen.getByRole("button", { name: /duplicate/i })).toBeDisabled();
  });
});
