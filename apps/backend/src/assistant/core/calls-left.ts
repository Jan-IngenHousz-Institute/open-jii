import { z } from "zod";

/** From here on the model is told to finish. Before, a warning would only make it hurry. */
const FEW_CALLS = 4;

const RAN_OUT =
  "You have run out of steps in this answer, so no tool can be used any more. Answer with what the tools have found. If something that was asked for is missing, say that you ran out of steps before you got to it, and suggest a narrower question that would. This is not a fault of openJII: never say because of it that a chart, a calculation or any other feature is missing or not available.";

const zToolResult = z.record(z.string(), z.unknown());

/**
 * A tool's result with what the model has to know about the calls that are left after it. The last
 * call can only answer.
 */
export function withCallsLeft(result: string, callsLeft: number): string {
  if (callsLeft > FEW_CALLS) return result;
  const toolsLeft = callsLeft - 1;
  const steps =
    toolsLeft > 0
      ? `You can use a tool ${toolsLeft === 1 ? "once" : `${toolsLeft} times`} more in this answer. If you do not have the number or the chart that was asked for yet, get it now. Leave out checks of units and background that nobody asked for.`
      : RAN_OUT;
  return JSON.stringify({ steps, ...zToolResult.parse(JSON.parse(result)) });
}
