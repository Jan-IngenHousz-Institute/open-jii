// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ read: vi.fn(), record: vi.fn() }));
vi.mock("../../modules/seeds/presentation/seeds-stock.functions.ts", () => ({
  getSeedStock: rpc.read,
  recordSeedStock: rpc.record,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

import { SeedStockPanel } from "./stock-panel.tsx";

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const packetId = "a8a1b457-de1d-4ec7-9918-37a15ff00732";
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  rpc.read.mockReset();
  rpc.record.mockReset();
  rpc.read.mockResolvedValue({
    id: packetId,
    code: "P-000001",
    unit: "grams",
    balance: null,
    movements: [],
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
});
async function render() {
  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedStockPanel, {
          packetId,
          queryScope: ["seeds", "member", "collection"],
          onChanged: async () => {},
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!button) throw new Error(`Missing button ${text}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}
async function fill(label: string, value: string) {
  const node = [...document.querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(label),
  );
  const input = node ? document.getElementById(node.htmlFor) : null;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement))
    throw new Error(`Missing input ${label}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
it("requires a reason and retains the exact uncertain submission across close and reopen", async () => {
  rpc.record
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockResolvedValue({ ok: true, packetId, movementId: "move" });
  await render();
  await click("Record stock");
  await fill("Amount received", "1.25");
  await submit();
  expect(rpc.record).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Enter a reason");
  await fill("Reason", "Opening stock");
  await submit();
  expect(document.body.textContent).toContain("result could not be confirmed");
  expect(document.querySelector("fieldset")?.disabled).toBe(true);
  expect(
    [
      ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "form input, form select, form textarea",
      ),
    ].every((control) => control.disabled),
  ).toBe(true);
  const first = rpc.record.mock.calls[0][0].data;
  expect(
    [...document.querySelectorAll<HTMLButtonElement>("form button")].every(
      (button) => !button.disabled,
    ),
  ).toBe(true);
  await click("Close");
  rpc.read.mockRejectedValue(new Error("Background refresh unavailable"));
  await act(async () => {
    await client.refetchQueries();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await click("Retry stock record");
  expect(document.querySelector("form")).not.toBeNull();
  await submit();
  expect(rpc.record).toHaveBeenCalledTimes(2);
  expect(rpc.record.mock.calls[1][0].data).toEqual(first);
  expect(document.body.textContent).toContain("Stock recorded.");
});

it("lets a researcher correct a definite refusal and refreshes the available balance", async () => {
  const packet = {
    id: packetId,
    code: "P-000001",
    unit: "grams",
    balance: "5",
    movements: [],
  };
  rpc.read.mockResolvedValueOnce(packet).mockResolvedValue({ ...packet, balance: "2" });
  rpc.record
    .mockResolvedValueOnce({
      ok: false,
      error: "Insufficient stock. Available: 2 grams.",
    })
    .mockResolvedValue({ ok: true, packetId, movementId: "move" });
  await render();
  await click("Record stock");
  const action = document.querySelector("select");
  if (!action) throw new Error("Action missing");
  await act(async () => {
    action.value = "withdrawal";
    action.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await fill("Amount taken out", "4");
  await fill("Reason", "Sowing");
  await submit();
  expect(document.querySelector("fieldset")?.disabled).toBe(false);
  expect(document.body.textContent).toContain("Available: 2 grams.");
  await fill("Amount taken out", "2");
  await submit();
  expect(rpc.record).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain("Stock recorded.");
});

it("retries an uncertain committed withdrawal after the current balance has changed", async () => {
  const packet = {
    id: packetId,
    code: "P-000001",
    unit: "grams",
    balance: "2.5",
    movements: [],
  };
  rpc.read.mockResolvedValue(packet);
  rpc.record
    .mockRejectedValueOnce(new Error("Lost commit response"))
    .mockResolvedValue({ ok: true, packetId, movementId: "move" });
  await render();
  await click("Record stock");
  const action = document.querySelector("select");
  if (!action) throw new Error("Action missing");
  await act(async () => {
    action.value = "withdrawal";
    action.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await fill("Amount taken out", "2");
  await fill("Reason", "Sowing");
  await submit();
  const first = rpc.record.mock.calls[0][0].data;
  rpc.read.mockResolvedValue({ ...packet, balance: "0.5" });
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["seeds"] });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  expect(document.body.textContent).toContain("Available: 0.5 grams");
  await submit();
  expect(rpc.record).toHaveBeenCalledTimes(2);
  expect(rpc.record.mock.calls[1][0].data).toEqual(first);
  expect(document.body.textContent).toContain("Stock recorded.");
});

it("recovers a reused command id without locking an unrepeatable edited payload", async () => {
  rpc.record
    .mockResolvedValueOnce({
      ok: false,
      code: "command_conflict",
      error: "A differently worded conflict",
    })
    .mockResolvedValue({ ok: true, packetId, movementId: "new" });
  await render();
  await click("Record stock");
  await fill("Amount received", "1");
  await fill("Reason", "Count");
  await submit();
  expect(document.querySelector("fieldset")?.disabled).toBe(false);
  expect(document.body.textContent).toContain("Check stock history");
  const prior = rpc.record.mock.calls[0][0].data.requestId;
  await fill("Amount received", "2");
  await fill("Reason", "A new checked record");
  await submit();
  expect(rpc.record.mock.calls[1][0].data.requestId).not.toBe(prior);
});
