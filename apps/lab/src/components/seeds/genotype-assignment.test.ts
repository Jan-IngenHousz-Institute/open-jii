// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  assignSeedCrossGenotype,
  getSeedCrossGenotypeOptions,
} from "../../modules/seeds/presentation/seeds-genotype-assignment.functions.ts";
import { SeedGenotypeAssignment, SeedGenotypeAssignmentForm } from "./genotype-assignment.tsx";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../modules/seeds/presentation/seeds-query.ts", () => ({
  seedPageRead: (read: () => Promise<unknown>) => read(),
}));
vi.mock("../../modules/seeds/presentation/seeds-genotype-assignment.functions.ts", () => ({
  assignSeedCrossGenotype: vi.fn(),
  getSeedCrossGenotypeOptions: vi.fn(),
}));
let root: Root, host: HTMLDivElement, client: QueryClient;
const lotId = "00000000-0000-4000-8000-000000000001",
  genotypeId = "00000000-0000-4000-8000-000000000002";
const result: Awaited<ReturnType<typeof assignSeedCrossGenotype>> = {
  lotId,
  genotypeId,
  assignmentId: "00000000-0000-4000-8000-000000000003",
};
const genotypes = [{ id: genotypeId, code: "G-000001", name: "Synthetic parent" }];
const saved = vi.fn(async () => {}),
  cancel = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  vi.mocked(assignSeedCrossGenotype).mockResolvedValue(result);
  vi.mocked(getSeedCrossGenotypeOptions).mockResolvedValue({
    canAssignGenotype: true,
    genotypes,
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.resetAllMocks();
});
async function render(node: React.ReactNode) {
  await act(async () => root.render(h(QueryClientProvider, { client }, node)));
}
async function value(label: string, text: string) {
  const labelNode = [...document.querySelectorAll("label")].find((l) => l.textContent === label);
  const input = labelNode?.htmlFor ? document.getElementById(labelNode.htmlFor) : null;
  if (
    !(input instanceof HTMLInputElement) &&
    !(input instanceof HTMLSelectElement) &&
    !(input instanceof HTMLTextAreaElement)
  )
    throw new Error(`Missing ${label}`);
  await act(async () => {
    if (input instanceof HTMLSelectElement) {
      input.value = text;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(
        input instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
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
async function click(text: string) {
  await act(async () => {
    const button = [...document.querySelectorAll("button")].find(
      (node) => node.textContent === text,
    );
    if (!button) throw new Error(`Missing ${text} button`);
    button.click();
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
const form = (choices = genotypes) =>
  h(SeedGenotypeAssignmentForm, {
    lotId,
    genotypes: choices,
    onSaved: saved,
    onCancel: cancel,
  });
it("retries the same normalized assignment UUID after a lost response or refresh failure", async () => {
  await render(form());
  await value("Genotype", genotypeId);
  vi.mocked(assignSeedCrossGenotype).mockRejectedValueOnce(new Error("Response lost"));
  await submit();
  expect(document.body.textContent).toContain("retry with the same values");
  await submit();
  const calls = vi.mocked(assignSeedCrossGenotype).mock.calls;
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][0]).toMatchObject({
    data: { lotId, selection: { kind: "existing", genotypeId } },
  });
  expect(saved).toHaveBeenCalledOnce();
});
it("registers and assigns with one payload, preserving source reference and trimmed aliases", async () => {
  await render(form([]));
  await value("Genotype name", "  Synthetic offspring  ");
  await value("Aliases, one per line (optional)", " A \n\nB ");
  await value("Source reference (optional)", " Reference 001 ");
  await submit();
  expect(vi.mocked(assignSeedCrossGenotype).mock.calls[0][0]).toMatchObject({
    data: {
      lotId,
      selection: {
        kind: "new",
        genotype: {
          name: "Synthetic offspring",
          aliases: ["A", "B"],
          sourceReference: " Reference 001 ",
        },
      },
    },
  });
  expect(saved).toHaveBeenCalledOnce();
});
it("keeps the receipt after a refresh failure and starts a new request only when the normalized payload changes", async () => {
  await render(form());
  await value("Genotype", genotypeId);
  saved.mockRejectedValueOnce(new Error("Refresh failed"));
  await submit();
  await submit();
  const calls = vi.mocked(assignSeedCrossGenotype).mock.calls;
  expect(calls[0]).toEqual(calls[1]);
  vi.mocked(assignSeedCrossGenotype).mockRejectedValueOnce(new Error("Response lost"));
  await value("Genotype source", "new");
  await value("Genotype name", "New line");
  await submit();
  const changed = vi.mocked(assignSeedCrossGenotype).mock.calls[2][0]?.data;
  expect(changed?.requestId).not.toBe(calls[0][0]?.data?.requestId);
  await value("Genotype name", " New line ");
  await submit();
  expect(vi.mocked(assignSeedCrossGenotype).mock.calls[3][0]).toEqual(
    vi.mocked(assignSeedCrossGenotype).mock.calls[2][0],
  );
});
it("validates inline registration before submitting and disables controls while saving", async () => {
  await render(form([]));
  await value("Genotype name", " ");
  await submit();
  expect(assignSeedCrossGenotype).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await value("Genotype name", "Valid");
  let release: ((value: typeof result) => void) | undefined;
  vi.mocked(assignSeedCrossGenotype).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await submit();
  for (const input of document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
  >("input,select,textarea,button"))
    expect(input.disabled).toBe(true);
  await act(async () => {
    release?.(result);
    await new Promise((r) => setTimeout(r, 10));
  });
  expect(saved).toHaveBeenCalledOnce();
});
it("loads only when opened, retries failed options and refuses stale eligibility without a form", async () => {
  type Options = Awaited<ReturnType<typeof getSeedCrossGenotypeOptions>>;
  let rejectOptions: ((error: Error) => void) | undefined;
  let resolveRetry: ((options: Options) => void) | undefined;
  vi.mocked(getSeedCrossGenotypeOptions)
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOptions = reject;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetry = resolve;
        }),
    );
  await render(
    h(SeedGenotypeAssignment, {
      lotId,
      queryScope: ["seeds", "actor-cache", "collection-cache"],
      onChanged: saved,
    }),
  );
  expect(getSeedCrossGenotypeOptions).not.toHaveBeenCalled();
  await click("Assign genotype");
  await waitForRender(() => {
    expect(getSeedCrossGenotypeOptions).toHaveBeenCalledTimes(1);
    expect(document.querySelector("output")?.textContent).toBe("Loading genotypes…");
  });
  expect(document.querySelector("form")).toBeNull();
  await act(async () => rejectOptions?.(new Error("Loading failed")));
  await waitForRender(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Loading failed"),
  );
  expect(getSeedCrossGenotypeOptions).toHaveBeenCalledTimes(1);
  expect(document.querySelector("form")).toBeNull();
  await click("Retry loading");
  await waitForRender(() => {
    expect(getSeedCrossGenotypeOptions).toHaveBeenCalledTimes(2);
    expect(document.querySelector("output")?.textContent).toBe("Loading genotypes…");
  });
  expect(document.querySelector("form")).toBeNull();
  await act(async () => resolveRetry?.({ canAssignGenotype: false, genotypes: [] }));
  await waitForRender(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "can no longer receive a genotype",
    ),
  );
  expect(getSeedCrossGenotypeOptions).toHaveBeenCalledTimes(2);
  expect(document.querySelector("form")).toBeNull();
  expect(assignSeedCrossGenotype).not.toHaveBeenCalled();
});
