import { vi } from "vitest";

import type { ITransportAdapter } from "../../transport/interface.ts";

export type MockTransport = ITransportAdapter & {
  simulateData: (data: string) => void;
  sendBytes: (data: Uint8Array) => Promise<void>;
  /**
   * Hands the chunk over as bytes, then as text from one streaming decoder, as web serial
   * does: a sequence cut at a chunk's end comes out with the next chunk.
   */
  simulateBytes: (data: Uint8Array) => void;
  /** The line breaks and reads on, as web serial reports it. */
  simulateDataLoss: () => void;
  /** The device goes, as web serial reports it. */
  simulateLoss: (reason: Error) => void;
};

/** Transport stub with the concrete adapters' single-callback replace semantics. */
export function createMockTransport(): MockTransport {
  let dataCallback: ((data: string) => void) | undefined;
  let bytesCallback: ((data: Uint8Array) => void) | undefined;
  let dataLostCallback: (() => void) | undefined;
  let lostCallback: ((reason: Error) => void) | undefined;
  const decoder = new TextDecoder();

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
    onDataLost: vi.fn((cb: () => void) => {
      dataLostCallback = cb;
    }),
    onLost: vi.fn((cb: (reason: Error) => void) => {
      lostCallback = cb;
    }),
    onStatusChanged: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    simulateData(data: string) {
      dataCallback?.(data);
    },
    simulateBytes(data: Uint8Array) {
      bytesCallback?.(data);
      dataCallback?.(decoder.decode(data, { stream: true }));
    },
    simulateDataLoss() {
      dataLostCallback?.();
    },
    simulateLoss(reason: Error) {
      lostCallback?.(reason);
    },
  };
}
