/**
 * The unit answered and said no: an image without the command, a handler that failed, or a
 * service error reason that leaves the binding and the store as they were. Nothing about the link
 * is wrong, so a caller may carry on and report it.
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
 * No usable answer: a send that failed, a reply that never finished, one that cannot be read, or
 * a service session that lost its binding (`not_bound`). Whether the unit acted on the request is
 * unknown, and any service session is over: probe and bind again before anything else.
 */
export class AmbyteTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmbyteTransportError";
  }
}

/**
 * The unit answered from another store than the bound one, or with `store_changed`: the request
 * may have applied. The session is over; read the saved result before a new request, and never
 * replay into the new store.
 */
export class AmbyteUnknownOutcome extends Error {
  constructor(
    /** The service action whose outcome is unknown. */
    readonly command: string,
    message: string,
  ) {
    super(message);
    this.name = "AmbyteUnknownOutcome";
  }
}
