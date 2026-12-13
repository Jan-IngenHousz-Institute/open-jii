// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const commands = vi.hoisted(() => ({ genotype: vi.fn(), lot: vi.fn() }));
vi.mock("../../modules/seeds/presentation/seeds-registration.functions.ts", () => ({
  createSeedGenotype: commands.genotype,
  createSeedLot: commands.lot,
}));

import { SeedRegistrationDialog } from "./registration-dialog.tsx";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  commands.genotype.mockReset();
  commands.lot.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
function control(label: string) {
  const element = [...document.querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(label),
  );
  const field = element?.htmlFor ? document.getElementById(element.htmlFor) : null;
  if (!(
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement ||
    field instanceof HTMLSelectElement
  ))
    throw new Error(`Missing control ${label}`);
  return field;
}
async function fill(label: string, value: string) {
  const element = control(label);
  await act(async () => {
    const prototype =
      element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
async function submit() {
  await act(async () => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
it("requires an explicit unit and preserves plot text through the lot form", async () => {
  const onCreated = vi.fn().mockResolvedValue(undefined);
  commands.lot.mockResolvedValue({ code: "L-000001" });
  await act(async () =>
    root.render(
      h(SeedRegistrationDialog, {
        kind: "lot",
        genotypes: [],
        close: vi.fn(),
        onCreated,
      }),
    ),
  );
  await submit();
  expect(commands.lot).not.toHaveBeenCalled();
  await fill("Packet stock unit", "seeds");
  await fill("Origin plot", " 001 ");
  await fill("Origin replicate", "01");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBeUndefined();
  expect(commands.lot).toHaveBeenCalledTimes(1);
  expect(commands.lot.mock.calls[0][0].data).toMatchObject({
    stockUnit: "seeds",
    genotypeId: null,
    originPlot: " 001 ",
    originReplicate: "01",
    originYear: null,
  });
  expect(onCreated).toHaveBeenCalledWith({ code: "L-000001" });
});
it("keeps the same request id and entered details when retrying a lost response", async () => {
  commands.genotype
    .mockRejectedValueOnce(new Error("Response was lost"))
    .mockResolvedValue({ code: "G-000001" });
  const close = vi.fn();
  await act(async () =>
    root.render(
      h(SeedRegistrationDialog, {
        kind: "genotype",
        genotypes: [],
        close,
        onCreated: vi.fn().mockResolvedValue(undefined),
      }),
    ),
  );
  await fill("Name", "Example line");
  await fill("Aliases", "Alias A\nAlias B");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Response was lost");
  expect(close).not.toHaveBeenCalled();
  await submit();
  expect(commands.genotype).toHaveBeenCalledTimes(2);
  expect(commands.genotype.mock.calls[1][0].data).toEqual(commands.genotype.mock.calls[0][0].data);
  expect(commands.genotype.mock.calls[0][0].data.aliases).toEqual(["Alias A", "Alias B"]);
  expect(close).toHaveBeenCalledOnce();
});
