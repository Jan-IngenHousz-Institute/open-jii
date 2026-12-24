import { orpc } from "@/lib/orpc";
import {
  createCalibrationDefinitionDetail,
  createCalibrationDefinitionVersion,
  createIotDevice,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationRunContent } from "./calibration-run-content";

const definition = createCalibrationDefinitionDetail({ name: "PAR bench", family: "minipar" });

const DEFINITION_KEY = orpc.iot.getCalibrationDefinition.queryKey({
  input: { definitionId: definition.id },
});

const devices = [
  createIotDevice({ name: "Bench MiniPAR", deviceType: "minipar" }),
  createIotDevice({ name: "Field Ambit", deviceType: "ambit" }),
];

describe("CalibrationRunContent", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ locale: "en-US", definitionId: definition.id });
    server.mount(contract.iot.getCalibrationDefinition, { body: definition });
    server.mount(contract.iot.listIotDevices, { body: devices });
  });

  // The unit announces itself when the port opens. Being asked to name it first was both a
  // step and a way to record a run against hardware that was never on the bench.
  it("opens on connect rather than asking which device this is", async () => {
    render(<CalibrationRunContent />);

    expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
    expect(screen.queryByText("Bench MiniPAR")).toBeNull();
    expect(screen.queryByText("Field Ambit")).toBeNull();
  });

  it("carries the procedure in, so nothing is chosen twice", async () => {
    render(<CalibrationRunContent />);

    await screen.findByText("iot.calibration.connect.hint");
    expect(screen.queryByText("iot.calibration.choose.hint")).toBeNull();
  });

  describe("which version runs", () => {
    function mountVersionRoute() {
      return server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: createCalibrationDefinitionVersion({ definitionId: definition.id, version: 1 }),
      });
    }

    it("runs a draft that was never released without asking", async () => {
      const versionSpy = mountVersionRoute();
      render(<CalibrationRunContent />);

      await screen.findByText("iot.calibration.connect.hint");
      expect(screen.queryByText("iot.calibration.trial.chooseTitle")).toBeNull();
      expect(versionSpy.called).toBe(false);
    });

    it("keeps trying the draft it opened on once that draft is released", async () => {
      const versionSpy = mountVersionRoute();
      const queryClient = createTestQueryClient();
      render(<CalibrationRunContent />, { queryClient });
      await screen.findByText("iot.calibration.connect.hint");

      server.mount(contract.iot.getCalibrationDefinition, {
        body: { ...definition, isDraft: false, latestReleasedVersion: 1 },
      });
      await act(() => queryClient.invalidateQueries());

      expect(await screen.findByText("iot.calibration.connect.draftReleased")).toBeInTheDocument();
      expect(versionSpy.called).toBe(false);
    });

    describe("when the page before left an older copy behind", () => {
      function renderOver(cached: CalibrationDefinitionDetail) {
        const queryClient = createTestQueryClient();
        queryClient.setQueryDefaults(DEFINITION_KEY, { staleTime: Infinity, gcTime: Infinity });
        queryClient.setQueryData(DEFINITION_KEY, cached);
        render(<CalibrationRunContent />, { queryClient });
      }

      it("asks which to run when a draft was opened since", async () => {
        server.mount(contract.iot.getCalibrationDefinition, {
          body: { ...definition, version: 2, isDraft: true, latestReleasedVersion: 1 },
        });
        const versionSpy = mountVersionRoute();
        renderOver({ ...definition, isDraft: false, latestReleasedVersion: 1 });

        expect(screen.queryByText("iot.calibration.connect.hint")).toBeNull();
        expect(await screen.findByText("iot.calibration.trial.chooseTitle")).toBeInTheDocument();
        expect(versionSpy.called).toBe(false);
      });

      it("runs the released version when the draft was released since", async () => {
        server.mount(contract.iot.getCalibrationDefinition, {
          body: { ...definition, isDraft: false, latestReleasedVersion: 1 },
        });
        const versionSpy = mountVersionRoute();
        renderOver(definition);

        expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.connect.draftReleased")).toBeNull();
        await waitFor(() => {
          expect(versionSpy.called).toBe(true);
        });
      });
    });

    it("keeps the bench when the page fails to ask again later", async () => {
      const queryClient = createTestQueryClient();
      render(<CalibrationRunContent />, { queryClient });
      await screen.findByText("iot.calibration.connect.hint");

      server.mount(contract.iot.getCalibrationDefinition, { status: 503 });
      await act(() => queryClient.invalidateQueries());

      expect(screen.getByText("iot.calibration.connect.hint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.loadError")).toBeNull();
    });

    it("runs a released calibration through the version route without asking", async () => {
      server.mount(contract.iot.getCalibrationDefinition, {
        body: { ...definition, isDraft: false, latestReleasedVersion: 1 },
      });
      const versionSpy = mountVersionRoute();
      render(<CalibrationRunContent />);

      await screen.findByText("iot.calibration.connect.hint");
      expect(screen.queryByText("iot.calibration.trial.chooseTitle")).toBeNull();
      await waitFor(() => {
        expect(versionSpy.called).toBe(true);
      });
    });

    describe("while version 2 is a draft over version 1", () => {
      beforeEach(() => {
        server.mount(contract.iot.getCalibrationDefinition, {
          body: { ...definition, version: 2, isDraft: true, latestReleasedVersion: 1 },
        });
      });

      it("asks whether to try the draft or calibrate with a released version", async () => {
        render(<CalibrationRunContent />);

        expect(await screen.findByText("iot.calibration.trial.chooseTitle")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.trial.draftOption:2")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.trial.releasedOptionHint:1")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(screen.queryByText("iot.calibration.connect.hint")).toBeNull();
      });

      it("tries the draft as a test run, which never asks the version route", async () => {
        const versionSpy = mountVersionRoute();
        render(<CalibrationRunContent />);

        await userEvent.click(
          await screen.findByRole("radio", { name: /iot\.calibration\.trial\.draftOption/ }),
        );
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

        expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
        expect(versionSpy.called).toBe(false);
      });

      it("calibrates with the released version that fits, through the version route", async () => {
        const versionSpy = mountVersionRoute();
        render(<CalibrationRunContent />);

        await userEvent.click(
          await screen.findByRole("radio", { name: /iot\.calibration\.trial\.releasedOption/ }),
        );
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

        expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
        await waitFor(() => {
          expect(versionSpy.called).toBe(true);
        });
      });
    });
  });
});
