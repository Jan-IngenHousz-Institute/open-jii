/**
 * Refuses a reply the transport lost part of: with bytes missing it can still parse.
 */
import type { ITransportAdapter } from "../../transport/interface.ts";

export const REPLY_DATA_LOST = "The serial line lost data during the reply";

export class ReplyGuard {
  /** From a restart command until the unit prints again, as a restart can break the line itself. */
  isRestarting = false;

  private isDamaged = false;

  /** `refusal` is for a caller whose errors carry a class of their own. */
  constructor(private readonly refusal = () => new Error(REPLY_DATA_LOST)) {}

  get isReplyDamaged(): boolean {
    return this.isDamaged;
  }

  watch(transport: ITransportAdapter): void {
    transport.onDataLost?.(() => {
      this.isDamaged ||= !this.isRestarting;
    });
  }

  /** What the line lost before this call belongs to no reply the running command waits for. */
  begin(): void {
    this.isDamaged = false;
    this.isRestarting = false;
  }

  /** Refuses only once the exchange is over: its rest would otherwise land in the next one. */
  async run<T>(exchange: () => Promise<T>): Promise<T> {
    this.begin();
    const reply = exchange();
    await reply.catch(() => undefined);

    if (this.isDamaged) {
      throw this.refusal();
    }
    return reply;
  }
}
