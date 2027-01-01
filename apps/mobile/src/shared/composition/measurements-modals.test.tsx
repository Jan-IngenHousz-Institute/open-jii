import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";

import { MeasurementsModals } from "./measurements-modals";

const phone = vi.hoisted(() => ({
  stored: new Map<string, unknown>(),
  exported: vi.fn<(data: unknown, title: string) => Promise<void>>(),
  save: undefined as ((text: string) => Promise<void>) | undefined,
}));

vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("sonner-native", () => ({ toast: { error: vi.fn() } }));
vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurement: (id: string) => Promise.resolve(phone.stored.get(id) ?? null),
  isUnsynced: () => true,
}));
vi.mock("~/features/recent-measurements/hooks/use-measurements", () => ({
  useMeasurements: () => ({ uploadOne: vi.fn() }),
}));
vi.mock("~/features/recent-measurements/services/export-measurements", () => ({
  createUnsavedMeasurementsExport:
    ([data]: unknown[], title: string) =>
    () =>
      phone.exported(data, title),
}));
vi.mock("~/features/recent-measurements/components/measurement-macro-preview", () => ({
  MeasurementMacroPreview: () => null,
}));
vi.mock("~/shared/ui/sheet", () => ({
  Sheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("~/shared/ui/measurement/comment-modal", () => ({
  CommentModal: ({ onSave }: { onSave: (text: string) => Promise<void> }) => {
    phone.save = onSave;
    return null;
  },
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
}));

const withNote = (text: string): StoredMeasurement => ({
  id: "m1",
  status: "failed",
  data: {
    topic: "experiment/data_ingest/v1/exp-1/mobile/1/phone",
    measurementResult: { annotations: [{ type: "comment", content: { text } }] },
    metadata: { experimentName: "E", protocolName: "P", timestamp: "2026-01-01T10:00:00Z" },
  },
});

beforeEach(() => {
  phone.exported.mockReset().mockResolvedValue(undefined);
  phone.stored = new Map([["m1", withNote("old")]]);
});

describe("the sheet of a reading that was not uploaded", () => {
  it("exports the note that was just saved in it", async () => {
    render(
      <MeasurementsModals
        state={{ kind: "questions", measurement: withNote("old"), failureReason: "Rejected" }}
        onClose={vi.fn()}
        onSaveComment={(m, text) => {
          phone.stored.set(m.id, withNote(text));
          return Promise.resolve();
        }}
      />,
    );

    await act(() => phone.save?.("new"));
    fireEvent.press(screen.getByText("recentMeasurements:failedPanel.export"));

    await vi.waitFor(() => expect(phone.exported).toHaveBeenCalledOnce());
    expect(phone.exported).toHaveBeenCalledWith(withNote("new").data, expect.any(String));
  });
});
