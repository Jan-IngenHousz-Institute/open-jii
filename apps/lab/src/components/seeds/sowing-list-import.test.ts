// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SowingListPreviewRow } from "../../modules/seeds/core/models/sowing-list.ts";
import {
  confirmSeedSowingList,
  previewSeedSowingList,
} from "../../modules/seeds/presentation/seeds-sowing-list.functions.ts";
import { SeedSowingListImport } from "./sowing-list-import.tsx";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../modules/seeds/presentation/seeds-sowing-list.functions.ts", () => ({
  previewSeedSowingList: vi.fn(),
  confirmSeedSowingList: vi.fn(),
}));
vi.mock("../data-table.tsx", () => ({
  DataTable: ({ data }: { data: SowingListPreviewRow[] }) => h("div", null, JSON.stringify(data)),
}));
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const changed = vi.fn(async () => {});
const csv = "plot_identifier,replicate,lot_code,amount\n001,01,L-1,1\n";
const row = {
  id: "2",
  row: 2,
  identifier: "001",
  replicate: "01",
  lotCode: "L-1",
  packetCode: "P-1",
  amount: "1",
  unit: "seeds",
  errors: [],
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  vi.mocked(previewSeedSowingList).mockResolvedValue({
    rows: [row],
    canConfirm: true,
    alreadyImported: false,
  });
  vi.mocked(confirmSeedSowingList).mockResolvedValue({
    sowingIds: ["one"],
    movementIds: ["movement"],
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.resetAllMocks();
});
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`Missing ${text}`);
  await act(async () => {
    button.click();
    await new Promise((r) => setTimeout(r, 5));
  });
}
async function open() {
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedSowingListImport, {
          trialId: "00000000-0000-4000-8000-000000000001",
          onChanged: changed,
        }),
      ),
    ),
  );
  await click("Import sowing list");
}
async function upload(text = csv) {
  const file = new File([text], "sowing.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  const input = document.getElementById("sowing-list-file");
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing file input");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 5));
  });
}
function confirmButton() {
  const b = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "Confirm all sowings",
  );
  if (!b) throw new Error("Missing confirm");
  return b;
}
it("requires a ready preview, retains the exact upload after a lost response and refreshes once on success", async () => {
  await open();
  expect(confirmButton().disabled).toBe(true);
  await upload();
  expect(confirmButton().disabled).toBe(true);
  await click("Preview list");
  expect(confirmButton().disabled).toBe(false);
  vi.mocked(confirmSeedSowingList).mockRejectedValueOnce(new Error("Response lost"));
  await click("Confirm all sowings");
  expect(document.body.textContent).toContain("Response lost");
  expect(changed).not.toHaveBeenCalled();
  await click("Confirm all sowings");
  expect(vi.mocked(confirmSeedSowingList).mock.calls[0]).toEqual(
    vi.mocked(confirmSeedSowingList).mock.calls[1],
  );
  expect(vi.mocked(confirmSeedSowingList).mock.calls[0][0]).toMatchObject({
    data: { csv },
  });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("Imported 1 sowings");
  await click("Close");
  await click("Import sowing list");
  expect(confirmButton().disabled).toBe(true);
});
it("invalidates preview on date/file changes and blocks errors or an already imported list", async () => {
  await open();
  await upload();
  await click("Preview list");
  const date = document.getElementById("sowing-list-date");
  if (!(date instanceof HTMLInputElement)) throw new Error("Missing date");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      date,
      "2027-01-01",
    );
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(confirmButton().disabled).toBe(true);
  vi.mocked(previewSeedSowingList).mockResolvedValueOnce({
    rows: [{ ...row, errors: ["Too little seed"] }],
    canConfirm: false,
    alreadyImported: false,
  });
  await click("Preview list");
  expect(confirmButton().disabled).toBe(true);
  expect(document.body.textContent).toContain("Too little seed");
  await upload(`${csv}002,01,L-1,1\n`);
  expect(confirmButton().disabled).toBe(true);
  vi.mocked(previewSeedSowingList).mockResolvedValueOnce({
    rows: [],
    canConfirm: false,
    alreadyImported: true,
  });
  await click("Preview list");
  expect(document.body.textContent).toContain("already imported");
  expect(confirmSeedSowingList).not.toHaveBeenCalled();
});
it("locks native controls while confirmation is pending and rejects an oversized file before RPC", async () => {
  await open();
  await upload("x".repeat(200001));
  expect(document.body.textContent).toContain("at most 200 KB");
  expect(previewSeedSowingList).not.toHaveBeenCalled();
  await upload();
  await click("Preview list");
  let release: ((value: { sowingIds: string[]; movementIds: string[] }) => void) | undefined;
  vi.mocked(confirmSeedSowingList).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await click("Confirm all sowings");
  expect(document.querySelector<HTMLInputElement>("#sowing-list-date")?.disabled).toBe(true);
  expect(document.querySelector<HTMLInputElement>("#sowing-list-file")?.disabled).toBe(true);
  await act(async () => {
    release?.({ sowingIds: ["one"], movementIds: ["movement"] });
    await new Promise((r) => setTimeout(r, 5));
  });
  expect(changed).toHaveBeenCalledOnce();
});
