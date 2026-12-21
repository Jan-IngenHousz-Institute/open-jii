import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { excludedFromBasicReads } from "../../shared/disclosure.ts";
import {
  zNewsletterStatusResponse,
  zNewsletterSubscribeBody,
  zNewsletterSubscribeResponse,
} from "./newsletter.schema.ts";

export const newsletterContract = {
  subscribe: oc
    .meta(openapi({ method: "POST", path: "/api/v1/newsletter/subscribe", successStatus: 200 }))
    .input(zNewsletterSubscribeBody)
    .output(zNewsletterSubscribeResponse),
  getStatus: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/newsletter/status", successStatus: 200 }))
    .output(zNewsletterStatusResponse),
  subscribeDirect: oc
    .meta(openapi({ method: "POST", path: "/api/v1/newsletter/subscription", successStatus: 200 }))
    .output(zNewsletterStatusResponse),
  unsubscribe: oc
    .meta(
      openapi({ method: "DELETE", path: "/api/v1/newsletter/subscription", successStatus: 200 }),
    )
    .output(zNewsletterStatusResponse),
};
