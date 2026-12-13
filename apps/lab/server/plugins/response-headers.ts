import { definePlugin } from "nitro";

import { applyMediaRange } from "../media-ranges.ts";
import { applyResponseHeaders } from "../response-headers.ts";

export default definePlugin((app) => {
  const fetch = app.fetch;
  app.fetch = async (request) => applyMediaRange(await fetch(request), request);
  app.hooks.hook("response", (response, event) => {
    applyResponseHeaders(response, new URL(event.req.url).pathname);
  });
});
