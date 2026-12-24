/**
 * Transport adapter interface - abstracts the underlying communication channel
 */

/** The browser's own words for a device that went while its channel was open. */
export const DEVICE_LOST = "The device has been lost.";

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

  /**
   * Register callback for bytes lost on the way in while the channel stays open, so the reply
   * that was arriving is incomplete. Absent where the channel cannot tell.
   */
  onDataLost?(callback: () => void): void;

  /**
   * Register callback for the channel going without this side closing it, called with the reason
   * ahead of the status change. Nothing arrives after it. Absent where the channel cannot tell.
   */
  onLost?(callback: (reason: Error) => void): void;

  /** Register callback for status changes */
  onStatusChanged(callback: (connected: boolean, error?: Error) => void): void;

  /** Disconnect and cleanup */
  disconnect(): Promise<void>;
}

/** What a serial port is opened at; data bits, stop bits and parity default to 8, 1 and none. */
export interface SerialPortSettings {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: "none" | "even" | "odd";
}

/** A serial transport that opens the port it holds again at other settings, without the operator picking it again. */
export interface IReopenableTransportAdapter extends ITransportAdapter {
  reopen(settings: SerialPortSettings): Promise<IReopenableTransportAdapter>;
}

/** Factory function type for creating transport adapters */
export type TransportAdapterFactory = (deviceId: string) => Promise<ITransportAdapter>;
