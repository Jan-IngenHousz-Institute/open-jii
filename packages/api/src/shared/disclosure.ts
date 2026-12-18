import { oc } from "@orpc/contract";

// The researcher may access these in the application. Delegation needs a
// separate disclosure decision even when HTTP and the resource guard say read.
type Disclosure =
  | "account"
  | "administration"
  | "external-request"
  | "file-attribution"
  | "access-link"
  | "device-state"
  | "infrastructure";

export function firstPartyOnly(disclosure: Disclosure) {
  return oc.meta({
    name: "openjii/disclosure",
    init: (meta) => ({ ...meta, disclosure }),
  });
}
