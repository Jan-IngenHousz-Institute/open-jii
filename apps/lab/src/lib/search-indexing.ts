export const ROBOTS_HEADER = "noindex, nofollow, noarchive, nosnippet, noimageindex";

export function allowSearchIndexing(env: Record<string, string | undefined>) {
  return env.ALLOW_SEARCH_INDEXING === "true";
}

export function robotsMeta(allowed: boolean) {
  return allowed ? [] : [{ name: "robots", content: "noindex, nofollow" }];
}

export function robotsResponse(allowed: boolean) {
  return new Response(`User-agent: *\n${allowed ? "Allow" : "Disallow"}: /\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
