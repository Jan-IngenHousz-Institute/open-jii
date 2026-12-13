import { expect, it, vi } from "vitest";

import { runWorkflow } from "../../equipment/presentation/register.functions.ts";
import { runRequest } from "../../equipment/presentation/requests.functions.ts";
import { captureAnalytics } from "./analytics-client.ts";
import { runTrackedRequest, runTrackedWorkflow } from "./tracked-commands.ts";

vi.mock("./analytics-client.ts", () => ({ captureAnalytics: vi.fn() }));
vi.mock("../../equipment/presentation/register.functions.ts", () => ({
  runWorkflow: vi.fn(),
}));
vi.mock("../../equipment/presentation/requests.functions.ts", () => ({
  runRequest: vi.fn(),
}));
const id = "c7e4c657-7071-4a89-b33c-ce63cd96c668";

it("captures committed workflow counts and complete fulfilment without copying workflow inputs", async () => {
  vi.mocked(runWorkflow).mockResolvedValueOnce({
    tags: ["AMB-0001"],
    fulfilledRequest: { id, quantity: 1 },
  });
  await runTrackedWorkflow({
    data: {
      action: "allocate",
      tags: ["AMB-0001"],
      personId: id,
      locationId: id,
      notes: "Private notes",
      purpose: "Private purpose",
    },
  });
  expect(captureAnalytics).toHaveBeenCalledWith("checkout", { quantity: 1 });
  expect(captureAnalytics).toHaveBeenCalledWith("request_fulfilled", {
    request_id: id,
    quantity: 1,
  });
  expect(JSON.stringify(vi.mocked(captureAnalytics).mock.calls)).not.toMatch(
    /Private|AMB-0001|personId/,
  );
});

it("does not report rejected commands or partial delivery as fulfilled", async () => {
  vi.mocked(captureAnalytics).mockClear();
  vi.mocked(runWorkflow).mockRejectedValueOnce(new Error("Failed"));
  await expect(
    runTrackedWorkflow({ data: { action: "return", tags: ["AMB-0001"] } }),
  ).rejects.toThrow("Failed");
  expect(captureAnalytics).not.toHaveBeenCalled();
  vi.mocked(runWorkflow).mockResolvedValueOnce({ tags: ["AMB-0001"] });
  await runTrackedWorkflow({ data: { action: "return", tags: ["AMB-0001"] } });
  expect(captureAnalytics).toHaveBeenCalledExactlyOnceWith("return", {
    quantity: 1,
  });
});

it("records approved requests by id without requester, notes or dates", async () => {
  vi.mocked(captureAnalytics).mockClear();
  vi.mocked(runRequest).mockResolvedValueOnce({ id });
  await runTrackedRequest({
    data: { action: "decideRequest", id, decision: "approved" },
  });
  expect(captureAnalytics).toHaveBeenCalledExactlyOnceWith("request_approved", {
    request_id: id,
  });
});

it("does not report a checkout when every selected panel was left out for maintenance", async () => {
  vi.mocked(captureAnalytics).mockClear();
  vi.mocked(runWorkflow).mockResolvedValueOnce({
    tags: [],
    warnings: ["Panel left out of checkout"],
  });
  await runTrackedWorkflow({
    data: {
      action: "allocate",
      tags: ["SOL-0001"],
      personId: id,
      locationId: id,
    },
  });
  expect(captureAnalytics).not.toHaveBeenCalled();
});
