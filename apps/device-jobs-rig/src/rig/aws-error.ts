const HTTP_STATUS = {
  InvalidRequestException: 400,
  ThrottlingException: 400,
  ResourceNotFoundException: 404,
  InvalidStateTransitionException: 409,
  ResourceAlreadyExistsException: 409,
  VersionConflictException: 409,
  LimitExceededException: 410,
} as const;

export type AwsErrorCode = keyof typeof HTTP_STATUS;

/** An answer AWS IoT gives instead of a result, with the status its API model names. */
export class AwsError extends Error {
  readonly httpStatus: number;

  constructor(
    readonly code: AwsErrorCode,
    message: string,
    /** Members the error carries beside its message, such as `resourceArn`. */
    readonly details: Record<string, string> = {},
  ) {
    super(message);
    this.name = code;
    this.httpStatus = HTTP_STATUS[code];
  }
}
