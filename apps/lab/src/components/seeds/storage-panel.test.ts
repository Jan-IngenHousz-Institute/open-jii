// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({
  read: vi.fn(),
  record: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
}));
vi.mock("../../modules/seeds/presentation/seeds-storage.functions.ts", () => ({
  getSeedPacketStorage: rpc.read,
  getSeedStorage: rpc.list,
  createSeedPlace: rpc.create,
  removeSeedPlace: vi.fn(),
  moveSeedPacket: rpc.record,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

import { SeedStorageManager, SeedStoragePanel } from "./storage-panel.tsx";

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
    placeId: null,
    places: [
      {
        id: "09c4cbd7-9f19-4232-8434-b40bf9ff5a0e",
        name: "Seed store",
        kind: "room",
        parentId: null,
        path: "Seed store",
      },
    ],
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
        h(SeedStoragePanel, {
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
it("requires a move reason and retries the same destination after close and a storage refetch", async () => {
  rpc.record.mockRejectedValueOnce(new Error("Lost response")).mockResolvedValue({ ok: true });
  await render();
  await click("Move packet");
  const select = document.querySelector("select");
  if (!select) throw new Error("Destination missing");
  await act(async () => {
    select.value = "09c4cbd7-9f19-4232-8434-b40bf9ff5a0e";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await submit();
  expect(rpc.record).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Enter a reason");
  await fill("Reason", "Put away");
  await submit();
  const first = rpc.record.mock.calls[0][0].data;
  expect(document.body.textContent).toContain("could not be confirmed");
  expect(
    [
      ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        "form input, form select, form textarea",
      ),
    ].every((control) => control.disabled),
  ).toBe(true);
  expect(
    [...document.querySelectorAll<HTMLButtonElement>("form button")].every(
      (button) => !button.disabled,
    ),
  ).toBe(true);
  await click("Close");
  rpc.read.mockRejectedValue(new Error("Refresh unavailable"));
  await act(async () => {
    await client.refetchQueries();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await click("Retry move");
  await submit();
  expect(rpc.record.mock.calls[1][0].data).toEqual(first);
  expect(document.body.textContent).toContain(
    "Storage recorded. Refresh to see the current place.",
  );
  expect(host.textContent).toContain("Current storage unavailable");
});

it("refreshes current storage after a definite refusal while keeping the form editable", async () => {
  rpc.record.mockResolvedValue({
    ok: false,
    error: "Storage place was not found",
  });
  await render();
  await click("Move packet");
  const select = document.querySelector("select");
  if (!select) throw new Error("Destination missing");
  await act(async () => {
    select.value = "09c4cbd7-9f19-4232-8434-b40bf9ff5a0e";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await fill("Reason", "Put away");
  await submit();
  expect(document.querySelector("fieldset")?.disabled).toBe(false);
  expect(rpc.read).toHaveBeenCalledTimes(2);
});

it("recovers a typed command conflict independently of its message", async () => {
  rpc.record
    .mockResolvedValueOnce({
      ok: false,
      code: "command_conflict",
      error: "A differently worded conflict",
    })
    .mockResolvedValue({ ok: true });
  await render();
  await click("Move packet");
  await fill("Reason", "A move");
  await submit();
  expect(document.body.textContent).toContain("Check storage and history");
  const first = rpc.record.mock.calls[0][0].data;
  await fill("Reason", "Checked new intent");
  await submit();
  expect(rpc.record.mock.calls[1][0].data.requestId).not.toBe(first.requestId);
});

it("labels a retained storage list as stale after a confirmed create cannot refresh", async () => {
  rpc.list
    .mockResolvedValueOnce({ places: [], notStored: [] })
    .mockRejectedValue(new Error("Refresh unavailable"));
  rpc.create.mockResolvedValue({ ok: true, placeId: "new" });
  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(SeedStorageManager, {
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
  await click("Create storage place");
  await fill("Name", "New room");
  await submit();
  expect(host.textContent).toContain("Storage recorded. Refresh to see the latest places.");
  expect(host.textContent).toContain("loaded earlier");
});
