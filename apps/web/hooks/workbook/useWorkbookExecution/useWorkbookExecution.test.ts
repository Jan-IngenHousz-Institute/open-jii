import {
  createBranchCell,
  createCommandCell,
  createMacroCell,
  createMarkdownCell,
  createOutputCell,
  createProtocol,
  createProtocolCell,
  createQuestionCell,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { renderHook, act, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  __resetProtocolCodeRegistry,
  registerProtocolCodeSource,
} from "~/lib/protocol-code-registry";

import { contract } from "@repo/api/contract";
import type { QuestionCell, WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";

import type { IotDeviceConnection } from "../../iot/useIotConnections/useIotConnections";
import { useWorkbookExecution } from "./useWorkbookExecution";

const mockExecuteProtocol = vi.fn();
const mockExecuteCommand = vi.fn();
const mockConnect = vi.fn();
const mockDisconnect = vi.fn();

// One entry per connected device; single-entry = legacy single-device runs.
function mockConnection(id: string, label: string): IotDeviceConnection {
  return {
    id,
    label,
    family: "multispeq" as const,
    identity: { family: "multispeq" as const, name: label, raw: {} },
    driver: {} as IotDeviceConnection["driver"],
  };
}
let mockConnections: IotDeviceConnection[] = [];

vi.mock("~/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: () => ({
    connections: mockConnections,
    isConnecting: false,
    error: null,
    connect: mockConnect,
    disconnectDevice: vi.fn(),
    disconnectAll: mockDisconnect,
  }),
}));

vi.mock("~/hooks/iot/useIotProtocolExecution/useIotProtocolExecution", () => ({
  executeProtocolWithDriver: (_driver: unknown, _family: unknown, code: unknown): unknown =>
    mockExecuteProtocol(code) as unknown,
  executeCommandWithDriver: (_driver: unknown, command: unknown): unknown =>
    mockExecuteCommand(command) as unknown,
}));

function setMockConnected(connected: boolean) {
  mockConnections = connected ? [mockConnection("dev-1", "Device #1")] : [];
}

function renderExecution(
  cells: WorkbookCell[],
  overrides: Partial<Parameters<typeof useWorkbookExecution>[0]> = {},
) {
  const onCellsChange = vi.fn();
  const result = renderHook(() =>
    useWorkbookExecution({
      cells,
      onCellsChange,
      ...overrides,
    }),
  );
  return { ...result, onCellsChange };
}

function findOutput(cells: WorkbookCell[], producedBy?: string) {
  const output = cells.find(
    (c) => c.type === "output" && (producedBy ? c.producedBy === producedBy : true),
  );
  if (output?.type !== "output") return undefined;
  return output;
}

describe("useWorkbookExecution", () => {
  beforeEach(() => {
    mockConnections = [];
    mockExecuteProtocol.mockReset();
    mockExecuteCommand.mockReset();
    mockConnect.mockReset();
    mockDisconnect.mockReset();
    __resetProtocolCodeRegistry();
  });

  it("exposes role-neutral presentation metadata for every connected device", () => {
    mockConnections = [
      {
        ...mockConnection("connection-1", "Device #2"),
        ordinal: 2,
        family: "ambit",
        identity: {
          family: "ambit",
          name: "Canopy probe",
          deviceId: "AMB-42",
          raw: {},
        },
      },
    ];

    const { result } = renderExecution([]);

    expect(result.current.connectedDevices).toEqual([
      {
        id: "connection-1",
        label: "Device #2",
        ordinal: 2,
        family: "ambit",
        name: "Canopy probe",
        stableId: "AMB-42",
      },
    ]);
  });

  it("clearOutputs removes all output cells", () => {
    const proto = createProtocolCell();
    const output = createOutputCell({ producedBy: proto.id });
    const macro = createMacroCell();
    const cells: WorkbookCell[] = [proto, output, macro];

    const { result, onCellsChange } = renderExecution(cells);

    act(() => result.current.clearOutputs());

    const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
    expect(updated.every((c) => c.type !== "output")).toBe(true);
    expect(updated).toHaveLength(2);
  });

  describe("runCell - protocol", () => {
    it("errors when protocol has no code", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell).toBeDefined();
      expect(outputCell?.messages).toContain("Invalid or missing protocol JSON");
    });

    it("errors when no device is connected", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      setMockConnected(false);

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.messages).toEqual(
        expect.arrayContaining([expect.stringContaining("No device connected")]),
      );
    });

    it("executes protocol and produces output cell", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 42 });

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.data).toEqual({ measurement: 42 });
      expect(outputCell?.producedBy).toBe(proto.id);
    });

    it("fans out to every connected device and records per-device results", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockConnections = [
        mockConnection("dev-1", "Mock MultispeQ 1"),
        mockConnection("dev-2", "Mock MultispeQ 2"),
        mockConnection("dev-3", "Mock MultispeQ 3"),
        mockConnection("dev-4", "Mock MultispeQ 4"),
      ];
      // Device 3 fails; the round still completes with the other three.
      mockExecuteProtocol
        .mockResolvedValueOnce({ device_id: "mock-1" })
        .mockResolvedValueOnce({ device_id: "mock-2" })
        .mockRejectedValueOnce(new Error("Mock device failure (simulated)"))
        .mockResolvedValueOnce({ device_id: "mock-4" });

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      expect(mockExecuteProtocol).toHaveBeenCalledTimes(4);
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      // Primary data mirrors the first successful device for macro cells.
      expect(outputCell?.data).toEqual({ device_id: "mock-1" });
      const identified = (label: string) => ({
        deviceLabel: label,
        deviceName: label,
        family: "multispeq",
      });
      expect(outputCell?.deviceResults).toEqual([
        { deviceId: "dev-1", ...identified("Mock MultispeQ 1"), data: { device_id: "mock-1" } },
        { deviceId: "dev-2", ...identified("Mock MultispeQ 2"), data: { device_id: "mock-2" } },
        {
          deviceId: "dev-3",
          ...identified("Mock MultispeQ 3"),
          error: "Mock device failure (simulated)",
        },
        { deviceId: "dev-4", ...identified("Mock MultispeQ 4"), data: { device_id: "mock-4" } },
      ]);
      expect(outputCell?.messages).toEqual([
        "Mock MultispeQ 3 · MultispeQ: Mock device failure (simulated)",
      ]);
    });

    it("keeps the primary single-device data shape and retains its identity", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 42 });

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.deviceResults).toEqual([
        {
          deviceId: "dev-1",
          deviceLabel: "Device #1",
          deviceName: "Device #1",
          family: "multispeq",
          data: { measurement: 42 },
        },
      ]);
      expect(outputCell?.messages).toEqual([]);
    });

    it("retains a stable hardware id for an unnamed single-device result", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockConnections = [
        {
          ...mockConnection("connection-1", "Device #1"),
          ordinal: 1,
          identity: {
            family: "multispeq",
            deviceId: "MSQ-42",
            raw: {},
          },
        },
      ];
      mockExecuteProtocol.mockResolvedValue({ measurement: 42 });

      const { result, onCellsChange } = renderExecution([proto]);
      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated)?.deviceResults).toEqual([
        {
          deviceId: "connection-1",
          deviceLabel: "MSQ-42",
          deviceName: undefined,
          family: "multispeq",
          data: { measurement: 42 },
        },
      ]);
    });

    it("errors the cell when every device fails", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockConnections = [
        mockConnection("dev-1", "Mock MultispeQ 1"),
        mockConnection("dev-2", "Mock MultispeQ 2"),
      ];
      mockExecuteProtocol.mockRejectedValue(new Error("device not open"));

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.data).toBeUndefined();
      expect(outputCell?.deviceResults).toHaveLength(2);
      expect(outputCell?.messages).toEqual([
        "Mock MultispeQ 1 · MultispeQ: device not open",
        "Mock MultispeQ 2 · MultispeQ: device not open",
      ]);
    });

    it("disambiguates named and unnamed same-family failures with product and stable/ordinal context", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockConnections = [
        {
          ...mockConnection("connection-1", "Canopy sensor"),
          ordinal: 1,
          family: "ambit",
          identity: {
            family: "ambit",
            name: "Canopy sensor",
            deviceId: "AMB-42",
            raw: {},
          },
        },
        {
          ...mockConnection("connection-2", "Device #2"),
          ordinal: 2,
          family: "ambit",
          identity: { family: "ambit", raw: {} },
        },
      ];
      mockExecuteProtocol
        .mockRejectedValueOnce(new Error("named device failed"))
        .mockRejectedValueOnce(new Error("unnamed device failed"));

      const { result, onCellsChange } = renderExecution([proto]);
      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated)?.messages).toEqual([
        "Canopy sensor · Ambit · AMB-42: named device failed",
        "Ambit · Device #2: unnamed device failed",
      ]);
    });

    it("runs the live editor code directly, without re-fetching from the server", async () => {
      // Fixes the stale-protocol bug at the source: the device runs exactly the
      // code currently in the editor, with no backend round-trip, so a debounced,
      // not-yet-saved edit is never bypassed in favour of an older saved version.
      const proto = createProtocolCell();
      const liveCode = [{ _protocol_set_: [{ label: "live" }] }];

      // The server holds a different (older) version that must NOT be read.
      const getProtocolSpy = server.mount(contract.protocols.getProtocol, {
        body: createProtocol({
          id: proto.payload.protocolId,
          code: [{ _protocol_set_: [{ label: "old" }] }],
        }),
      });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 1 });

      registerProtocolCodeSource(proto.payload.protocolId, () => liveCode);

      const { result } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      expect(mockExecuteProtocol).toHaveBeenCalledWith(liveCode);
      expect(getProtocolSpy.called).toBe(false);
    });

    it("runs an emptied live editor as-is instead of reviving the stale saved code", async () => {
      const proto = createProtocolCell();

      const getProtocolSpy = server.mount(contract.protocols.getProtocol, {
        body: createProtocol({
          id: proto.payload.protocolId,
          code: [{ _protocol_set_: [{ label: "old" }] }],
        }),
      });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 1 });

      registerProtocolCodeSource(proto.payload.protocolId, () => []);

      const { result } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      expect(mockExecuteProtocol).toHaveBeenCalledWith([]);
      expect(getProtocolSpy.called).toBe(false);
    });

    it("falls back to the saved protocol when the live code is not runnable records", async () => {
      const proto = createProtocolCell();
      const savedCode = [{ _protocol_set_: [{ label: "saved" }] }];

      server.mount(contract.protocols.getProtocol, {
        body: createProtocol({ id: proto.payload.protocolId, code: savedCode }),
      });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 1 });

      registerProtocolCodeSource(
        proto.payload.protocolId,
        () => ["not", "records"] as unknown as Record<string, unknown>[],
      );

      const { result } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      expect(mockExecuteProtocol).toHaveBeenCalledWith(savedCode);
    });

    it("falls back to fetching the saved protocol when no editor is mounted", async () => {
      const proto = createProtocolCell();
      const savedCode = [{ _protocol_set_: [{ label: "saved" }] }];
      server.mount(contract.protocols.getProtocol, {
        body: createProtocol({ id: proto.payload.protocolId, code: savedCode }),
      });
      setMockConnected(true);
      mockExecuteProtocol.mockResolvedValue({ measurement: 1 });

      // No code source registered (e.g. the cell's editor is not mounted).
      const { result } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      expect(mockExecuteProtocol).toHaveBeenCalledWith(savedCode);
    });

    it("captures protocol execution errors", async () => {
      const proto = createProtocolCell();
      const protocol = createProtocol({
        id: proto.payload.protocolId,
        code: [{ _protocol_set_: [] }],
      });
      server.mount(contract.protocols.getProtocol, { body: protocol });
      setMockConnected(true);
      mockExecuteProtocol.mockRejectedValue(new Error("Device timed out"));

      const { result, onCellsChange } = renderExecution([proto]);

      await act(() => result.current.runCell(proto.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.messages).toContain("Device timed out");
    });
  });

  describe("runCell - inline command", () => {
    it("rejects new starts after clearing until the last device settles, even on failure", async () => {
      mockConnections = [mockConnection("a", "First"), mockConnection("b", "Second")];
      const last = Promise.withResolvers<void>();
      mockExecuteCommand.mockResolvedValueOnce({ value: 1 }).mockReturnValueOnce(last.promise);
      const command = createCommandCell();
      const { result, onCellsChange } = renderExecution([command]);
      let pending!: Promise<void>;
      act(() => {
        pending = result.current.runCell(command.id);
      });
      act(() => result.current.clearOutputs());
      expect(result.current.isDeviceBusy).toBe(true);
      await act(() => result.current.runAll());
      await act(() => result.current.runCell(command.id));
      expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
      await act(async () => {
        last.reject(new Error("Device disconnected"));
        await pending;
      });
      expect(result.current.isDeviceBusy).toBe(false);
      expect(result.current.executionStates).toEqual({});
      expect(onCellsChange).toHaveBeenCalledTimes(1);
    });

    it("sends a raw string command and wraps a scalar response", async () => {
      const cmd = createCommandCell({ payload: { format: "string", content: "battery" } });
      setMockConnected(true);
      mockExecuteCommand.mockResolvedValue("87%");

      const { result, onCellsChange } = renderExecution([cmd]);
      await act(() => result.current.runCell(cmd.id));

      expect(mockExecuteCommand).toHaveBeenCalledWith("battery");
      const outputCell = findOutput(onCellsChange.mock.calls[0][0] as WorkbookCell[]);
      expect(outputCell?.data).toEqual({ response: "87%" });
    });

    it("parses a JSON command before sending and passes object responses through", async () => {
      const cmd = createCommandCell({ payload: { format: "json", content: '[{"c":1}]' } });
      setMockConnected(true);
      mockExecuteCommand.mockResolvedValue({ ok: true });

      const { result, onCellsChange } = renderExecution([cmd]);
      await act(() => result.current.runCell(cmd.id));

      expect(mockExecuteCommand).toHaveBeenCalledWith([{ c: 1 }]);
      const outputCell = findOutput(onCellsChange.mock.calls[0][0] as WorkbookCell[]);
      expect(outputCell?.data).toEqual({ ok: true });
    });

    it("records an error when no device is connected", async () => {
      const cmd = createCommandCell({ payload: { format: "string", content: "hello" } });
      setMockConnected(false);

      const { result, onCellsChange } = renderExecution([cmd]);
      await act(() => result.current.runCell(cmd.id));

      const outputCell = findOutput(onCellsChange.mock.calls[0][0] as WorkbookCell[]);
      expect(outputCell?.messages).toEqual(
        expect.arrayContaining([expect.stringContaining("No device connected")]),
      );
      expect(mockExecuteCommand).not.toHaveBeenCalled();
    });

    it("records an error when inline content is invalid JSON", async () => {
      const cmd = createCommandCell({ payload: { format: "json", content: "{not json" } });
      setMockConnected(true);

      const { result, onCellsChange } = renderExecution([cmd]);
      await act(() => result.current.runCell(cmd.id));

      const outputCell = findOutput(onCellsChange.mock.calls[0][0] as WorkbookCell[]);
      expect(outputCell?.messages?.length).toBeGreaterThan(0);
      expect(mockExecuteCommand).not.toHaveBeenCalled();
    });

    it("captures a device error when the command execution throws", async () => {
      const cmd = createCommandCell({ payload: { format: "string", content: "battery" } });
      setMockConnected(true);
      mockExecuteCommand.mockRejectedValue(new Error("Command timed out"));

      const { result, onCellsChange } = renderExecution([cmd]);
      await act(() => result.current.runCell(cmd.id));

      const outputCell = findOutput(onCellsChange.mock.calls[0][0] as WorkbookCell[]);
      expect(outputCell?.messages).toContain("Command timed out");
    });
  });

  describe("runCell - non-executable cell", () => {
    it("leaves the cells unchanged when dispatching a markdown cell", async () => {
      const md = createMarkdownCell({ id: "md-1", content: "# Notes" });
      const { result, onCellsChange } = renderExecution([md]);

      await act(() => result.current.runCell(md.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(updated).toEqual([md]);
    });
  });

  describe("runCell - macro", () => {
    it("errors when no preceding output data", async () => {
      const macro = createMacroCell();
      const { result, onCellsChange } = renderExecution([macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.messages).toEqual(
        expect.arrayContaining([expect.stringContaining("No measurement data available")]),
      );
    });

    it("keeps each saved macro ID when the same cell is retargeted", async () => {
      const first = createMacroCell();
      const second = createMacroCell({ id: first.id });
      const output = createOutputCell({ data: { value: 1 } });
      const onCellsChange = vi.fn();
      const { result, rerender } = renderHook(
        (cell: typeof first) => useWorkbookExecution({ cells: [output, cell], onCellsChange }),
        { initialProps: first },
      );
      for (const cell of [first, second]) {
        rerender(cell);
        const saved = server.mount(contract.macros.executeMacro, {
          body: { success: true, codeSource: "saved", macro_id: cell.payload.macroId, output: {} },
        });
        await act(() => result.current.runCell(cell.id));
        expect(saved.params.id).toBe(cell.payload.macroId);
      }
      expect(result.current.executionStates[first.id].macroRuns).toEqual([
        { executionOrder: 1, codeSource: "saved", macroId: first.payload.macroId, success: true },
        { executionOrder: 2, codeSource: "saved", macroId: second.payload.macroId, success: true },
      ]);
    });

    it("keeps each inline failure and saved retry separate from the output data", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({ producedBy: proto.id, data: { light: 23 } });
      const macro = createMacroCell();
      const failure = {
        success: false,
        codeSource: "inline",
        codeHash: "a".repeat(64),
        error: "Input unavailable",
        errorKind: "missing_input",
        message: "Input unavailable",
        missingKey: "light_value",
        availableInputKeys: ["light"],
      };
      server.mount(contract.macros.executeMacroInline, {
        body: { ...failure, macro_id: crypto.randomUUID() },
      });
      const saved = {
        success: true,
        codeSource: "saved",
        codeHash: "b".repeat(64),
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      const fallback = server.mount(contract.macros.executeMacro, {
        body: { ...saved, macro_id: macro.payload.macroId, output: { value: 23 } },
      });
      const { result, onCellsChange } = renderExecution([proto, output, macro]);
      const unregister = result.current.registerDraftMacro(macro.id, {
        ...macro.payload,
        code: 'output["value"] = json["light_value"]',
      });
      await act(() => result.current.runCell(macro.id));
      expect(result.current.executionStates[macro.id]).toMatchObject({
        status: "error",
        error: "Input unavailable (missing input: light_value)",
      });
      expect(fallback.called).toBe(false);

      unregister();
      await act(() => result.current.runCell(macro.id));
      expect(fallback.params.id).toBe(macro.payload.macroId);
      expect(result.current.executionStates[macro.id].macroRuns).toEqual([
        { ...failure, macroId: macro.payload.macroId, executionOrder: 1 },
        { ...saved, macroId: macro.payload.macroId, executionOrder: 2 },
      ]);
      const updated = onCellsChange.mock.calls[1][0] as WorkbookCell[];
      expect(findOutput(updated, macro.id)?.data).toEqual({ value: 23 });
    });

    it("uses one editor revision for all devices and records both outcomes", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { value: 1 },
        deviceResults: [
          { deviceId: "a", deviceLabel: "A", data: { value: 1 } },
          { deviceId: "b", deviceLabel: "B", data: { value: 2 } },
        ],
      });
      const macro = createMacroCell();
      const { result } = renderExecution([proto, output, macro]);
      result.current.registerDraftMacro(macro.id, { ...macro.payload, code: "first" });
      let count = 0;
      const inline = server.mount(contract.macros.executeMacroInline, {
        body: () => {
          result.current.registerDraftMacro(macro.id, { ...macro.payload, code: "changed" });
          const revision = {
            macro_id: crypto.randomUUID(),
            codeHash: "a".repeat(64),
            codeSource: "inline",
          };
          return ++count === 1
            ? { ...revision, success: true, output: { value: 1 } }
            : { ...revision, success: false, error: "Timeout", errorKind: "timeout" };
        },
      });
      await act(() => result.current.runCell(macro.id));
      expect(inline.calls.map(({ body }) => body)).toMatchObject([
        { code: btoa("first"), data: { value: 1 } },
        { code: btoa("first"), data: { value: 2 } },
      ]);
      expect(result.current.executionStates[macro.id].macroRuns).toMatchObject([
        { executionOrder: 1, deviceId: "a", success: true, codeSource: "inline" },
        { executionOrder: 1, deviceId: "b", success: false, errorKind: "timeout" },
      ]);
    });

    it("never substitutes a saved script for a cleared editor", async () => {
      const macro = createMacroCell();
      const output = createOutputCell({ data: { value: 1 } });
      const { result } = renderExecution([output, macro]);
      result.current.registerDraftMacro(macro.id, { ...macro.payload, code: "" });
      const fallback = server.mount(contract.macros.executeMacro);
      const inline = server.mount(contract.macros.executeMacroInline, { status: 400 });
      await act(() => result.current.runAll());
      expect(inline.body).toMatchObject({ code: "" });
      expect(fallback.called).toBe(false);
      const state = result.current.executionStates[macro.id];
      expect(state.status).toBe("error");
      expect(state.error).toBeTruthy();
      expect(state.macroRuns).toEqual([
        {
          executionOrder: 1,
          macroId: macro.payload.macroId,
          codeSource: "inline",
          success: false,
          error: state.error,
        },
      ]);
    });

    it.each([
      [
        400,
        { message: "private input" },
        "The macro request was not accepted. Check the macro code and the inputs from earlier cells.",
      ],
      [403, { message: "private input" }, "You no longer have access to this macro."],
      [404, { message: "private input" }, "Macro not found."],
      [413, { message: "private input" }, "The macro code or its data is too large"],
      [
        429,
        { statusCode: 429, message: "ThrottlerException" },
        "Too many macro runs. Wait a minute and run again.",
      ],
      [
        429,
        { defined: false, code: "TOO_MANY_REQUESTS", status: 429, message: "Concurrent limit" },
        "Too many macro runs. Wait a minute and run again.",
      ],
      [503, { message: "private upstream failure" }, "Could not reach the macro runner"],
      [0, null, "Could not reach the macro runner"],
    ] as const)(
      "keeps only safe text for a request failure (%i, %j)",
      async (status, body, message) => {
        const macro = createMacroCell();
        const { result, onCellsChange } = renderExecution([
          createOutputCell({ data: { value: 1 } }),
          macro,
        ]);
        result.current.registerDraftMacro(macro.id, { ...macro.payload, code: "draft" });
        if (status) server.mount(contract.macros.executeMacroInline, { status, body });
        else
          server.use(
            http.post(`${API_URL}/api/v1/macros/execute-inline`, () => HttpResponse.error()),
          );
        await act(() => result.current.runCell(macro.id));
        expect(result.current.executionStates[macro.id]).toMatchObject({
          error: message,
          macroRuns: [{ success: false, codeSource: "inline", error: message }],
        });
        const cells = onCellsChange.mock.calls[0][0] as WorkbookCell[];
        expect(findOutput(cells, macro.id)?.messages).toEqual([message]);
      },
    );

    it.each([
      ["saved", { value: 1 }],
      ["inline", 42],
    ] as const)(
      "reports a neutral 400 for %s execution with input %j",
      async (codeSource, data) => {
        const macro = createMacroCell();
        const { result, onCellsChange } = renderExecution([createOutputCell({ data }), macro]);
        const rejected = { status: 400, body: { message: "private input" } };
        const request =
          codeSource === "inline"
            ? server.mount(contract.macros.executeMacroInline, rejected)
            : server.mount(contract.macros.executeMacro, rejected);
        if (codeSource === "inline") {
          result.current.registerDraftMacro(macro.id, {
            ...macro.payload,
            code: "output.value = 1",
          });
        }
        await act(() => result.current.runCell(macro.id));
        expect(request.body).toMatchObject({ data });
        const error =
          "The macro request was not accepted. Check the macro code and the inputs from earlier cells.";
        expect(result.current.executionStates[macro.id]).toMatchObject({
          error,
          macroRuns: [{ success: false, codeSource, macroId: macro.payload.macroId, error }],
        });
        const cells = onCellsChange.mock.calls[0][0] as WorkbookCell[];
        expect(findOutput(cells, macro.id)?.messages).toEqual([error]);
      },
    );

    it("does not mistake an unrelated TypeError for a network failure", async () => {
      const macro = createMacroCell();
      const { result } = renderExecution([createOutputCell({ data: { value: 1 } }), macro]);
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("private detail"));
      try {
        await act(() => result.current.runCell(macro.id));
        expect(result.current.executionStates[macro.id].error).toBe("Macro execution failed");
      } finally {
        fetch.mockRestore();
      }
    });

    it.each([
      ["runCell", "clearOutputs"],
      ["runAll", "clearOutputs"],
      ["runAll", "runAll"],
    ] as const)(
      "ignores a pending %s macro after %s resets execution order",
      async (start, reset) => {
        const macro = createMacroCell();
        const { result, onCellsChange } = renderExecution([
          createOutputCell({ data: { value: 1 } }),
          macro,
        ]);
        result.current.registerDraftMacro(macro.id, { ...macro.payload, code: "draft" });
        let release!: () => void;
        const unblock = new Promise<void>((resolve) => (release = resolve));
        const first = server.mount(contract.macros.executeMacroInline, {
          unblock,
          ...(start === "runCell"
            ? { body: { success: true, codeSource: "inline", output: { value: 1 } } }
            : { status: 413 }),
        });
        let pending!: Promise<void>;
        act(() => {
          pending =
            start === "runCell" ? result.current.runCell(macro.id) : result.current.runAll();
        });
        try {
          await waitFor(() => expect(first.called).toBe(true));
          server.mount(contract.macros.executeMacroInline, {
            body: { success: true, codeSource: "inline", output: { value: 2 } },
          });
          if (reset === "clearOutputs") act(() => result.current.clearOutputs());
          else await act(() => result.current.runAll());
        } finally {
          release();
          await act(() => pending);
        }
        expect(result.current.isRunningAll).toBe(false);
        expect(onCellsChange).toHaveBeenCalledTimes(1);
        const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
        if (reset === "clearOutputs") {
          expect(result.current.executionStates).toEqual({});
          expect(updated).toEqual([macro]);
        } else {
          const state = result.current.executionStates[macro.id];
          expect(state.status).toBe("completed");
          expect(state.macroRuns).toEqual([
            {
              executionOrder: 1,
              macroId: macro.payload.macroId,
              codeSource: "inline",
              success: true,
            },
          ]);
          expect(findOutput(updated, macro.id)?.data).toEqual({ value: 2 });
        }
      },
    );

    it("drops a completion that arrives after twenty newer execution orders", async () => {
      const macro = createMacroCell();
      const { result } = renderExecution([createOutputCell({ data: { value: 1 } }), macro]);
      let release!: () => void;
      const unblock = new Promise<void>((resolve) => (release = resolve));
      const first = server.mount(contract.macros.executeMacro, { status: 413, unblock });
      let delayed!: Promise<void>;
      act(() => {
        delayed = result.current.runCell(macro.id);
      });
      try {
        await waitFor(() => expect(first.called).toBe(true));
        server.mount(contract.macros.executeMacro, { status: 429 });
        for (let i = 0; i < 20; i++) await act(() => result.current.runCell(macro.id));
      } finally {
        release();
        await act(() => delayed);
      }
      const runs = result.current.executionStates[macro.id].macroRuns;
      expect(runs?.map((run) => run.executionOrder)).toEqual(
        Array.from({ length: 20 }, (_, i) => i + 2),
      );
    });

    it("keeps all device failures from only the last twenty execution orders", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { value: 1 },
        deviceResults: [
          { deviceId: "a", deviceLabel: "A", data: { value: 1 } },
          { deviceId: "b", deviceLabel: "B", data: { value: 2 } },
        ],
      });
      const macro = createMacroCell();
      const { result } = renderExecution([proto, output, macro]);
      server.mount(contract.macros.executeMacro, { status: 413 });
      for (let i = 0; i < 21; i++) await act(() => result.current.runCell(macro.id));
      const runs = result.current.executionStates[macro.id].macroRuns;
      expect(runs).toHaveLength(40);
      expect(runs?.[0]).toMatchObject({
        executionOrder: 2,
        deviceId: "a",
        codeSource: "saved",
        success: false,
      });
      expect(runs?.at(-1)).toMatchObject({ executionOrder: 21, deviceId: "b" });
      expect(runs?.every((run) => run.error)).toBe(true);
    });

    it("executes macro with preceding output data", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { chlorophyll: 35 },
      });
      const macro = createMacroCell();

      server.mount(contract.macros.executeMacro, {
        body: {
          macro_id: macro.payload.macroId,
          success: true,
          output: { result: 99 },
        },
      });

      const { result, onCellsChange } = renderExecution([proto, output, macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      expect(macroOutput?.data).toEqual({ result: 99 });
    });

    it("sends named upstream outputs and $device in the macro context", async () => {
      setMockConnected(true);
      const proto = createProtocolCell({
        id: "proto-base",
        payload: { protocolId: crypto.randomUUID(), version: 1, name: "Baseline" },
      });
      const raw = { sample: [{ value: 0.8 }] };
      const output = createOutputCell({
        producedBy: "proto-base",
        data: raw,
        deviceResults: [
          {
            deviceId: "dev-1",
            deviceLabel: "Device #1",
            family: "multispeq",
            deviceName: "Plot probe",
            data: raw,
          },
        ],
      });
      const question = createQuestionCell({
        id: "q-note",
        name: "Note",
        answer: "ok",
        isAnswered: true,
      });
      const macro = createMacroCell();

      let capturedBody: { data?: unknown; context?: Record<string, unknown> } | undefined;
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          capturedBody = (await request.json()) as typeof capturedBody;
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { done: true },
          });
        }),
      );

      const { result, onCellsChange } = renderExecution([proto, output, question, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(capturedBody?.data).toEqual(raw);
      expect(capturedBody?.context?.baseline).toEqual({ value: 0.8 });
      expect(capturedBody?.context?.note).toEqual({ answer: "ok" });
      expect(capturedBody?.context?.$device).toMatchObject({ family: "multispeq", index: 0 });
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated, macro.id)?.deviceResults).toEqual([
        {
          deviceId: "dev-1",
          deviceLabel: "Device #1",
          family: "multispeq",
          deviceName: "Plot probe",
          data: { done: true },
        },
      ]);
    });

    it("runs a ctx-only macro without a preceding measurement", async () => {
      const question = createQuestionCell({
        id: "q-only",
        name: "Threshold",
        answer: "42",
        isAnswered: true,
      });
      const macro = createMacroCell();

      let capturedBody: { data?: unknown; context?: Record<string, unknown> } | undefined;
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          capturedBody = (await request.json()) as typeof capturedBody;
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { threshold: 42 },
          });
        }),
      );

      const { result, onCellsChange } = renderExecution([question, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(capturedBody?.data).toEqual({});
      expect(capturedBody?.context?.threshold).toEqual({ answer: "42" });
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated, macro.id)?.data).toEqual({ threshold: 42 });
    });

    it("fails an empty envelope through the macro error path without invoking the macro", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { sample: [] },
      });
      const macro = createMacroCell();
      const executeRequest = vi.fn();
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, () => {
          executeRequest();
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { shouldNotRun: true },
          });
        }),
      );

      const { result, onCellsChange } = renderExecution([proto, output, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(executeRequest).not.toHaveBeenCalled();
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated, macro.id)?.messages).toEqual([
        expect.stringContaining("empty-envelope"),
      ]);
      expect(output.data).toEqual({ sample: [] });
    });

    it.each([
      ["empty", []],
      ["multi-item", [{ phi2: 0.8 }, { phi2: 0.2 }]],
    ])("keeps a %s root array whole for macro json and ctx", async (_label, rootArray) => {
      const proto = createProtocolCell({
        id: "proto-array",
        payload: { protocolId: crypto.randomUUID(), version: 1, name: "Scan" },
      });
      const output = createOutputCell({ producedBy: proto.id, data: rootArray });
      const macro = createMacroCell();
      let capturedBody: { data?: unknown; context?: Record<string, unknown> } | undefined;
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          capturedBody = (await request.json()) as typeof capturedBody;
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { ok: true },
          });
        }),
      );

      const { result } = renderExecution([proto, output, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(capturedBody?.data).toEqual(rootArray);
      expect(capturedBody?.context?.scan).toEqual(rootArray);
      expect(output.data).toEqual(rootArray);
    });

    it("scopes each per-device macro run's ctx to that device's results", async () => {
      const proto = createProtocolCell({
        id: "proto-scan",
        payload: { protocolId: crypto.randomUUID(), version: 1, name: "Scan" },
      });
      const output = createOutputCell({
        producedBy: "proto-scan",
        data: { sample: [{ device_id: "mock-1" }] },
        deviceResults: [
          {
            deviceId: "dev-1",
            deviceLabel: "Mock MultispeQ 1",
            data: { sample: [{ device_id: "mock-1" }] },
          },
          {
            deviceId: "dev-2",
            deviceLabel: "Mock MultispeQ 2",
            data: { sample: [{ device_id: "mock-2" }] },
          },
        ],
      });
      const macro = createMacroCell();

      const contexts: Record<string, unknown>[] = [];
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          const body = (await request.json()) as { context?: Record<string, unknown> };
          contexts.push(body.context ?? {});
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { ok: true },
          });
        }),
      );

      const { result } = renderExecution([proto, output, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(contexts).toHaveLength(2);
      expect(contexts[0].scan).toEqual({ device_id: "mock-1" });
      expect(contexts[1].scan).toEqual({ device_id: "mock-2" });
    });

    it("applies the macro to every device's measurement individually", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { device_id: "mock-1" },
        deviceResults: [
          { deviceId: "dev-1", deviceLabel: "Mock MultispeQ 1", data: { device_id: "mock-1" } },
          { deviceId: "dev-2", deviceLabel: "Mock MultispeQ 2", data: { device_id: "mock-2" } },
          {
            deviceId: "dev-3",
            deviceLabel: "Mock MultispeQ 3",
            error: "Mock device failure (simulated)",
          },
          { deviceId: "dev-4", deviceLabel: "Mock MultispeQ 4", data: { device_id: "mock-4" } },
        ],
      });
      const macro = createMacroCell();

      // Echo the device_id back so per-device outputs are distinguishable.
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          const body = (await request.json()) as { data: { device_id: string } };
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { phi2: 0.5, from: body.data.device_id },
          });
        }),
      );

      const { result, onCellsChange } = renderExecution([proto, output, macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      // Primary mirrors the first successful device's macro output.
      expect(macroOutput?.data).toEqual({ phi2: 0.5, from: "mock-1" });
      expect(macroOutput?.deviceResults).toEqual([
        {
          deviceId: "dev-1",
          deviceLabel: "Mock MultispeQ 1",
          data: { phi2: 0.5, from: "mock-1" },
        },
        {
          deviceId: "dev-2",
          deviceLabel: "Mock MultispeQ 2",
          data: { phi2: 0.5, from: "mock-2" },
        },
        {
          deviceId: "dev-3",
          deviceLabel: "Mock MultispeQ 3",
          error: "No measurement data from this device",
        },
        {
          deviceId: "dev-4",
          deviceLabel: "Mock MultispeQ 4",
          data: { phi2: 0.5, from: "mock-4" },
        },
      ]);
      expect(macroOutput?.messages).toEqual([
        "Mock MultispeQ 3: No measurement data from this device",
      ]);
    });

    it("fails only an empty-envelope device and still runs valid device inputs", async () => {
      const proto = createProtocolCell({
        id: "proto-scan",
        payload: { protocolId: crypto.randomUUID(), version: 1, name: "Scan" },
      });
      const empty = { sample: [] };
      const valid = { sample: [{ phi2: 0.8 }] };
      const output = createOutputCell({
        producedBy: proto.id,
        data: empty,
        deviceResults: [
          { deviceId: "dev-empty", deviceLabel: "Empty device", data: empty },
          { deviceId: "dev-valid", deviceLabel: "Valid device", data: valid },
        ],
      });
      const macro = createMacroCell();
      const requests: { data?: unknown; context?: Record<string, unknown> }[] = [];
      server.use(
        http.post(`${API_URL}/api/v1/macros/:id/execute`, async ({ request }) => {
          requests.push(
            (await request.json()) as { data?: unknown; context?: Record<string, unknown> },
          );
          return HttpResponse.json({
            macro_id: macro.payload.macroId,
            success: true,
            output: { analyzed: true },
          });
        }),
      );

      const { result, onCellsChange } = renderExecution([proto, output, macro]);
      await act(() => result.current.runCell(macro.id));

      expect(requests).toEqual([{ data: valid, context: { scan: { phi2: 0.8 } } }]);
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      expect(macroOutput?.data).toEqual({ analyzed: true });
      expect(macroOutput?.deviceResults).toEqual([
        {
          deviceId: "dev-empty",
          deviceLabel: "Empty device",
          error: "Output data normalization failed: empty-envelope",
        },
        {
          deviceId: "dev-valid",
          deviceLabel: "Valid device",
          data: { analyzed: true },
        },
      ]);
    });

    it("errors the macro cell when every device's input already failed", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        deviceResults: [
          { deviceId: "dev-1", deviceLabel: "Mock MultispeQ 1", error: "device not open" },
          { deviceId: "dev-2", deviceLabel: "Mock MultispeQ 2", error: "device not open" },
        ],
      });
      const macro = createMacroCell();

      const { result, onCellsChange } = renderExecution([proto, output, macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      expect(macroOutput?.data).toBeUndefined();
      expect(macroOutput?.deviceResults).toEqual([
        {
          deviceId: "dev-1",
          deviceLabel: "Mock MultispeQ 1",
          error: "No measurement data from this device",
        },
        {
          deviceId: "dev-2",
          deviceLabel: "Mock MultispeQ 2",
          error: "No measurement data from this device",
        },
      ]);
    });

    it("captures macro failure response", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({
        producedBy: proto.id,
        data: { value: 1 },
        deviceResults: [
          {
            deviceId: "dev-1",
            deviceLabel: "AMB-42",
            family: "ambit",
            deviceName: "Canopy probe",
            data: { value: 1 },
          },
        ],
      });
      const macro = createMacroCell();

      server.mount(contract.macros.executeMacro, {
        body: {
          macro_id: macro.payload.macroId,
          success: false,
          error: "Division by zero",
        },
      });

      const { result, onCellsChange } = renderExecution([proto, output, macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      expect(macroOutput?.messages).toContain("Division by zero");
      expect(macroOutput?.deviceResults).toEqual([
        {
          deviceId: "dev-1",
          deviceLabel: "AMB-42",
          family: "ambit",
          deviceName: "Canopy probe",
          error: "Division by zero",
        },
      ]);
    });

    it("does not invent device identity when an unscoped macro fails", async () => {
      const proto = createProtocolCell();
      const output = createOutputCell({ producedBy: proto.id, data: { value: 1 } });
      const macro = createMacroCell();

      server.mount(contract.macros.executeMacro, {
        body: {
          macro_id: macro.payload.macroId,
          success: false,
          error: "Division by zero",
        },
      });

      const { result, onCellsChange } = renderExecution([proto, output, macro]);

      await act(() => result.current.runCell(macro.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const macroOutput = findOutput(updated, macro.id);
      expect(macroOutput?.messages).toContain("Division by zero");
      expect(macroOutput?.deviceResults).toBeUndefined();
    });
  });

  describe("runCell - question", () => {
    it("errors when question text is empty", async () => {
      const q = createQuestionCell({
        question: { kind: "open_ended", text: "", required: false },
      });

      const { result, onCellsChange } = renderExecution([q]);

      await act(() => result.current.runCell(q.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.messages).toEqual(
        expect.arrayContaining([expect.stringContaining("Question text is required")]),
      );
    });

    it("does not add output without a prompt function", async () => {
      const q = createQuestionCell();
      const { result, onCellsChange } = renderExecution([q]);

      await act(() => result.current.runCell(q.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated)).toBeUndefined();
    });

    it("records the answer and produces output", async () => {
      const q = createQuestionCell();
      const onPrompt = vi.fn().mockResolvedValue("42");

      const { result, onCellsChange } = renderExecution([q], {
        onPromptQuestion: onPrompt,
      });

      await act(() => result.current.runCell(q.id));

      expect(onPrompt).toHaveBeenCalledWith(q);
      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const answeredQ = updated.find((c) => c.id === q.id);
      expect(answeredQ).toHaveProperty("answer", "42");
      expect(answeredQ).toHaveProperty("isAnswered", true);

      const outputCell = findOutput(updated);
      expect(outputCell?.data).toEqual({ answer: "42" });
    });

    it("does not add output when user cancels the prompt", async () => {
      const q = createQuestionCell();
      const onPrompt = vi.fn().mockResolvedValue(undefined);

      const { result, onCellsChange } = renderExecution([q], {
        onPromptQuestion: onPrompt,
      });

      await act(() => result.current.runCell(q.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated)).toBeUndefined();
    });
  });

  describe("runCell - branch", () => {
    it("evaluates branch and records matched path", async () => {
      const q = createQuestionCell({
        id: "q-1",
        answer: "yes",
        isAnswered: true,
      });
      const branch = createBranchCell({
        id: "branch-1",
        paths: [
          {
            id: "path-yes",
            label: "Yes path",
            color: "#22c55e",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "q-1",
                field: "answer",
                operator: "eq",
                value: "yes",
              },
            ],
          },
        ],
      });

      const cells: WorkbookCell[] = [q, branch];
      const { result, onCellsChange } = renderExecution(cells);

      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const updatedBranch = updated.find((c) => c.id === "branch-1");
      expect(updatedBranch).toHaveProperty("evaluatedPathId", "path-yes");

      const outputCell = findOutput(updated);
      expect(outputCell?.messages).toEqual(
        expect.arrayContaining([expect.stringContaining("Yes path")]),
      );
    });

    it("fails an empty upstream envelope instead of silently taking another branch", async () => {
      const proto = createProtocolCell({ id: "proto-empty" });
      const output = createOutputCell({ producedBy: proto.id, data: { sample: [] } });
      const branch = createBranchCell({
        id: "branch-empty",
        paths: [
          {
            id: "path-measured",
            label: "Measured",
            color: "#22c55e",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: proto.id,
                field: "phi2",
                operator: "gt",
                value: "0.5",
              },
            ],
          },
          {
            id: "path-default",
            label: "Default",
            color: "#0ea5e9",
            conditions: [
              {
                id: "cond-2",
                sourceCellId: proto.id,
                field: "phi2",
                operator: "lte",
                value: "0.5",
              },
            ],
          },
        ],
        defaultPathId: "path-default",
      });

      const { result, onCellsChange } = renderExecution([proto, output, branch]);
      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(findOutput(updated, branch.id)?.messages).toEqual([
        expect.stringContaining("empty-envelope"),
      ]);
      expect(updated.find((cell) => cell.id === branch.id)).not.toHaveProperty("evaluatedPathId");
      expect(output.data).toEqual({ sample: [] });
    });

    it("evaluates a multi-item root array as a whole branch value", async () => {
      const proto = createProtocolCell({ id: "proto-array" });
      const rootArray = [{ phi2: 0.8 }, { phi2: 0.2 }];
      const output = createOutputCell({ producedBy: proto.id, data: rootArray });
      const branch = createBranchCell({
        id: "branch-array",
        paths: [
          {
            id: "path-whole-array",
            label: "Whole array",
            color: "#22c55e",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: proto.id,
                field: "length",
                operator: "eq",
                value: "2",
              },
            ],
          },
          {
            id: "path-other",
            label: "Other",
            color: "#0ea5e9",
            conditions: [
              {
                id: "cond-2",
                sourceCellId: proto.id,
                field: "length",
                operator: "neq",
                value: "2",
              },
            ],
          },
        ],
        defaultPathId: "path-other",
      });

      const { result, onCellsChange } = renderExecution([proto, output, branch]);
      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      expect(updated.find((cell) => cell.id === branch.id)).toHaveProperty(
        "evaluatedPathId",
        "path-whole-array",
      );
      expect(output.data).toEqual(rootArray);
    });

    function deviceBranch(targets: { multispeq: string; other: string }) {
      return createBranchCell({
        id: "branch-dev",
        paths: [
          {
            id: "path-multispeq",
            label: "MultispeQ path",
            color: "#22c55e",
            gotoCellId: targets.multispeq,
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "$device",
                field: "family",
                operator: "eq",
                value: "multispeq",
              },
            ],
          },
          {
            id: "path-other",
            label: "Other path",
            color: "#0ea5e9",
            gotoCellId: targets.other,
            conditions: [
              {
                id: "cond-2",
                sourceCellId: "$device",
                field: "family",
                operator: "neq",
                value: "multispeq",
              },
            ],
          },
        ],
      });
    }

    it("dispatches each device group to its resolved protocol/command target", async () => {
      const proto = createProtocolCell({ id: "proto-ms" });
      const command = createCommandCell({ id: "cmd-other" });
      mockConnections = [
        mockConnection("dev-1", "MultispeQ A"),
        {
          ...mockConnection("dev-2", "Ambit B"),
          family: "ambit",
          identity: { family: "ambit", name: "Ambit B", raw: {} },
        },
      ];
      const protocol = createProtocol();
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockExecuteProtocol.mockResolvedValue({ device_id: "ms-1" });
      mockExecuteCommand.mockResolvedValue("NEW Ambit B Ready");

      const branch = deviceBranch({ multispeq: "proto-ms", other: "cmd-other" });
      const { result, onCellsChange } = renderExecution([branch, proto, command]);
      await act(() => result.current.runCell(branch.id));

      // The protocol ran for the MultispeQ only, the command for the Ambit only.
      expect(mockExecuteProtocol).toHaveBeenCalledTimes(1);
      expect(mockExecuteCommand).toHaveBeenCalledTimes(1);
      const updated = onCellsChange.mock.calls.at(-1)?.[0] as WorkbookCell[];
      const protoOutput = findOutput(updated, "proto-ms");
      const cmdOutput = findOutput(updated, "cmd-other");
      expect(protoOutput?.data).toEqual({ device_id: "ms-1" });
      expect(cmdOutput?.data).toEqual({ response: "NEW Ambit B Ready" });
      const branchOutput = findOutput(updated, branch.id);
      expect(branchOutput?.messages?.join("\n")).toContain("MultispeQ path");
      expect(branchOutput?.messages?.join("\n")).toContain("Other path");
    });

    it("skips (not errors) devices whose branch resolves no measurement", async () => {
      const proto = createProtocolCell({ id: "proto-ms" });
      mockConnections = [
        mockConnection("dev-1", "MultispeQ A"),
        {
          ...mockConnection("dev-2", "Ambit B"),
          family: "ambit",
          identity: { family: "ambit", name: "Ambit B", raw: {} },
        },
      ];
      const protocol = createProtocol();
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockExecuteProtocol.mockResolvedValue({ device_id: "ms-1" });

      // Only the multispeq path exists; the Ambit matches nothing.
      const branch = createBranchCell({
        id: "branch-dev",
        paths: [
          {
            id: "path-multispeq",
            label: "MultispeQ path",
            color: "#22c55e",
            gotoCellId: "proto-ms",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "$device",
                field: "family",
                operator: "eq",
                value: "multispeq",
              },
            ],
          },
        ],
      });
      const { result, onCellsChange } = renderExecution([branch, proto]);
      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls.at(-1)?.[0] as WorkbookCell[];
      const branchOutput = findOutput(updated, branch.id);
      expect(branchOutput?.messages?.join("\n")).toContain(
        "Ambit B (Ambit): no measurement resolved this round",
      );
      const branchCell = updated.find((c) => c.id === branch.id);
      expect(branchCell).toHaveProperty("evaluatedPathId", undefined);
    });

    it("runAll skips a dispatched target exactly once (no double run)", async () => {
      const proto = createProtocolCell({ id: "proto-ms" });
      mockConnections = [mockConnection("dev-1", "MultispeQ A")];
      const protocol = createProtocol();
      server.mount(contract.protocols.getProtocol, { body: protocol });
      mockExecuteProtocol.mockResolvedValue({ device_id: "ms-1" });

      const branch = createBranchCell({
        id: "branch-dev",
        paths: [
          {
            id: "path-multispeq",
            label: "MultispeQ path",
            color: "#22c55e",
            gotoCellId: "proto-ms",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "$device",
                field: "family",
                operator: "eq",
                value: "multispeq",
              },
            ],
          },
        ],
      });

      const { result } = renderExecution([branch, proto]);
      await act(() => result.current.runAll());

      expect(mockExecuteProtocol).toHaveBeenCalledTimes(1);
    });

    it("errors a device-scoped branch when no device is connected", async () => {
      setMockConnected(false);
      const proto = createProtocolCell({ id: "proto-ms" });
      const branch = deviceBranch({ multispeq: "proto-ms", other: "proto-ms" });

      const { result, onCellsChange } = renderExecution([branch, proto]);
      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const branchOutput = findOutput(updated, branch.id);
      expect(branchOutput?.messages?.join("\n")).toContain("No device connected");
    });

    it("rejects a device-scoped branch whose path lacks a measurement target", async () => {
      setMockConnected(true);
      const branch = createBranchCell({
        id: "branch-dev",
        paths: [
          {
            id: "path-multispeq",
            label: "MultispeQ path",
            color: "#22c55e",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "$device",
                field: "family",
                operator: "eq",
                value: "multispeq",
              },
            ],
          },
        ],
      });

      const { result, onCellsChange } = renderExecution([branch]);
      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const branchOutput = findOutput(updated, branch.id);
      expect(branchOutput?.messages?.join("\n")).toMatch(/must jump to a protocol or command/);
    });

    it("reports validation errors for misconfigured branch", async () => {
      const branch = createBranchCell({
        paths: [
          {
            id: "bad-path",
            label: "Bad",
            color: "#f00",
            conditions: [
              {
                id: "cond-1",
                sourceCellId: "",
                field: "",
                operator: "eq",
                value: "",
              },
            ],
          },
        ],
      });

      const { result, onCellsChange } = renderExecution([branch]);

      await act(() => result.current.runCell(branch.id));

      const updated = onCellsChange.mock.calls[0][0] as WorkbookCell[];
      const outputCell = findOutput(updated);
      expect(outputCell?.messages?.length).toBeGreaterThan(0);
    });
  });

  describe("runAll", () => {
    it("skips output and markdown cells", async () => {
      const q = createQuestionCell();
      const output = createOutputCell({ producedBy: q.id });
      const onPrompt = vi.fn().mockResolvedValue("answer");

      const cells: WorkbookCell[] = [q, output, createMarkdownCell({ content: "# Notes" })];

      const { result } = renderExecution(cells, {
        onPromptQuestion: onPrompt,
      });

      await act(() => result.current.runAll());

      expect(onPrompt).toHaveBeenCalledTimes(1);
    });

    it("executes cells sequentially and tracks running state", async () => {
      const q1 = createQuestionCell({ id: "q-1" });
      const q2 = createQuestionCell({ id: "q-2" });
      const callOrder: string[] = [];

      const onPrompt = vi.fn().mockImplementation((cell: QuestionCell) => {
        callOrder.push(cell.id);
        return Promise.resolve("done");
      });

      const { result } = renderExecution([q1, q2], {
        onPromptQuestion: onPrompt,
      });

      expect(result.current.isRunningAll).toBe(false);
      await act(() => result.current.runAll());
      expect(result.current.isRunningAll).toBe(false);

      expect(callOrder).toEqual(["q-1", "q-2"]);
    });
  });

  describe("stopExecution", () => {
    it("stops runAll after the current cell finishes", async () => {
      const q1 = createQuestionCell({ id: "q-1" });
      const q2 = createQuestionCell({ id: "q-2" });

      const hookResultRef = { current: null as ReturnType<typeof useWorkbookExecution> | null };
      const onPrompt = vi.fn().mockImplementation((cell: QuestionCell) => {
        if (cell.id === "q-1") {
          hookResultRef.current?.stopExecution();
        }
        return Promise.resolve("answered");
      });

      const { result } = renderExecution([q1, q2], {
        onPromptQuestion: onPrompt,
      });
      hookResultRef.current = result.current;

      await act(() => result.current.runAll());

      expect(onPrompt).toHaveBeenCalledTimes(1);
    });
  });

  describe("execution order", () => {
    it("stamps sequential execution order numbers", async () => {
      const q1 = createQuestionCell({ id: "q-1" });
      const q2 = createQuestionCell({ id: "q-2" });
      const onPrompt = vi.fn().mockResolvedValue("ok");

      const { result } = renderExecution([q1, q2], {
        onPromptQuestion: onPrompt,
      });

      await act(() => result.current.runAll());

      const states = result.current.executionStates;
      expect(states["q-1"].executionOrder).toEqual([1]);
      expect(states["q-2"].executionOrder).toEqual([2]);
    });
  });

  describe("connection", () => {
    it("exposes device connection state", () => {
      const { result } = renderExecution([]);

      expect(result.current.isConnected).toBe(false);
      expect(result.current.isConnecting).toBe(false);
    });

    it("exposes connect and disconnect from IoT hook", () => {
      const { result } = renderExecution([]);

      void result.current.connect();
      expect(mockConnect).toHaveBeenCalledWith("serial");
      void result.current.disconnect();
      expect(mockDisconnect).toHaveBeenCalledOnce();
    });

    it("defaults sensor family to multispeq", () => {
      const { result } = renderExecution([]);

      expect(result.current.sensorFamily).toBe("multispeq");
    });

    it("allows changing sensor family", () => {
      const { result } = renderExecution([]);

      act(() => result.current.setSensorFamily("ambyte"));

      expect(result.current.sensorFamily).toBe("ambyte");
    });
  });
});
