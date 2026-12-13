// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getSeedLotObservations,
  getSeedObservationTypes,
  getSeedSowingObservations,
  recordSeedObservation,
  saveSeedObservationType,
} from "../../modules/seeds/presentation/seeds-observations.functions.ts";
import { SeedLotObservations, SeedSowingObservations } from "./lot-observations.tsx";
import { SeedObservationTypes } from "./observation-types.tsx";

vi.mock("../../modules/seeds/presentation/seeds-observations.functions.ts", () => ({
  getSeedLotObservations: vi.fn(),
  getSeedSowingObservations: vi.fn(),
  getSeedObservationTypes: vi.fn(),
  recordSeedObservation: vi.fn(),
  saveSeedObservationType: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) =>
    h("a", { href: to }, children),
}));
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const scope = ["seeds", "demo", "00000000-0000-4000-8000-000000000001"] as const;
const lotId = "00000000-0000-4000-8000-000000000002";
const versionId = "00000000-0000-4000-8000-000000000003";
const typeId = "00000000-0000-4000-8000-000000000004";
const changed = vi.fn(async () => {});
function observationFixture() {
  const definition = {
    id: versionId,
    version: 1,
    name: "Germination",
    valueKind: "germination" as const,
    unit: "%",
    min: "0",
    max: "100",
  };
  const row = {
    id: "00000000-0000-4000-8000-000000000005",
    actorName: "Demo researcher",
    createdAt: new Date("2026-11-12T00:00:00Z"),
    lotId,
    sowingId: null,
    typeId,
    definitionVersionId: versionId,
    sequence: 1,
    observedDate: "2026-11-12",
    method: "Original test",
    value: { tested: 100, germinated: 80 },
    numericValue: "80.0000000000",
    correctsId: null,
    reason: null,
    definition,
  };

  return row;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  vi.mocked(getSeedObservationTypes).mockResolvedValue([]);
  vi.mocked(getSeedLotObservations).mockResolvedValue([]);
  vi.mocked(recordSeedObservation).mockResolvedValue({ id: versionId });
  vi.mocked(saveSeedObservationType).mockResolvedValue({ id: typeId });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.clearAllMocks();
});
async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 5));
}
async function mount(node: React.ReactNode) {
  await act(async () => {
    root.render(h(QueryClientProvider, { client }, node));
    await flush();
  });
  await act(flush);
}
async function fill(selector: string, value: string) {
  const element = host.querySelector(selector);
  if (!(
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ))
    throw new Error(`Missing ${selector}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set?.call(
      element,
      value,
    );
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
async function submit() {
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
  });
}
it("records provided germination, previews zero, and keeps test stock separate", async () => {
  await mount(h(SeedLotObservations, { lotId, queryScope: scope, onChanged: changed }));
  await fill("#observation-tested", "10");
  await fill("#observation-germinated", "0");
  await fill("#observation-method", "Paper towel test");
  expect(host.textContent).toContain("Calculated rate: 0%");
  await submit();
  expect(recordSeedObservation).toHaveBeenCalledWith({
    data: expect.objectContaining({
      lotId,
      definitionVersionId: "germination",
      value: { tested: 10, germinated: 0 },
      method: "Paper towel test",
      requestId: expect.any(String),
    }),
  });
  expect(changed).toHaveBeenCalled();
  expect(host.textContent).toContain("Withdraw seed used for a test separately");
});
it("keeps correction's historical definition and reason while retaining the original", async () => {
  const row = observationFixture();
  vi.mocked(getSeedLotObservations).mockResolvedValue([row]);
  await mount(h(SeedLotObservations, { lotId, queryScope: scope, onChanged: changed }));
  expect(host.textContent).toContain("80%");
  const button = Array.from(host.querySelectorAll("button")).find(
    (element) => element.textContent === "Correct observation",
  );
  await act(async () => button?.click());
  expect(host.querySelector("#observation-type")?.hasAttribute("disabled")).toBe(true);
  await fill("#observation-germinated", "86");
  await fill("#observation-reason", "Missed seedlings");
  await submit();
  expect(recordSeedObservation).toHaveBeenCalledWith({
    data: expect.objectContaining({
      definitionVersionId: versionId,
      correctsId: row.id,
      reason: "Missed seedlings",
      value: { tested: 100, germinated: 86 },
    }),
  });
  expect(host.textContent).toContain("80%");
});
it("keeps observation definitions read-only without collection manager authority", async () => {
  await mount(
    h(SeedObservationTypes, {
      queryScope: scope,
      onChanged: changed,
      canEditTypes: false,
    }),
  );
  expect(host.querySelector("form")).toBeNull();
  expect(host.textContent).toContain("A collection administrator");
  expect(host.textContent).toContain("Germination");
});
it("saves typed definitions and leaves invalid ranges visible", async () => {
  await mount(
    h(SeedObservationTypes, {
      queryScope: scope,
      onChanged: changed,
      canEditTypes: true,
    }),
  );
  await fill("#observation-type-name", "Seed mass");
  await fill("#observation-definition-unit", "g");
  await fill("#observation-definition-min", "2");
  await fill("#observation-definition-max", "1");
  await submit();
  expect(saveSeedObservationType).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Minimum must not exceed maximum",
  );
  await fill("#observation-definition-max", "10");
  await submit();
  expect(saveSeedObservationType).toHaveBeenCalledWith({
    data: expect.objectContaining({
      definition: {
        name: "Seed mass",
        valueKind: "number",
        unit: "g",
        min: "2",
        max: "10",
      },
    }),
  });
});
it("reuses the same id on a network retry and creates a new id after the input changes", async () => {
  vi.mocked(recordSeedObservation).mockRejectedValue(new Error("Network unavailable"));
  await mount(h(SeedLotObservations, { lotId, queryScope: scope, onChanged: changed }));
  await fill("#observation-tested", "10");
  await fill("#observation-germinated", "8");
  await fill("#observation-method", "Test");
  await submit();
  await submit();
  const calls = vi.mocked(recordSeedObservation).mock.calls;
  expect(calls[0][0]?.data.requestId).toBe(calls[1][0]?.data.requestId);
  await fill("#observation-method", "Changed test");
  await submit();
  expect(calls[2][0]?.data.requestId).not.toBe(calls[0][0]?.data.requestId);
  expect(host.textContent).toContain("Network unavailable");
});

it("requires choosing the new definition after a background type refresh", async () => {
  const type = {
    ...observationFixture().definition,
    typeId,
    name: "Mass",
    valueKind: "number" as const,
    unit: "g",
    builtinKey: null,
    compatibilityKey: '["number","g"]',
  };
  vi.mocked(getSeedObservationTypes).mockResolvedValue([type]);
  await mount(h(SeedLotObservations, { lotId, queryScope: scope, onChanged: changed }));
  await fill("#observation-type", type.id);
  const next = {
    ...type,
    id: "00000000-0000-4000-8000-000000000006",
    version: 2,
  };
  vi.mocked(getSeedObservationTypes).mockResolvedValue([next]);
  await act(async () => {
    await client.invalidateQueries({
      queryKey: [...scope, "observation-types"],
    });
    await flush();
  });
  expect(host.textContent).toContain("Definition changed. Choose a current version");
  await submit();
  expect(recordSeedObservation).not.toHaveBeenCalled();
  await fill("#observation-type", next.id);
  await fill("#observation-value", "2");
  await fill("#observation-method", "New test");
  await submit();
  expect(recordSeedObservation).toHaveBeenCalledWith({
    data: expect.objectContaining({ definitionVersionId: next.id, value: "2" }),
  });
});
it("clears a selected correction when navigating to another lot", async () => {
  vi.mocked(getSeedLotObservations).mockResolvedValue([observationFixture()]);
  await mount(h(SeedLotObservations, { lotId, queryScope: scope, onChanged: changed }));
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "Correct observation")
      ?.click(),
  );
  expect(host.querySelector("#observation-reason")).not.toBeNull();
  vi.mocked(getSeedLotObservations).mockResolvedValue([]);
  await mount(
    h(SeedLotObservations, {
      lotId: "00000000-0000-4000-8000-000000000007",
      queryScope: scope,
      onChanged: changed,
    }),
  );
  expect(host.querySelector("#observation-reason")).toBeNull();
});

const sowingId = "00000000-0000-4000-8000-000000000008";
function sowingFixture(cancelled = false) {
  return {
    target: {
      sowingId,
      plotId: "00000000-0000-4000-8000-000000000009",
      trialId: "00000000-0000-4000-8000-000000000010",
      trialCode: "T-000001",
      identifier: " 001 ",
      replicate: "01",
      sownOn: "2027-03-01",
      cancelled,
    },
    observations: [{ ...observationFixture(), lotId: null, sowingId }],
  };
}
it("records on a cancelled sowing and displays the cancellation beside its history", async () => {
  vi.mocked(getSeedSowingObservations).mockResolvedValue(sowingFixture(true));
  await mount(
    h(SeedSowingObservations, {
      sowingId,
      queryScope: scope,
      onChanged: changed,
    }),
  );
  expect(host.textContent).toContain("Sowing cancelled");
  expect(host.textContent).toContain("001");
  expect(host.textContent).toContain("2027-03-01");
  expect(host.textContent).toContain("80%");
  await fill("#observation-tested", "10");
  await fill("#observation-germinated", "9");
  await fill("#observation-method", "Recount after cancellation");
  await submit();
  expect(recordSeedObservation).toHaveBeenCalledWith({
    data: expect.objectContaining({
      sowingId,
      value: { tested: 10, germinated: 9 },
    }),
  });
  expect(vi.mocked(recordSeedObservation).mock.calls.at(-1)?.[0].data.lotId).toBeUndefined();
});
it("clears a sowing correction when another sowing is selected", async () => {
  vi.mocked(getSeedSowingObservations).mockResolvedValue(sowingFixture());
  await mount(
    h(SeedSowingObservations, {
      sowingId,
      queryScope: scope,
      onChanged: changed,
    }),
  );
  await act(async () => {
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === "Correct observation")
      ?.click();
  });
  expect(host.querySelector("#observation-reason")).not.toBeNull();
  const next = "00000000-0000-4000-8000-000000000011";
  vi.mocked(getSeedSowingObservations).mockResolvedValue({
    ...sowingFixture(),
    target: { ...sowingFixture().target, sowingId: next },
    observations: [],
  });
  await mount(
    h(SeedSowingObservations, {
      sowingId: next,
      queryScope: scope,
      onChanged: changed,
    }),
  );
  expect(host.querySelector("#observation-reason")).toBeNull();
});
