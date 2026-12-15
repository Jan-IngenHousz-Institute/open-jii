import { ProtocolDraftContext } from "@/hooks/useProtocolDraft";
import { createProtocolDetail, readOnlyCapabilities } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import type React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { ProtocolRunContent } from "../protocol-run-content";

vi.mock("@repo/ui/lib/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

let mockBrowserSupport = {
  bluetooth: true,
  serial: true,
  any: true,
  bluetoothReason: null,
  serialReason: null,
};
vi.mock("~/hooks/iot/useIotBrowserSupport", () => ({
  useIotBrowserSupport: () => mockBrowserSupport,
}));

let mockSession: { user: { id: string } } | null = null;

// Captured to drive the autosave path without the real CodeMirror pipeline.
let capturedOnChange: ((value: Record<string, unknown>[] | string | undefined) => void) | null =
  null;
vi.mock("../../protocol-code-editor", () => ({
  __esModule: true,
  default: ({
    headerActions,
    onChange,
  }: {
    headerActions?: React.ReactNode;
    onChange: (value: Record<string, unknown>[] | string | undefined) => void;
  }) => {
    capturedOnChange = onChange;
    return <div data-testid="code-editor">{headerActions}</div>;
  },
}));

vi.mock("../../json-code-viewer", () => ({
  JsonCodeViewer: ({
    onEditStart,
  }: {
    value: unknown;
    height?: string;
    onEditStart?: () => void;
  }) => (
    <div data-testid="json-viewer" onClick={onEditStart}>
      {onEditStart && <button data-testid="edit-trigger">Edit</button>}
    </div>
  ),
}));

vi.mock("../../shared/code-editor-header-actions", () => ({
  CodeEditorHeaderActions: ({ onClose }: { onClose: () => void }) => (
    <button onClick={onClose} data-testid="editor-header-actions">
      Close
    </button>
  ),
}));

vi.mock("../../iot/iot-protocol-runner", () => ({
  IotProtocolRunner: ({ protocolCode }: { protocolCode: unknown }) => (
    <div data-testid="iot-runner" data-ready={String(protocolCode !== undefined)} />
  ),
}));

vi.mock("@repo/ui/hooks/use-mobile", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    useIsMobile: () => false,
    useIsTablet: () => false,
    useIsLgTablet: () => false,
    useBreakpoint: () => ({ isMobile: false, isTablet: false, isLgTablet: false }),
  };
});

vi.mock("@repo/ui/components/resizable", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="panel-group">{children}</div>
    ),
    ResizablePanel: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="panel">{children}</div>
    ),
    ResizableHandle: () => <div data-testid="panel-handle" />,
  };
});

describe("<ProtocolRunContent />", () => {
  const mockProtocol = createProtocolDetail({
    id: "proto-1",
    name: "Test Protocol",
    code: [{ averages: 1 }],
    family: "multispeq",
    createdBy: "user-1",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnChange = null;
    server.mount(contract.protocols.getProtocol, { body: mockProtocol });
    server.mount(contract.protocols.updateProtocol, { body: mockProtocol });
    mockBrowserSupport = {
      bluetooth: true,
      serial: true,
      any: true,
      bluetoothReason: null,
      serialReason: null,
    };
    mockSession = null;
    vi.mocked(useSession).mockImplementation(() => ({ data: mockSession }) as never);
  });

  it("closes an unchanged strict-invalid legacy draft without saving or reporting a pending edit", async () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(false);
    const legacy = { ...mockProtocol, code: [{ legacy: 1 }] };
    server.mount(contract.protocols.getProtocol, { body: legacy });
    const update = server.mount(contract.protocols.updateProtocol, { body: legacy });
    const raw = { current: '[ { "legacy": 1 } ]' };
    const user = userEvent.setup();
    render(
      <ProtocolDraftContext.Provider value={raw}>
        <ProtocolRunContent protocolId="proto-1" />
      </ProtocolDraftContext.Provider>,
    );
    expect(await screen.findByTestId("iot-runner")).toHaveAttribute("data-ready", "false");
    await user.click(screen.getByTestId("editor-header-actions"));
    expect(screen.getByTestId("json-viewer")).toBeVisible();
    expect(raw.current).toBeUndefined();
    expect(update.called).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("releases the recovered text after autosave so navigation does not replay the write", async () => {
    const raw = { current: '[{"averages":2}]' };
    const saved = { ...mockProtocol, code: [{ averages: 2 }] };
    const update = server.mount(contract.protocols.updateProtocol, { body: saved });
    const page = (
      <ProtocolDraftContext.Provider value={raw}>
        <ProtocolRunContent protocolId="proto-1" />
      </ProtocolDraftContext.Provider>
    );
    const first = render(page);
    expect(await screen.findByTestId("iot-runner")).toHaveAttribute("data-ready", "true");
    await waitFor(() => expect(raw.current).toBeUndefined(), { timeout: 4000 });
    first.unmount();
    server.mount(contract.protocols.getProtocol, { body: saved });
    render(page);
    expect(await screen.findByTestId("json-viewer")).toBeInTheDocument();
    expect(screen.getByTestId("iot-runner")).toHaveAttribute("data-ready", "true");
    expect(update.callCount).toBe(1);
  });

  it("seeds an already saved draft immediately and avoids a second PATCH after JSONB reordering", async () => {
    const protocol = { ...mockProtocol, code: [{ averages: 1, label: "A" }] };
    server.mount(contract.protocols.getProtocol, { body: protocol });
    const update = server.mount(contract.protocols.updateProtocol, { body: protocol });
    const raw = { current: '[{"label":"A","averages":1}]' };
    const user = userEvent.setup();
    render(
      <ProtocolDraftContext.Provider value={raw}>
        <ProtocolRunContent protocolId="proto-1" />
      </ProtocolDraftContext.Provider>,
    );
    expect(await screen.findByTestId("iot-runner")).toHaveAttribute("data-ready", "true");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByTestId("json-viewer")).toBeInTheDocument();
    expect(update.called).toBe(false);
  });
  it("retains and reports a valid recovered edit after a failed close and allows a retry", async () => {
    const raw = { current: '[{"averages":2}]' };
    const user = userEvent.setup();
    server.mount(contract.protocols.updateProtocol, { status: 500, body: undefined });
    render(
      <ProtocolDraftContext.Provider value={raw}>
        <ProtocolRunContent protocolId="proto-1" />
      </ProtocolDraftContext.Provider>,
    );
    await user.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" })),
    );
    expect(raw.current).toBe('[{"averages":2}]');
    const update = server.mount(contract.protocols.updateProtocol, { body: mockProtocol });
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByTestId("json-viewer")).toBeInTheDocument();
    expect(update.body).toEqual({ code: [{ averages: 2 }] });
    expect(raw.current).toBeUndefined();
  });
  it("does not fall back to saved code with an unfinished Overview edit", async () => {
    const raw = { current: "[" };
    render(
      <ProtocolDraftContext.Provider value={raw}>
        <ProtocolRunContent protocolId="proto-1" />
      </ProtocolDraftContext.Provider>,
    );
    expect(await screen.findByTestId("code-editor")).toBeInTheDocument();
    expect(screen.getByTestId("iot-runner")).toHaveAttribute("data-ready", "false");
    await userEvent.setup().click(screen.getByRole("button", { name: "Close" }));
    expect(toast).toHaveBeenCalledWith({
      description: "iot.preview.syntax",
      variant: "destructive",
    });
    expect(screen.getByTestId("code-editor")).toBeInTheDocument();
    expect(raw.current).toBe("[");
  });
  it("should show loading state", () => {
    server.mount(contract.protocols.getProtocol, { delay: 999_999 });

    render(<ProtocolRunContent protocolId="proto-1" />);

    expect(screen.getByText("common.loading")).toBeInTheDocument();
  });

  it("should show not found when no data", async () => {
    server.mount(contract.protocols.getProtocol, { status: 404 });

    render(<ProtocolRunContent protocolId="proto-1" />);

    await waitFor(() => {
      expect(screen.getByText("protocols.notFound")).toBeInTheDocument();
    });
  });

  it("should render read-only json viewer and IoT runner by default", async () => {
    render(<ProtocolRunContent protocolId="proto-1" />);

    await waitFor(() => {
      expect(screen.getByTestId("json-viewer")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("code-editor")).not.toBeInTheDocument();
    expect(screen.getByTestId("iot-runner")).toBeInTheDocument();
  });

  it("should show browser not supported message when no support", async () => {
    mockBrowserSupport = {
      bluetooth: false,
      serial: false,
      any: false,
      bluetoothReason: null,
      serialReason: null,
    };

    render(<ProtocolRunContent protocolId="proto-1" />);

    await waitFor(() => {
      expect(screen.getByText("iot.protocolRunner.browserNotSupported")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("iot-runner")).not.toBeInTheDocument();
  });

  it("should show edit trigger with update capability in read-only mode", async () => {
    render(<ProtocolRunContent protocolId="proto-1" />);

    await waitFor(() => {
      expect(screen.getByTestId("edit-trigger")).toBeInTheDocument();
    });
  });

  it("should not show edit trigger without update capability", async () => {
    // Capability-based: the run view honours the same grant-derived
    // permission as the detail page, not the creator's identity.
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ ...mockProtocol, capabilities: readOnlyCapabilities }),
    });

    render(<ProtocolRunContent protocolId="proto-1" />);

    await waitFor(() => {
      expect(screen.getByTestId("json-viewer")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("edit-trigger")).not.toBeInTheDocument();
  });

  it("should show code editor with header actions after the user clicks Edit", async () => {
    const user = userEvent.setup();

    render(<ProtocolRunContent protocolId="proto-1" />);

    await user.click(await screen.findByTestId("edit-trigger"));

    expect(await screen.findByTestId("code-editor")).toBeInTheDocument();
    expect(screen.getByTestId("editor-header-actions")).toBeInTheDocument();
    expect(screen.queryByTestId("json-viewer")).not.toBeInTheDocument();
  });

  it("should not show a separate save button when editing", async () => {
    const user = userEvent.setup();

    render(<ProtocolRunContent protocolId="proto-1" />);

    await user.click(await screen.findByTestId("edit-trigger"));

    expect(await screen.findByTestId("code-editor")).toBeInTheDocument();
    expect(screen.queryByText("common.save")).not.toBeInTheDocument();
  });

  it("autosaves the edited protocol code after the debounce window", async () => {
    mockSession = { user: { id: "user-1" } };
    vi.mocked(useSession).mockImplementation(() => ({ data: mockSession }) as never);
    const updateSpy = server.mount(contract.protocols.updateProtocol, { body: mockProtocol });
    const user = userEvent.setup();

    render(<ProtocolRunContent protocolId="proto-1" />);

    await user.click(await screen.findByTestId("edit-trigger"));
    await screen.findByTestId("code-editor");

    expect(capturedOnChange).not.toBeNull();
    capturedOnChange?.([{ averages: 2 }]);

    await waitFor(() => expect(updateSpy.callCount).toBe(1), { timeout: 4000 });
    expect(updateSpy.body).toEqual({ code: [{ averages: 2 }] });
  });
});
