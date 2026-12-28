import { oc } from "@orpc/contract";

// The basic read scope omits these operations. An explicit API grant follows
// publication and native authorization, independently of this compatibility rule.
type BasicReadExclusion =
  | "account"
  | "administration"
  | "external-request"
  | "file-attribution"
  | "access-link"
  | "device-state"
  | "infrastructure";

export function excludedFromBasicReads(reason: BasicReadExclusion) {
  return oc.meta({
    name: "openjii/excluded-from-basic-reads",
    init: (meta) => ({ ...meta, excludedFromBasicReads: reason }),
  });
}

// Only for the researcher in our own apps: routes that hand out a bearer capability, and closing
// the account. Never for a connected app or the assistant.
export const nonDelegable = oc.meta({
  name: "openjii/non-delegable",
  init: (meta) => ({ ...meta, nonDelegable: true }),
});

// For our own apps. Never published, so no connected app can call it.
export const interactive = excludedFromBasicReads("account").meta({
  name: "openjii/interactive",
  init: (meta) => ({ ...meta, published: false }),
});
