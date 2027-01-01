const MAX_BYTES = 20 * 1024 * 1024;

/** Axios options that bound an outside answer: the time to its last byte, its size, no redirects. */
export function answerLimits(timeoutMs: number) {
  return { signal: AbortSignal.timeout(timeoutMs), maxContentLength: MAX_BYTES, maxRedirects: 0 };
}
