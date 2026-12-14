import {
  createCommandCell,
  createOutputCell,
  createProtocolCell,
  createProtocolDetail,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

const execute = vi.fn();
vi.mock("~/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: () => ({
    connections: [
      {
        id: "device",
        label: "Device #1",
        family: "generic",
        identity: { family: "generic", raw: {} },
        driver: { execute },
      },
    ],
    isConnecting: false,
    connect: vi.fn(),
    disconnectDevice: vi.fn(),
    disconnectAll: vi.fn(),
  }),
}));

it("keeps run controls disabled after clearing until the entire device protocol settles", async () => {
  const config = Promise.withResolvers<{ success: boolean }>();
  const data = Promise.withResolvers<{ success: boolean; data: { value: number } }>();
  execute
    .mockReturnValueOnce(config.promise)
    .mockResolvedValueOnce({ success: true })
    .mockReturnValueOnce(data.promise)
    .mockResolvedValue({ success: true, data: { battery: 95 } });
  const protocol = createProtocolDetail({ family: "generic", code: [{ label: "first" }] });
  const first = createProtocolCell({
    payload: { protocolId: protocol.id, version: 1, name: "First" },
  });
  const output = createOutputCell({ producedBy: first.id, data: { value: 1 } });
  const next = createCommandCell({ payload: { name: "Second" } });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  server.mount(contract.protocols.getProtocol, { body: protocol });
  const user = userEvent.setup();
  render(
    <WorkbookDraftEditor id="workbook" name="Draft" initialCells={[first, output, next]} canEdit />,
  );
  const button = (name: string) => screen.getByRole("button", { name });
  const runAll = "iot.workbookBar.runAll";
  const clear = "iot.workbookBar.clearAll";
  await user.click(button(runAll));
  await waitFor(() =>
    expect(execute).toHaveBeenCalledWith({
      command: "SET_CONFIG",
      params: { protocol: protocol.code },
    }),
  );
  await user.click(button(clear));
  for (const name of [runAll, "Run First", "Run Second"]) {
    expect(button(name)).toBeDisabled();
    await user.click(button(name));
  }
  expect(execute).toHaveBeenCalledTimes(1);

  await act(async () => {
    config.resolve({ success: true });
    await config.promise;
  });
  expect(execute).toHaveBeenNthCalledWith(2, { command: "RUN" });
  expect(execute).toHaveBeenNthCalledWith(3, { command: "GET_DATA" });
  expect(button(runAll)).toBeDisabled();
  expect(button("Run Second")).toBeDisabled();
  await act(async () => {
    data.resolve({ success: true, data: { value: 2 } });
    await data.promise;
  });
  expect(execute).toHaveBeenCalledTimes(3);
  expect(button(clear)).toBeDisabled();
  expect(button(runAll)).toBeEnabled();
  expect(button("Run Second")).toBeEnabled();
  await user.click(button("Run Second"));
  expect(execute).toHaveBeenCalledTimes(4);
});
