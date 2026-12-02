// An unsubscribe token is a credential for a year; it stays out of every log line and recording.
const UNSUBSCRIBE_TOKEN_PATH =
  /(\/api\/v1\/notifications\/email\/(?:unsubscribe|resubscribe)\/)[^/?#]+/i;
const TOKEN_QUERY_PARAMETER = /([?&]token=)[^&#]*/g;

function signedRequestUrls(url: string, depth = 3): URL[] | undefined {
  if (depth < 0 || !URL.canParse(url, "https://openjii.invalid")) return;
  const parsed = new URL(url, "https://openjii.invalid");
  if (parsed.searchParams.has("sig") && parsed.searchParams.has("ba_param")) return [parsed];
  for (const callback of parsed.searchParams.getAll("callbackUrl")) {
    const signed = signedRequestUrls(callback, depth - 1);
    if (signed) return [parsed, ...signed];
  }
}

export function signedRequestQueryKeys(url: string): string[] {
  return (signedRequestUrls(url) ?? []).flatMap((signed) =>
    signed.search
      .slice(1)
      .split("&")
      .map((parameter) => parameter.split("=", 1)[0]),
  );
}

export function redactRequestUrl(url: string): string {
  if (signedRequestUrls(url)) return url.split(/[?#]/, 1)[0];
  return url
    .replace(UNSUBSCRIBE_TOKEN_PATH, "$1[redacted]")
    .replace(TOKEN_QUERY_PARAMETER, "$1[redacted]");
}
