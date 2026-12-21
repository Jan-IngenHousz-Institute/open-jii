// Request addresses reach every log line and recording, so what must not is taken out here.

// An unsubscribe token is a credential for a year.
const UNSUBSCRIBE_TOKEN_PATH =
  /(\/api\/v1\/notifications\/email\/(?:unsubscribe|resubscribe)\/)[^/?#]+/i;
const TOKEN_QUERY_PARAMETER = /([?&]token=)[^&#]*/g;
// The ROR search is asked with what a person types as their affiliation before they save it.
const ROR_SEARCH_QUERY_STRING = /(\/api\/v1\/ror\/organizations\/?\?)([^#]*)/i;
const QUERY_PARAMETER = /((?:^|&)query=)[^&]*/gi;

export function redactRequestUrl(url: string): string {
  return url
    .replace(UNSUBSCRIBE_TOKEN_PATH, "$1[redacted]")
    .replace(TOKEN_QUERY_PARAMETER, "$1[redacted]")
    .replace(
      ROR_SEARCH_QUERY_STRING,
      (_, route: string, parameters: string) =>
        `${route}${parameters.replace(QUERY_PARAMETER, "$1[redacted]")}`,
    );
}
