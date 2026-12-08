import { AppError } from "./fp-utils";

/**
 * What kind of failure an error is, without its message: a failed query's message quotes
 * its bound parameters, which can be personal data such as an email address.
 */
export function failureKind(error: unknown): string {
  if (error instanceof AppError) return error.code;
  if (error instanceof Error) {
    return "code" in error && typeof error.code === "string" ? error.code : error.name;
  }
  return "unknown";
}
