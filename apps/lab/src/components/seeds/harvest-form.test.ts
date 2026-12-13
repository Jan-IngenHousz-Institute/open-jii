// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { seedGenealogyInput } from "../../modules/seeds/core/models/harvest.ts";
import {
  getSeedLotGenealogy,
  getSeedParentLots,
  recordSeedCross,
  recordSeedHarvest,
} from "../../modules/seeds/presentation/seeds-harvest.functions.ts";
import { getSeedLabelPacketIds } from "../../modules/seeds/presentation/seeds-labels.functions.ts";
import { SeedHarvestForm } from "./harvest-form.tsx";
import { SeedLotGenealogy, SeedSowingHarvests } from "./harvest-panels.tsx";
import { SeedLabelQueueProvider, useSeedLabelQueue } from "./label-queue.tsx";

vi.mock("../../modules/seeds/presentation/seeds-labels.functions.ts", () => ({
  getSeedLabelPacketIds: vi.fn(),
}));
vi.mock("../../modules/seeds/presentation/seeds-query.ts", () => ({
  seedPageRead: (read: () => Promise<unknown>) => read(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", async (load) => ({
  ...(await load<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => h("a", null, children),
}));
vi.mock("../../modules/seeds/presentation/seeds-harvest.functions.ts", () => ({
  recordSeedHarvest: vi.fn(),
  recordSeedCross: vi.fn(),
  getSeedParentLots: vi.fn(),
  getSeedTrialHarvests: vi.fn(),
  getSeedLotGenealogy: vi.fn(),
}));
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const saved = vi.fn(async () => {});
const cancel = vi.fn();
const id = "00000000-0000-4000-8000-000000000001";
const packetId = "00000000-0000-4000-8000-000000000004";
const result: Awaited<ReturnType<typeof recordSeedHarvest>> = {
  harvestId: id,
  lotId: id,
  packetId,
  movementId: null,
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  vi.mocked(getSeedLabelPacketIds).mockResolvedValue([packetId]);
  vi.mocked(recordSeedHarvest).mockResolvedValue(result);
  vi.mocked(recordSeedCross).mockResolvedValue(result);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.resetAllMocks();
});
function QueueProbe() {
  return h("output", { "data-testid": "queue" }, useSeedLabelQueue().packetIds.join(","));
}
async function render(node: React.ReactNode) {
  await act(async () =>
    root.render(
      h(QueryClientProvider, { client }, h(SeedLabelQueueProvider, null, node, h(QueueProbe))),
    ),
  );
}
async function clickQueue(name: string) {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!button) throw new Error(`Missing ${name}`);
  await act(async () => button.click());
  await waitForRender(() =>
    expect(document.querySelector('[data-testid="queue"]')?.textContent).toBe(packetId),
  );
}
async function value(label: string, text: string) {
  const labelNode = [...document.querySelectorAll("label")].find((l) => l.textContent === label);
  const input = labelNode?.htmlFor ? document.getElementById(labelNode.htmlFor) : null;
  if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLSelectElement))
    throw new Error(`Missing ${label}`);
  await act(async () => {
    if (input instanceof HTMLInputElement) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      input.value = text;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
}
async function submit() {
  await act(async () => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
  });
}
async function waitForRender(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assertion();
  });
}
it("sends blank amount as unknown and reuses the retry UUID after a lost response", async () => {
  await render(
    h(SeedHarvestForm, {
      sourceSowingId: id,
      onSaved: saved,
      onCancel: cancel,
    }),
  );
  vi.mocked(recordSeedHarvest).mockRejectedValueOnce(new Error("Response lost"));
  await submit();
  await submit();
  const calls = vi.mocked(recordSeedHarvest).mock.calls;
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][0]).toMatchObject({
    data: { sourceSowingId: id, amount: null, stockUnit: "seeds" },
  });
  expect(saved).toHaveBeenCalledTimes(1);
});
it("records selfing with both selected parent ids and keeps genotype out of input", async () => {
  await render(
    h(SeedHarvestForm, {
      maternalLotId: id,
      parentLots: [{ id, code: "L-000001" }],
      onSaved: saved,
      onCancel: cancel,
    }),
  );
  await value("Paternal parent", id);
  await value("Amount (optional)", "0");
  await submit();
  expect(vi.mocked(recordSeedCross).mock.calls[0][0]).toMatchObject({
    data: { maternalLotId: id, paternalLotId: id, amount: "0" },
  });
  expect(JSON.stringify(vi.mocked(recordSeedCross).mock.calls[0][0])).not.toContain("genotype");
  expect(saved).toHaveBeenCalledOnce();
});
it("locks every native input while an uncertain request is pending", async () => {
  const busy = vi.fn();
  await render(
    h(SeedHarvestForm, {
      sourceSowingId: id,
      onSaved: saved,
      onCancel: cancel,
      onBusyChange: busy,
    }),
  );
  let release: ((value: typeof result) => void) | undefined;
  vi.mocked(recordSeedHarvest).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await submit();
  for (const input of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    "input,select",
  ))
    expect(input.disabled).toBe(true);
  expect(busy).toHaveBeenCalledWith(true);
  await act(async () => {
    release?.(result);
    await new Promise((r) => setTimeout(r, 10));
  });
  expect(busy).toHaveBeenLastCalledWith(false);
});
it("queues a saved harvest packet without creating another harvest, including after cancellation", async () => {
  await render(
    h(SeedSowingHarvests, {
      sowingId: id,
      cancelled: true,
      records: [
        {
          id: "h",
          sourceSowingId: id,
          lotId: "lot",
          lotCode: "L-000002",
          packetId,
          packetCode: "P-000002",
          occurredOn: "2026-11-13",
          amount: null,
          stockUnit: "seeds",
        },
      ],
      onChanged: saved,
    }),
  );
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "Record harvest",
  );
  expect(button?.disabled).toBe(true);
  expect(document.body.textContent).toContain("L-000002");
  expect(document.body.textContent).toContain("Unknown amount");
  await clickQueue("Queue label for P-000002");
  await clickQueue("Queue label for P-000002");
  expect(getSeedLabelPacketIds).toHaveBeenNthCalledWith(1, {
    data: { kind: "packets", packetIds: [packetId] },
  });
  expect(getSeedLabelPacketIds).toHaveBeenNthCalledWith(2, {
    data: { kind: "packets", packetIds: [packetId] },
  });
  expect(recordSeedHarvest).not.toHaveBeenCalled();
});

it("links to a new cross even when neither parent is known", async () => {
  const childId = "00000000-0000-4000-8000-000000000002";
  vi.mocked(recordSeedCross).mockResolvedValue({ ...result, lotId: childId });
  let releaseParents: (() => void) | undefined;
  vi.mocked(getSeedParentLots).mockImplementation(
    () =>
      new Promise((resolve) => {
        releaseParents = () => resolve([{ id, code: "L-000001" }]);
      }),
  );
  vi.mocked(getSeedLotGenealogy).mockImplementation(async (input) => {
    const { lotId } = seedGenealogyInput.parse(input?.data);
    return {
      lot: { id: lotId, code: lotId === childId ? "L-000002" : "L-000001" },
      parents: [],
      children: [],
    };
  });
  await render(
    h(SeedLotGenealogy, {
      lotId: id,
      queryScope: ["seeds", "user", "opaque-cache"],
      onChanged: saved,
    }),
  );
  await act(async () => {
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Record cross")?.click();
  });
  await waitForRender(() => expect(getSeedParentLots).toHaveBeenCalledOnce());
  expect(document.body.textContent).toContain("Loading available parent lots…");
  expect(document.querySelector("form")).toBeNull();
  await act(async () => releaseParents?.());
  await waitForRender(() => {
    const label = [...document.querySelectorAll("label")].find(
      (node) => node.textContent === "Maternal parent",
    );
    expect(label && document.getElementById(label.htmlFor)).toBeInstanceOf(HTMLSelectElement);
  });
  await value("Maternal parent", "");
  await submit();
  await waitForRender(() => expect(document.body.textContent).toContain("Open L-000002"));
  expect(vi.mocked(recordSeedCross).mock.calls[0][0]).toMatchObject({
    data: { maternalLotId: null, paternalLotId: null },
  });
  expect(document.body.textContent).toContain("Cross recorded.");
  expect(document.body.textContent).toContain("Open L-000002");
  await clickQueue("Queue cross packet label");
  expect(getSeedLabelPacketIds).toHaveBeenCalledWith({
    data: { kind: "packets", packetIds: [result.packetId] },
  });
  expect(recordSeedCross).toHaveBeenCalledOnce();
});
