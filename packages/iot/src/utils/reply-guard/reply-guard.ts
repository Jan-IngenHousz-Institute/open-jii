/**
 * Refuses a reply the transport lost part of, as with bytes missing it can still parse, and ends
 * the wait for one that cannot come because the transport itself was lost.
 */
import type { ITransportAdapter } from "../../transport/interface.ts";

export const REPLY_DATA_LOST = "The serial line lost data during the reply";

export class ReplyGuard {
  /** From a restart command until the unit prints again, as a restart can break the line itself. */
  isRestarting = false;

  private isDamaged = false;
  private transportLoss?: Error;
  private readonly waits = new Set<(loss: Error) => void>();

  /** `refusal` is for a caller whose errors carry a class of their own. */
  constructor(private readonly refusal = (reason: string) => new Error(reason)) {}

  get isReplyDamaged(): boolean {
    return this.isDamaged;
  }

  /** Why the watched transport was lost, once it was. */
  get loss(): Error | undefined {
    return this.transportLoss;
  }

  watch(transport: ITransportAdapter): void {
    this.transportLoss = undefined;

    transport.onDataLost?.(() => {
      this.isDamaged ||= !this.isRestarting;
    });
    transport.onLost?.((reason) => this.lose(this.refusal(reason.message)));
  }

  private lose(loss: Error): void {
    this.transportLoss = loss;
    this.waits.forEach((endWait) => endWait(loss));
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
    await this.endOf(reply);

    if (this.isDamaged) {
      throw this.refusal(REPLY_DATA_LOST);
    }
    return reply;
  }

  /** Resolves once the reply is in or has failed, and rejects when the transport goes first. */
  private endOf(reply: Promise<unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      const end = () => {
        this.waits.delete(reject);
        resolve();
      };
      this.waits.add(reject);
      reply.then(end, end);
    });
  }
}
