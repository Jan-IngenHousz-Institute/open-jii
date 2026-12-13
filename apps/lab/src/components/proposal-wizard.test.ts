// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { defaultKitParameters } from "../modules/equipment/core/models/kit-rule.ts";
import type { ProposalDraftState } from "../modules/equipment/core/models/proposal.ts";
import { saveDraft } from "../modules/equipment/presentation/proposals.functions.ts";
import { ProposalWizard } from "./proposal-wizard.tsx";

const hooks = vi.hoisted(() => ({
  blocker: vi.fn<(block: () => Promise<boolean>) => void>(),
  client: { invalidateQueries: vi.fn(async () => {}) },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => hooks.client,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  useNavigate: () => vi.fn(),
  useBlocker: (options: {
    shouldBlockFn: (args: { next: { pathname: string; search: object } }) => Promise<boolean>;
  }) =>
    hooks.blocker(() => options.shouldBlockFn({ next: { pathname: "/proposals", search: {} } })),
}));
vi.mock("../modules/equipment/presentation/proposals.functions.ts", () => ({
  saveDraft: vi.fn(),
  submitDraft: vi.fn(),
  getProposalPreview: vi.fn(),
}));
let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  vi.useRealTimers();
  vi.clearAllMocks();
});
it("flushes an edit made 1400 ms into a navigation save whose response takes 1600 ms", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  dispose = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  const saved: ProposalDraftState[] = [];
  vi.mocked(saveDraft).mockImplementation(async ({ data }) => {
    const first = saved.length === 0;
    saved.push(structuredClone(data.state));
    if (first) await new Promise((resolve) => setTimeout(resolve, 1600));
    return { id: data.id, reference: "P-0001", version: saved.length };
  });
  await act(async () =>
    root.render(
      h(ProposalWizard, {
        id: "7af098a3-851c-49b2-a11c-c20529a1d754",
        catalogue: {
          types: [],
          consumables: [],
          projects: [],
          parameters: defaultKitParameters,
        },
        onSaved: async () => {},
      }),
    ),
  );
  async function fill(label: string, value: string) {
    const labelled = Array.from(host.querySelectorAll("label")).find(
      (node) => node.textContent === label,
    );
    const input = labelled?.htmlFor ? document.getElementById(labelled.htmlFor) : null;
    if (!(input instanceof HTMLInputElement)) throw new Error(`Input missing: ${label}`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await fill("Title", "Leaving soon");
  const block = hooks.blocker.mock.calls.at(-1)?.[0];
  if (!block) throw new Error("Navigation blocker missing");
  let navigation: Promise<boolean> = Promise.resolve(true);
  await act(async () => {
    navigation = block();
  });
  await act(async () => vi.advanceTimersByTimeAsync(1400));
  await fill("Aim, one line", "Last edit while the page is still interactive");
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(await navigation).toBe(false);
  expect(saved.at(-1)?.answers).toMatchObject({
    title: "Leaving soon",
    aim: "Last edit while the page is still interactive",
  });
});
