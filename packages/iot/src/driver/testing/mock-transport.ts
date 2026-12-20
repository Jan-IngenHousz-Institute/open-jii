import { vi } from "vitest";

import type { ITransportAdapter } from "../../transport/interface.ts";

export type MockTransport = ITransportAdapter & {
  simulateData: (data: string) => void;
  sendBytes: (data: Uint8Array) => Promise<void>;
  /** Hands the chunk over as bytes, then as the text a decoder makes of it, as web serial does. */
  simulateBytes: (data: Uint8Array) => void;
};

/** Transport stub with the concrete adapters' single-callback replace semantics. */
export function createMockTransport(): MockTransport {
  let dataCallback: ((data: string) => void) | undefined;
  let bytesCallback: ((data: Uint8Array) => void) | undefined;

  return {
    isConnected: vi.fn().mockReturnValue(true),
    send: vi.fn().mockResolvedValue(undefined),
    sendBytes: vi.fn().mockResolvedValue(undefined),
    onDataReceived: vi.fn((cb: (data: string) => void) => {
      dataCallback = cb;
    }),
    onBytesReceived: vi.fn((cb: (data: Uint8Array) => void) => {
      bytesCallback = cb;
    }),
    onStatusChanged: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    simulateData(data: string) {
      dataCallback?.(data);
    },
    simulateBytes(data: Uint8Array) {
      bytesCallback?.(data);
      dataCallback?.(new TextDecoder().decode(data));
    },
  };
}
