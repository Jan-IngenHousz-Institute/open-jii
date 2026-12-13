// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { prepareSeedTrialCsv } from "../../modules/seeds/presentation/seeds-trial-export.functions.ts";
import { SeedTrialCsvDownload } from "./trial-csv-download.tsx";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../modules/seeds/presentation/seeds-trial-export.functions.ts", () => ({
  prepareSeedTrialCsv: vi.fn(),
}));
let host: HTMLDivElement;
let root: Root;
const result = {
  data: btoa("record_kind,plot_id\r\nsowing,001\r\n"),
  filename: "seed-trial-facts.csv",
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(prepareSeedTrialCsv).mockResolvedValue(result);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
async function render() {
  await act(async () =>
    root.render(
      h(SeedTrialCsvDownload, {
        trialId: "00000000-0000-4000-8000-000000000001",
      }),
    ),
  );
}
async function click() {
  await act(async () => {
    host.querySelector("button")?.click();
    await new Promise((r) => setTimeout(r, 5));
  });
}
it("prepares an authenticated file, cleans its object URL and states preparation rather than delivery", async () => {
  await render();
  await click();
  expect(prepareSeedTrialCsv).toHaveBeenCalledOnce();
  expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test"), {
    timeout: 2000,
  });
  expect(host.textContent).toContain("Browser delivery is not confirmed");
  expect(host.textContent).toContain("Dates use UTC");
});
it("prevents double preparation while pending and recovers from an unavailable file", async () => {
  await render();
  let reject: ((error: Error) => void) | undefined;
  vi.mocked(prepareSeedTrialCsv).mockImplementationOnce(
    () =>
      new Promise((_resolve, no) => {
        reject = no;
      }),
  );
  await click();
  await click();
  expect(prepareSeedTrialCsv).toHaveBeenCalledOnce();
  expect(host.querySelector("button")?.disabled).toBe(true);
  await act(async () => {
    reject?.(new Error("Seeds are unavailable"));
    await new Promise((r) => setTimeout(r, 5));
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Seeds are unavailable");
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  await click();
  expect(prepareSeedTrialCsv).toHaveBeenCalledTimes(2);
  expect(host.querySelector("button")?.disabled).toBe(false);
});
