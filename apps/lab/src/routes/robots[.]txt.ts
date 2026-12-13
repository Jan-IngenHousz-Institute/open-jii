import { createFileRoute } from "@tanstack/react-router";

import { allowSearchIndexing, robotsResponse } from "../lib/search-indexing.ts";

export function robots() {
  return robotsResponse(allowSearchIndexing(process.env));
}

export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: { GET: robots },
  },
});
