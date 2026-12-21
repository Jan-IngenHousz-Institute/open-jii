import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { excludedFromBasicReads } from "../../shared/disclosure.ts";
import { zPaginated, zPaginationQuery } from "../../shared/listing.ts";
import { zAgentWrite } from "./write.schema.ts";

const interactive = excludedFromBasicReads("account").meta({
  name: "openjii/interactive",
  init: (meta) => ({ ...meta, published: false }),
});
export const agentChangeContract = {
  listDisconnectedApps: interactive
    .errors({ access_lost: {} })
    .meta(
      openapi({ method: "GET", path: "/api/v1/agent-changes/disconnected", successStatus: 200 }),
    )
    .input(z.object({}))
    .output(z.array(zAgentWrite.pick({ userId: true, clientId: true, clientName: true }))),
  listAgentWrites: interactive
    .errors({ access_lost: {} })
    .meta(openapi({ method: "GET", path: "/api/v1/agent-changes/writes", successStatus: 200 }))
    .input(zPaginationQuery.extend({ clientId: z.string().min(1) }))
    .output(zPaginated(zAgentWrite)),
};
