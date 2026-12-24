import { createCalibrationDefinitionDetail, createCapabilities } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import CalibrationDefinitionLayout from "./layout";

vi.mock("@/components/calibrations/calibration-layout-content", () => ({
  CalibrationLayoutContent: ({ actions }: { actions: React.ReactNode }) => <div>{actions}</div>,
}));

vi.mock("@/components/navigation/site-header/platform-header-context", () => ({
  PlatformHeaderDetail: () => null,
}));

function renderLayout(overrides: Partial<CalibrationDefinitionDetail>) {
  const definition = createCalibrationDefinitionDetail({ name: "PAR bench", ...overrides });
  vi.mocked(useParams).mockReturnValue({ locale: "en-US", definitionId: definition.id });
  server.mount(contract.iot.getCalibrationDefinition, { body: definition });

  render(
    <CalibrationDefinitionLayout>
      <p>tab</p>
    </CalibrationDefinitionLayout>,
  );
}

describe("CalibrationDefinitionLayout", () => {
  it("offers Release beside Duplicate for a draft the caller can edit", async () => {
    renderLayout({ isDraft: true });

    expect(
      await screen.findByRole("button", { name: "iot.calibration.detail.release" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /iot\.calibration\.detail\.duplicate/ }),
    ).toBeInTheDocument();
  });

  it("offers New version and no Release once the calibration is released", async () => {
    renderLayout({ isDraft: false, releasedAt: "2026-12-20T10:00:00.000Z" });

    expect(
      await screen.findByRole("button", { name: "iot.calibration.detail.newVersion" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.detail.release" })).toBeNull();
  });

  it("offers no Release to someone who cannot edit the draft", async () => {
    renderLayout({
      isDraft: true,
      capabilities: createCapabilities({ canUpdate: false, canManage: false }),
    });

    await screen.findByRole("button", { name: /iot\.calibration\.detail\.duplicate/ });
    expect(screen.queryByRole("button", { name: "iot.calibration.detail.release" })).toBeNull();
  });

  it("offers New version only on a released calibration the caller can edit", async () => {
    renderLayout({
      isDraft: false,
      capabilities: createCapabilities({ canUpdate: false, canManage: false }),
    });

    await screen.findByRole("button", { name: /iot\.calibration\.detail\.duplicate/ });
    expect(screen.queryByRole("button", { name: "iot.calibration.detail.newVersion" })).toBeNull();
  });

  it("offers no New version while the next version is a draft", async () => {
    renderLayout({ isDraft: true, version: 2, latestReleasedVersion: 1 });

    await screen.findByRole("button", { name: "iot.calibration.detail.release" });
    expect(screen.queryByRole("button", { name: "iot.calibration.detail.newVersion" })).toBeNull();
  });

  it("opens the next version as a draft", async () => {
    const draftSpy = server.mount(contract.iot.createCalibrationDraft, {
      body: createCalibrationDefinitionDetail({ version: 2 }),
    });
    renderLayout({ isDraft: false });

    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.detail.newVersion" }),
    );

    await waitFor(() => {
      expect(draftSpy.called).toBe(true);
    });
    expect(toast).toHaveBeenCalledWith({ title: "iot.calibration.detail.newVersionSuccess:2" });
  });
});
