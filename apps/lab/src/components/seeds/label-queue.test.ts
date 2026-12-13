// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getSeedLabelPacketIds } from "../../modules/seeds/presentation/seeds-labels.functions.ts";
import { SeedLabelQueueProvider, useSeedLabelQueue } from "./label-queue.tsx";

vi.mock("../../modules/seeds/presentation/seeds-labels.functions.ts", () => ({
  getSeedLabelPacketIds: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (load) => ({
  ...(await load<typeof import("@tanstack/react-router")>()),
  Link: () => null,
}));
let root: Root, host: HTMLDivElement, queue: ReturnType<typeof useSeedLabelQueue>;
const ids = Array.from(
  { length: 251 },
  (_, i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`,
);
function Probe() {
  queue = useSeedLabelQueue();
  return h("output", null, queue.packetIds.join(","));
}
async function mount(key = "one") {
  await act(async () => root.render(h(SeedLabelQueueProvider, { key }, h(Probe))));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
});
it("deduplicates concurrent additions against the latest queue and refuses overflow atomically", async () => {
  await mount();
  let finish!: (ids: string[]) => void;
  vi.mocked(getSeedLabelPacketIds)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce([ids[1]]);
  const first = queue.add({ kind: "lot", id: ids[0] });
  await act(() => queue.add({ kind: "lot", id: ids[1] }));
  await act(async () => {
    finish([ids[0], ids[1]]);
    await first;
  });
  expect(queue.packetIds).toEqual([ids[1], ids[0]]);
  vi.mocked(getSeedLabelPacketIds).mockResolvedValueOnce(ids.slice(0, 250));
  await act(() => queue.add({ kind: "genotype", id: ids[0] }));
  vi.mocked(getSeedLabelPacketIds).mockResolvedValueOnce([ids[250]]);
  await expect(queue.add({ kind: "lot", id: ids[0] })).rejects.toThrow("250");
  expect(queue.packetIds).toHaveLength(250);
  await expect(queue.add({ kind: "packets", packetIds: ids })).rejects.toThrow("250");
  expect(getSeedLabelPacketIds).toHaveBeenCalledTimes(4);
});
it("resets on inherited account/collection scope changes and ignores old in-flight additions", async () => {
  await mount();
  vi.mocked(getSeedLabelPacketIds).mockResolvedValueOnce([ids[0]]);
  await act(() => queue.add({ kind: "lot", id: ids[0] }));
  let finish!: (ids: string[]) => void;
  vi.mocked(getSeedLabelPacketIds).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = queue.add({ kind: "lot", id: ids[0] });
  await mount("two");
  await act(async () => {
    finish([ids[1]]);
    await pending;
  });
  expect(queue.packetIds).toEqual([]);
  expect(host.textContent).toBe("");
});
it("keeps clear authoritative over pending additions and rejects empty selections", async () => {
  await mount();
  let finish!: (ids: string[]) => void;
  vi.mocked(getSeedLabelPacketIds).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = queue.add({ kind: "lot", id: ids[0] });
  await act(() => queue.clear());
  await act(async () => {
    finish([ids[0]]);
    await pending;
  });
  expect(queue.packetIds).toEqual([]);
  vi.mocked(getSeedLabelPacketIds).mockResolvedValueOnce([]);
  await expect(queue.add({ kind: "genotype", id: ids[0] })).rejects.toThrow("No packets");
});
