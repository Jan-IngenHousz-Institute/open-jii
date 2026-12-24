import type { ITransportAdapter } from "@repo/iot";

/** A transport whose listener is whoever asks the unit, keeping all the unit printed meanwhile. */
export class OverheardTransport implements ITransportAdapter {
  private heard = "";
  private listener: (data: string) => void = () => undefined;

  constructor(private readonly adapter: ITransportAdapter) {
    adapter.onDataReceived((data) => {
      this.heard += data;
      this.listener(data);
    });
  }

  get printed(): string {
    return this.heard.trim();
  }

  /** Whether anything came at all, a bare line break included. */
  get hasPrinted(): boolean {
    return this.heard !== "";
  }

  isConnected(): boolean {
    return this.adapter.isConnected();
  }

  send(data: string): Promise<void> {
    return this.adapter.send(data);
  }

  onDataReceived(listener: (data: string) => void): void {
    this.listener = listener;
  }

  onDataLost(listener: () => void): void {
    this.adapter.onDataLost?.(listener);
  }

  onLost(listener: (reason: Error) => void): void {
    this.adapter.onLost?.(listener);
  }

  onStatusChanged(listener: (connected: boolean, error?: Error) => void): void {
    this.adapter.onStatusChanged(listener);
  }

  disconnect(): Promise<void> {
    return this.adapter.disconnect();
  }
}
