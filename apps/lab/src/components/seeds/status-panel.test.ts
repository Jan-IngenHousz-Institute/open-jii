// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DataTable } from "../data-table.tsx";
import { SeedCollectionDefaultsPanel, SeedStatusPanel } from "./status-panel.tsx";

const rpc = vi.hoisted(() => ({
  lot: vi.fn(),
  lifecycle: vi.fn(),
  threshold: vi.fn(),
  lists: vi.fn(),
  settings: vi.fn(),
  defaults: vi.fn(),
}));
vi.mock("../../modules/seeds/presentation/seeds-status.functions.ts", () => ({
  getSeedLotStatus: rpc.lot,
  setSeedLotLifecycle: rpc.lifecycle,
  setSeedLotThreshold: rpc.threshold,
  getSeedStatusSettings: rpc.settings,
  getSeedLotStatuses: rpc.lists,
  setSeedDefaultThresholds: rpc.defaults,
}));
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpc.lot.mockResolvedValue({
    id: "11111111-1111-4111-8111-111111111111",
    code: "LOT-00001",
    lifecycle: "quarantined",
    thresholdOverride: null,
    unit: "grams",
    balance: "0.3",
    attention: "low",
    threshold: "0.5",
    thresholdSource: "collection",
    thresholdEditable: true,
    unknownReason: null,
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.resetAllMocks();
});
it("shows derived low stock independently of the editable saved lifecycle", async () => {
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedStatusPanel, {
          lotId: "11111111-1111-4111-8111-111111111111",
          queryScope: ["seeds", "collection", "pilot"],
          onChanged: async () => {},
        }),
      ),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
  expect(host.textContent).toContain("Low stock");
  expect(host.textContent).toContain("0.3 grams");
  expect(host.textContent).toContain("Collection default");
  const lifecycle = host.querySelector("select");
  expect(lifecycle?.value).toBe("quarantined");
  expect([...(lifecycle?.options ?? [])].map((option) => option.value)).toEqual([
    "active",
    "discarded",
    "quarantined",
  ]);
});

function fill(label: string, value: string) {
  const node = [...host.querySelectorAll("label")].find((item) => item.textContent === label);
  const input =
    node &&
    host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(node.htmlFor)}`);
  if (!input) throw new Error(`Missing ${label}`);
  const setter = Object.getOwnPropertyDescriptor(
    input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
it("retries an uncertain change with unchanged details and the same command id", async () => {
  rpc.lifecycle.mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValue({});
  const onChanged = vi.fn(async () => {});
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedStatusPanel, {
          lotId: "11111111-1111-4111-8111-111111111111",
          queryScope: ["seeds", "collection", "pilot"],
          onChanged,
        }),
      ),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
  const form = host.querySelector("form");
  await act(async () => {
    fill("Reason", "Inspect before use");
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(rpc.lifecycle).toHaveBeenCalledTimes(1);
  expect(form?.querySelector("fieldset")?.disabled).toBe(true);
  expect(host.textContent).toContain("Retry same change");
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(rpc.lifecycle).toHaveBeenCalledTimes(2);
  expect(rpc.lifecycle.mock.calls[1]).toEqual(rpc.lifecycle.mock.calls[0]);
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(form?.querySelector("fieldset")?.disabled).toBe(false);
});

it("keeps unknown mixed-unit status visible and refuses a threshold editor", async () => {
  rpc.lot.mockResolvedValue({
    id: "11111111-1111-4111-8111-111111111111",
    code: "LOT-00001",
    lifecycle: "active",
    thresholdOverride: "0.5",
    unit: null,
    balance: null,
    attention: "unknown",
    threshold: null,
    thresholdSource: "none",
    thresholdEditable: false,
    unknownReason: "mixed_units",
  });
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedStatusPanel, {
          lotId: "11111111-1111-4111-8111-111111111111",
          queryScope: ["seeds", "collection", "pilot"],
          onChanged: async () => {},
        }),
      ),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
  expect(host.textContent).toContain("Stock unknown");
  expect(host.textContent).toContain("different units");
  expect(host.querySelectorAll("form")).toHaveLength(1);
  expect(host.querySelector("input")).toBeNull();
});
it("shows collection defaults read-only for a member and validates each unit before sending an admin change", async () => {
  rpc.settings.mockResolvedValue({
    grams: "0.125",
    seeds: "4",
    canEditDefaults: false,
  });
  const render = async () => {
    await act(async () =>
      root.render(
        h(
          QueryClientProvider,
          { client },
          h(SeedCollectionDefaultsPanel, {
            queryScope: ["seeds", "collection", "pilot"],
            onChanged: async () => {},
          }),
        ),
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  };
  await render();
  expect(host.textContent).toContain("Grams: 0.125");
  expect(host.querySelector("form")).toBeNull();
  rpc.settings.mockResolvedValue({
    grams: "0.125",
    seeds: "4",
    canEditDefaults: true,
  });
  await act(async () => {
    await client.invalidateQueries();
  });
  await render();
  await act(async () => {
    fill("Grams threshold (optional)", "0.375");
    fill("Seeds threshold (optional, whole numbers)", "1.5");
    fill("Reason", "New collection reserve");
  });
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(rpc.defaults).not.toHaveBeenCalled();
  expect(host.querySelector("fieldset")?.disabled).toBe(false);
  await act(async () => {
    fill("Seeds threshold (optional, whole numbers)", "2");
  });
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(rpc.defaults).toHaveBeenCalledWith({
    data: expect.objectContaining({
      grams: "0.375",
      seeds: "2",
      reason: "New collection reserve",
    }),
  });
});

it("maps a status-loader authorization failure to the login redirect", async () => {
  rpc.lists.mockRejectedValue(new Error("Unauthorized"));
  const { seedLotStatusesQuery } =
    await import("../../modules/seeds/presentation/seeds-status-query.ts");
  await expect(
    client.fetchQuery(seedLotStatusesQuery(["seeds", "member", "collection"])),
  ).rejects.toMatchObject({ options: { to: "/login" } });
});

it("does not offer numeric sorting for a stock column that spans independent units", async () => {
  await act(async () =>
    root.render(
      h(DataTable<{ id: string; amount: string }>, {
        label: "Seed stock",
        data: [{ id: "lot", amount: "10" }],
        columns: [
          {
            id: "stock",
            label: "Stock",
            value: (row: { id: string; amount: string }) => row.amount,
            sortable: false,
          },
        ],
      }),
    ),
  );
  const header = [...host.querySelectorAll("thead button")].find((button) =>
    button.textContent?.includes("Stock"),
  );
  expect(header).toBeUndefined();
  expect(host.querySelector("thead")?.textContent).toContain("Stock");
});
