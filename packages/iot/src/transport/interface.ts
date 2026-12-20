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
