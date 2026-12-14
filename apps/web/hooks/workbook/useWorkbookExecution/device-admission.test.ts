import {
  createMacroCell,
  createOutputCell,
  createProtocolCell,
  createProtocolDetail,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import {
  __resetProtocolCodeRegistry,
  registerProtocolCodeSource,
} from "~/lib/protocol-code-registry";

import { contract } from "@repo/api/contract";

import { useWorkbookExecution } from "./useWorkbookExecution";

let connections: ReturnType<typeof fifoDevice>[] = [];

vi.mock("~/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: () => ({ connections }),
}));

afterEach(__resetProtocolCodeRegistry);

// A generic driver serializes individual commands, not the measurement they belong to.
function fifoDevice(id: string, holdConfig?: Promise<void>) {
  const commands: string[] = [];
  let active = "";
  let tail: Promise<unknown> = Promise.resolve();
  function execute({
    command,
    params,
  }: {
    command: string;
    params?: { protocol: { label: string }[] };
  }) {
    const run = async () => {
      if (params) active = params.protocol[0].label;
      commands.push(`${command}:${active}`);
      if (commands.length === 1 && command === "SET_CONFIG") await holdConfig;
      return { success: true, data: { active } };
    };
    tail = tail.then(run, run);
    return tail;
  }
  return {
    id,
    label: id,
    family: "generic",
    identity: { family: "generic", raw: {} },
    driver: { execute },
    commands,
  };
}

const secondRun = ["SET_CONFIG:second", "RUN:second", "GET_DATA:second"];
const firstRun = ["SET_CONFIG:first", "RUN:first", "GET_DATA:first"];

it.each([
  ["queues a delayed protocol GET behind the active measurement", false, "resolve"],
  ["runs the queued protocol after SET_CONFIG rejects", false, "reject"],
  [
    "drops a queued protocol after Clear all without interrupting the active measurement",
    false,
    "clear",
  ],
  ["queues Run all resuming after a macro behind the active measurement", true, "resolve"],
] as const)("%s", async (_, resumeAll, action) => {
  const delayed = Promise.withResolvers<void>();
  const config = Promise.withResolvers<void>();
  const slow = fifoDevice("slow", config.promise);
  const fast = fifoDevice("fast");
  connections = [slow, fast];
  const first = createProtocolCell();
  const second = createProtocolCell();
  registerProtocolCodeSource(second.payload.protocolId, () => [{ label: "second" }]);
  if (resumeAll) registerProtocolCodeSource(first.payload.protocolId, () => [{ label: "first" }]);
  const macro = createMacroCell();
  const request = resumeAll
    ? server.mount(contract.macros.executeMacro, {
        body: { success: true, macro_id: macro.payload.macroId, codeSource: "saved", output: {} },
        unblock: delayed.promise,
      })
    : server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({ id: first.payload.protocolId, code: [{ label: "first" }] }),
        unblock: delayed.promise,
      });
  const cells = [createOutputCell({ data: { value: 1 } }), macro, first, second];
  const onCellsChange = vi.fn();
  const { result } = renderHook(() => useWorkbookExecution({ cells, onCellsChange }));
  let pending!: Promise<void>;
  let running!: Promise<void>;
  act(() => {
    pending = resumeAll ? result.current.runAll() : result.current.runCell(first.id);
  });
  await waitFor(() => expect(request.called).toBe(true));
  act(() => {
    running = result.current.runCell(second.id);
  });
  try {
    await waitFor(() => expect(slow.commands).toEqual(["SET_CONFIG:second"]));
    delayed.resolve();
    await waitFor(() => expect(fast.commands).toEqual([...secondRun, ...firstRun]));
    if (action === "clear") act(() => result.current.clearOutputs());
  } finally {
    delayed.resolve();
    if (action === "reject") config.reject(new Error("SET_CONFIG failed"));
    else config.resolve();
    await act(async () => {
      await Promise.all([pending, running]);
    });
  }
  expect(slow.commands).toEqual([
    ...(action === "reject" ? ["SET_CONFIG:second"] : secondRun),
    ...(action === "clear" ? [] : firstRun),
    ...(resumeAll ? secondRun : []),
  ]);
  if (action === "clear") {
    expect(result.current.executionStates).toEqual({});
    expect(onCellsChange).toHaveBeenCalledTimes(1);
  }
  expect(result.current.isDeviceBusy).toBe(false);
});
