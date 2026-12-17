import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { firstPartyOnly } from "../../shared/disclosure.ts";
import { zRecentlyOpened, zRecentlyOpenedQuery, zRecordVisitBody } from "./visit.schema.ts";

export const visitContract = {
  recordVisit: oc
    .meta(openapi({ method: "POST", path: "/api/v1/visits", successStatus: 204 }))
    .input(zRecordVisitBody)
    .output(z.void()),
  listRecentlyOpened: firstPartyOnly("account")
    .meta(openapi({ method: "GET", path: "/api/v1/recently-opened", successStatus: 200 }))
    .input(zRecentlyOpenedQuery)
    .output(zRecentlyOpened),
};
