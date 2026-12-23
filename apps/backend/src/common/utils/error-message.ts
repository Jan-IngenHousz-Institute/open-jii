/** The error's message, or its code: a refused connection to localhost has only a code. */
export function getErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Unknown error";
  }
  return error.message || ("code" in error ? String(error.code) : error.name);
}
