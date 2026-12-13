import type { RequestCommand } from "../../equipment/core/models/request.ts";
import type { WorkflowInput } from "../../equipment/core/models/workflow.ts";
import { runWorkflow } from "../../equipment/presentation/register.functions.ts";
import { runRequest } from "../../equipment/presentation/requests.functions.ts";
import { captureAnalytics } from "./analytics-client.ts";

export async function runTrackedWorkflow({ data }: { data: WorkflowInput }) {
  const result = await runWorkflow({ data });
  if (data.action === "allocate" && result.tags.length > 0)
    captureAnalytics("checkout", { quantity: result.tags.length });
  if (data.action === "return") captureAnalytics("return", { quantity: result.tags.length });
  if (data.action === "reportError")
    captureAnalytics("fault_reported", { quantity: result.tags.length });
  if (result.fulfilledRequest)
    captureAnalytics("request_fulfilled", {
      request_id: result.fulfilledRequest.id,
      quantity: result.fulfilledRequest.quantity,
    });
  return result;
}

export async function runTrackedRequest({ data }: { data: RequestCommand }) {
  const result = await runRequest({ data });
  if (data.action === "createRequest" && "id" in result)
    captureAnalytics("request_created", {
      request_id: result.id,
      quantity: data.quantity,
    });
  if (data.action === "decideRequest" && data.decision === "approved")
    captureAnalytics("request_approved", { request_id: data.id });
  if (data.action === "checkoutReservation" && "tags" in result && result.tags.length > 0) {
    captureAnalytics("checkout", { quantity: result.tags.length });
    if (result.fulfilledRequest)
      captureAnalytics("request_fulfilled", {
        request_id: result.fulfilledRequest.id,
        quantity: result.fulfilledRequest.quantity,
      });
  }
  return result;
}
