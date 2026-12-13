import {
  createServerEntry,
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";

import { boundedRequest } from "./common/http/request-body.server.ts";

const handler = createStartHandler(defaultStreamHandler);
export default createServerEntry({
  async fetch(request, options) {
    const bounded = await boundedRequest(request);
    return bounded instanceof Response ? bounded : handler(bounded, options);
  },
});
