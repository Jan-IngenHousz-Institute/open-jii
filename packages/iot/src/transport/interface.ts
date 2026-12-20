/**
 * Transport adapter interface - abstracts the underlying communication channel
 */

/** Abstract transport adapter interface */
export interface ITransportAdapter {
  /** Check if transport is connected */
  isConnected(): boolean;

  /** Send raw data to device */
  send(data: string): Promise<void>;

  /** Register callback for received data */
  onDataReceived(callback: (data: string) => void): void;

  /** Send bytes as they are. Absent where the channel only carries text. */
  sendBytes?(data: Uint8Array): Promise<void>;

  /**
   * Every chunk as it arrived, before text decoding turns bytes above 127 into
   * replacement characters. Absent where the channel only carries text.
   */
  onBytesReceived?(callback: (data: Uint8Array) => void): void;

  /** Register callback for status changes */
  onStatusChanged(callback: (connected: boolean, error?: Error) => void): void;

  /** Disconnect and cleanup */
  disconnect(): Promise<void>;
}

/** Factory function type for creating transport adapters */
export type TransportAdapterFactory = (deviceId: string) => Promise<ITransportAdapter>;
