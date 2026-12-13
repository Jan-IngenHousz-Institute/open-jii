// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  minimalMetadataFields,
  seedMetadataFields,
} from "../../modules/seeds/core/models/metadata.ts";
import {
  getSeedMetadataHistory,
  getSeedMetadataPreview,
  prepareSeedMetadata,
} from "../../modules/seeds/presentation/seeds-metadata.functions.ts";
import { SeedMetadataDownload, SeedMetadataHistory } from "./trial-metadata.tsx";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../modules/seeds/presentation/seeds-metadata.functions.ts", () => ({
  getSeedMetadataHistory: vi.fn(),
  getSeedMetadataPreview: vi.fn(),
  prepareSeedMetadata: vi.fn(),
}));
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const props = {
  trialId: "00000000-0000-4000-8000-000000000001",
  queryScope: ["seeds", "fixture-user", "opaque-fixture-scope"] as const,
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  vi.mocked(getSeedMetadataPreview).mockResolvedValue({
    rows: [{ plot_id: "001", lot_code: "L-001", sowing_state: "confirmed" }],
    excluded: [
      {
        identifier: "003",
        reason:
          "Plot reused across sowings; openJII can’t tell which readings belong to which lot.",
      },
    ],
  });
  vi.mocked(getSeedMetadataHistory).mockResolvedValue({
    rows: [],
    nextCursor: null,
  });
  vi.mocked(prepareSeedMetadata).mockResolvedValue({
    data: btoa("synthetic bytes"),
    filename: "seed-trial-metadata.xlsx",
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(h(QueryClientProvider, { client }, node));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}
async function click(name: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent === name,
  );
  if (!button) throw new Error(`Missing button ${name}`);
  await act(async () => {
    button.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}
it("defaults to public minimum, exposes exclusions and prepares only the chosen fields", async () => {
  await render(h(SeedMetadataDownload, props));
  await click("Download metadata");
  expect(document.body.textContent).toContain("reused across sowings");
  expect(document.body.textContent).toContain("does not remove older metadata");
  expect(document.querySelectorAll('[role="checkbox"][data-state="checked"]')).toHaveLength(3);
  await click("Download 1 row");
  expect(prepareSeedMetadata).toHaveBeenCalledWith({
    data: {
      requestId: expect.any(String),
      trialId: props.trialId,
      fields: minimalMetadataFields,
    },
  });
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("Browser delivery is not confirmed");
  await click("Full fields · private experiment");
  expect(document.querySelectorAll('[role="checkbox"][data-state="checked"]')).toHaveLength(
    seedMetadataFields.length,
  );
});
it("prevents empty exports and retains all exclusion identifiers", async () => {
  vi.mocked(getSeedMetadataPreview).mockResolvedValue({
    rows: [],
    excluded: [{ identifier: " 001 ", reason: "No confirmed sowing." }],
  });
  await render(h(SeedMetadataDownload, props));
  await click("Download metadata");
  const button = Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent === "Download 0 rows",
  );
  expect(button?.disabled).toBe(true);
  expect(document.body.textContent).toContain(" 001 ");
  expect(prepareSeedMetadata).not.toHaveBeenCalled();
});
it("shows server errors without a false preparation notice and keeps the modal open", async () => {
  vi.mocked(prepareSeedMetadata).mockRejectedValue(new Error("Seeds are unavailable"));
  await render(h(SeedMetadataDownload, props));
  await click("Download metadata");
  await click("Download 1 row");
  expect(document.body.textContent).toContain("Seeds are unavailable");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
});
it("lists prepared UTC, current author and fields without a stored-file action", async () => {
  vi.mocked(getSeedMetadataHistory).mockResolvedValue({
    rows: [
      {
        id: "fixture",
        createdAt: new Date("2026-11-13T02:00:00Z"),
        author: "Former account",
        fields: minimalMetadataFields,
      },
    ],
    nextCursor: null,
  });
  await render(h(SeedMetadataHistory, props));
  expect(host.textContent).toContain("2026-11-13 02:00:00");
  expect(host.textContent).toContain("Former account");
  expect(host.textContent).toContain("plot_id, lot_code, sowing_state");
  expect(host.querySelector("a[download]")).toBeNull();
});
