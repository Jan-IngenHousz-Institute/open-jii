// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createSeedTrialInput } from "../../modules/seeds/core/models/trials.ts";
import {
  cancelSeedSowing,
  createSeedTrial,
  saveSeedSowingDraft,
} from "../../modules/seeds/presentation/seeds-trials.functions.ts";
import { CancelSeedSowing } from "./sowing-actions.tsx";
import { SeedSowingDraftForm } from "./sowing-draft-form.tsx";
import { SeedTrialForm } from "./trial-form.tsx";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../modules/seeds/presentation/seeds-trials.functions.ts", () => ({
  createSeedTrial: vi.fn(),
  updateSeedTrial: vi.fn(),
  saveSeedSowingDraft: vi.fn(),
  removeSeedSowingDraft: vi.fn(),
  confirmSeedSowings: vi.fn(),
  cancelSeedSowing: vi.fn(),
}));
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const changed = vi.fn(async () => {});
const uid = (n: number): `${string}-${string}-${string}-${string}-${string}` =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = {
  id: uid(1),
  createdAt: new Date("2026-11-13T00:00:00Z"),
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.clearAllMocks();
});
async function render(node: React.ReactNode) {
  await act(async () => root.render(h(QueryClientProvider, { client }, node)));
}
async function value(label: string, value: string) {
  const target = Array.from(document.querySelectorAll("label")).find(
    (l) => l.textContent === label,
  );
  const input = target?.htmlFor ? document.getElementById(target.htmlFor) : null;
  if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLSelectElement))
    throw new Error(`Missing ${label}`);
  await act(async () => {
    if (input instanceof HTMLInputElement) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
}
async function submit() {
  await act(async () => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

it("saves a trial with its opaque experiment reference and reuses the retry key after a lost response", async () => {
  vi.mocked(createSeedTrial)
    .mockRejectedValueOnce(new Error("Response lost"))
    .mockRejectedValueOnce(new Error("Response lost"))
    .mockResolvedValue({ trialId: uid(9) });
  await render(h(SeedTrialForm, { onSaved: changed }));
  await value("Trial name", "Spring trial");
  await value("Season", "2027");
  await value("Site", "Greenhouse");
  await value("openJII experiment reference (optional)", "experiment:001");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Response lost");
  const first = createSeedTrialInput.parse(vi.mocked(createSeedTrial).mock.calls[0][0]?.data);
  await submit();
  const second = createSeedTrialInput.parse(vi.mocked(createSeedTrial).mock.calls[1][0]?.data);
  expect(second.requestId).toBe(first.requestId);
  await value("Trial name", "Edited trial");
  await submit();
  const third = createSeedTrialInput.parse(vi.mocked(createSeedTrial).mock.calls[2][0]?.data);
  expect(third.requestId).not.toBe(first.requestId);
  expect(third.experimentReference).toBe("experiment:001");
  expect(changed).toHaveBeenCalledWith({ trialId: uid(9) });
});
it("keeps plot and replicate strings exact and saves a draft with decimal string amounts", async () => {
  vi.mocked(saveSeedSowingDraft).mockResolvedValue({
    draftId: uid(8),
    version: uid(9),
    plotId: uid(10),
  });
  await render(
    h(SeedSowingDraftForm, {
      trial: {
        ...row,
        code: "T-000001",
        name: "Trial",
        season: "2027",
        site: "Lab",
        experimentReference: null,
        plots: [],
        drafts: [],
        sowings: [],
      },
      packets: [
        {
          id: uid(3),
          code: "P-000001",
          lotId: uid(4),
          lotCode: "L-000001",
          stockUnit: "grams",
          balance: "2.000",
        },
      ],
      onSaved: changed,
    }),
  );
  await value("Plot label", " 001 ");
  await value("Replicate", "01");
  await value("Packet", uid(3));
  await value("Amount (grams)", "0.125");
  await value("Sowing date (UTC)", "2027-03-01");
  await submit();
  expect(saveSeedSowingDraft).toHaveBeenCalledWith({
    data: expect.objectContaining({
      identifier: " 001 ",
      replicate: "01",
      unit: "grams",
      amount: "0.125",
      sownOn: "2027-03-01",
      draftId: null,
      version: null,
    }),
  });
  expect(host.textContent).toContain("do not withdraw or reserve seed");
});
it("asks whether seed returned and sends zero only for an explicit no", async () => {
  vi.mocked(cancelSeedSowing).mockResolvedValue({
    cancellationId: uid(9),
    sowingId: row.id,
    movementId: null,
  });
  await render(
    h(CancelSeedSowing, {
      sowing: {
        ...row,
        plotId: uid(3),
        packetId: uid(4),
        amount: "10.000",
        stockUnit: "seeds",
        sownOn: "2027-03-01",
      },
      identifier: "001",
      onChanged: changed,
    }),
  );
  await act(async () => host.querySelector("button")?.click());
  await submit();
  expect(cancelSeedSowing).not.toHaveBeenCalled();
  await value("Did seed go back into the original packet?", "no");
  await value("Reason", "No seed recovered");
  await submit();
  expect(cancelSeedSowing).toHaveBeenCalledWith({
    data: expect.objectContaining({
      sowingId: row.id,
      returnedAmount: "0",
      reason: "No seed recovered",
    }),
  });
});
it("sends only the explicitly entered partial return and keeps server rejection visible", async () => {
  vi.mocked(cancelSeedSowing).mockRejectedValue(
    new Error("The returned amount cannot exceed the sowing amount"),
  );
  await render(
    h(CancelSeedSowing, {
      sowing: {
        ...row,
        plotId: uid(3),
        packetId: uid(4),
        amount: "10.000",
        stockUnit: "grams",
        sownOn: "2027-03-01",
      },
      identifier: "001",
      onChanged: changed,
    }),
  );
  await act(async () => host.querySelector("button")?.click());
  await value("Did seed go back into the original packet?", "yes");
  await value("Amount returned (grams)", "0.125");
  await value("Reason", "Partial return");
  await submit();
  expect(cancelSeedSowing).toHaveBeenCalledWith({
    data: expect.objectContaining({ returnedAmount: "0.125" }),
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("cannot exceed");
  expect(changed).not.toHaveBeenCalled();
});
