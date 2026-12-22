/**
 * The unit answered and said no: an image without the command, a handler that failed, or a
 * service error reason. Nothing about the link is wrong, so a caller may carry on and report it.
 */
export class AmbyteRefusal extends Error {
  constructor(
    /** The console command or service action the unit refused. */
    readonly command: string,
    /**
     * `unsupported` or `failed` on the console; on the service, the fixed reason the unit sent,
     * one of `AMBYTE_SERVICE_REASONS`.
     */
    readonly reason: string,
    /** What the console printed, as the unit printed it, without echo, prompt or error marker. */
    readonly unitMessage?: string,
  ) {
    super(`Ambyte refused ${command}: ${unitMessage ?? reason}`);
    this.name = "AmbyteRefusal";
  }
}

/**
 * No usable answer: a send that failed, a reply that never finished, or one that cannot be read.
 * Whether the unit acted on the request is unknown.
 */
export class AmbyteTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmbyteTransportError";
  }
}
