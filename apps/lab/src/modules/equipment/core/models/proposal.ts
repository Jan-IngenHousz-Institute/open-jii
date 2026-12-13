import { z } from "zod";

import type * as s from "../../../../db/schema.ts";
export const proposalSetting = z.enum(["lab", "growth_chamber", "greenhouse", "field"]);
export const proposalStatus = z.enum([
  "draft",
  "submitted",
  "changes_requested",
  "approved",
  "declined",
  "cancelled",
  "closed",
]);
export const proposalMeasure = z.enum(["continuous", "spot", "both", "other"]);
export const siteConditions = z.object({
  mainsNearby: z.boolean(),
  internet: z.enum(["institute_wifi", "other_wifi", "none"]),
  mobile: z.enum(["good", "patchy", "none"]),
  exposed: z.boolean(),
  shaded: z.boolean(),
});
export const proposalSiteInput = siteConditions
  .extend({
    key: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    name: z.string().trim().min(1).max(200),
    place: z.string().trim().min(1).max(1000),
    plots: z.number().int().min(1).max(10000),
    continuousPlots: z.number().int().min(0).max(10000),
    spotPeople: z.number().int().min(0).max(1000),
  })
  .refine(
    (site) => site.continuousPlots <= site.plots,
    "Continuous plots must not exceed the number of plots or plants",
  );
export const experimentUrl = z.union([
  z.literal(""),
  z
    .url()
    .max(2000)
    .refine((value) => {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        /^\/(?:[a-z]{2}(?:-[a-zA-Z]{2})?\/)?platform\/experiments\/[^/]+(?:\/.*)?$/.test(
          url.pathname,
        ) &&
        (url.hostname === "openjii.org" || url.hostname.endsWith(".openjii.org"))
      );
    }, "Use an HTTPS openjii.org link with a /platform/experiments/ identifier"),
]);
export const proposalAnswers = z
  .object({
    title: z.string().trim().min(1).max(200),
    aim: z.string().trim().min(1).max(2000),
    setting: proposalSetting,
    experimentUrl: experimentUrl.default(""),
    projectId: z.uuid().nullable().default(null),
    collectOn: z.iso.date(),
    returnBy: z.iso.date(),
    measure: proposalMeasure,
    otherMeasurement: z.string().trim().max(4000).default(""),
    text: z.string().trim().max(10000).default(""),
    sites: z.array(proposalSiteInput).min(1).max(20),
  })
  .superRefine((value, ctx) => {
    if (value.returnBy < value.collectOn)
      ctx.addIssue({
        code: "custom",
        path: ["returnBy"],
        message: "Return by must be on or after Collect on",
      });
    if (new Set(value.sites.map((site) => site.key)).size !== value.sites.length)
      ctx.addIssue({
        code: "custom",
        path: ["sites"],
        message: "Site keys must be unique",
      });
    if (value.measure === "other" && !value.otherMeasurement)
      ctx.addIssue({
        code: "custom",
        path: ["otherMeasurement"],
        message: "Tell the team what you want to measure",
      });
  });
export type ProposalAnswers = z.infer<typeof proposalAnswers>;
export type ProposalSetting = z.infer<typeof proposalSetting>;
export type ProposalStatus = z.infer<typeof proposalStatus>;
export type ProposalMeasure = z.infer<typeof proposalMeasure>;
export type ProposalSiteInput = z.infer<typeof proposalSiteInput>;
const draftSite = z.object({
  key: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: z.string().max(200),
  place: z.string().max(1000),
  plots: z.string().max(6),
  continuousPlots: z.string().max(6),
  spotPeople: z.string().max(6),
  mainsNearby: z.boolean().nullable(),
  internet: z.union([siteConditions.shape.internet, z.literal("")]),
  mobile: z.union([siteConditions.shape.mobile, z.literal("")]),
  exposed: z.boolean().nullable(),
  shaded: z.boolean().nullable(),
  sameScale: z.boolean(),
  sameConditions: z.boolean(),
});
export const proposalDraftState = z.object({
  answers: z.object({
    title: z.string().max(200),
    aim: z.string().max(2000),
    setting: z.union([proposalSetting, z.literal("")]),
    experimentUrl: z.string().max(2000),
    projectId: z.union([z.uuid(), z.literal("")]),
    collectOn: z.string().max(10),
    returnBy: z.string().max(10),
    measure: z.union([proposalMeasure, z.literal("")]),
    otherMeasurement: z.string().max(4000),
    text: z.string().max(10000),
    sites: z.array(draftSite).min(1).max(20),
  }),
  edits: z
    .array(
      z.object({
        siteKey: z.string().max(64),
        itemKind: z.enum(["asset_type", "consumable"]),
        itemKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        quantity: z.string().max(6),
        reason: z.string().max(2000),
      }),
    )
    .max(200),
  suggestionFingerprint: z.string().max(64),
});
export type ProposalDraftState = z.infer<typeof proposalDraftState>;
export const proposalInstrument = z.enum(["ambyte", "ambit", "minipar", "multispeq"]);
export const saveProposalDraftInput = z.object({
  id: z.uuid(),
  version: z.number().int().positive().nullable(),
  state: proposalDraftState,
});
export const proposalIdentityInput = z.object({ id: z.uuid() });
export const submitProposalInput = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
});
export const cancelProposalInput = submitProposalInput.extend({
  reason: z.string().trim().max(2000).default(""),
});
export const proposalSettingLabels = {
  lab: "Lab",
  growth_chamber: "Growth chamber",
  greenhouse: "Greenhouse",
  field: "Field",
};
export const proposalStatusLabels = {
  draft: "Draft",
  submitted: "Submitted",
  changes_requested: "Changes requested",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  closed: "Closed",
};
const decisionLine = z.object({
  id: z.uuid(),
  quantity: z.number().int().min(0).max(10000),
  note: z.string().trim().max(2000).default(""),
  tags: z.array(z.string().trim().min(1)).max(1000).default([]),
});
export const reviewProposalInput = z.discriminatedUnion("action", [
  submitProposalInput.extend({
    action: z.literal("approve"),
    projectId: z.uuid().nullable().optional(),
    lines: z.array(decisionLine).max(500),
    capacityAcknowledged: z.boolean().default(false),
  }),
  submitProposalInput.extend({
    action: z.literal("decide"),
    decision: z.enum(["changes_requested", "declined"]),
    reason: z.string().trim().min(1).max(10000),
  }),
  submitProposalInput.extend({
    action: z.literal("linkSite"),
    siteId: z.uuid(),
    locationId: z.uuid().nullable(),
  }),
  submitProposalInput.extend({
    action: z.literal("addLine"),
    siteId: z.uuid(),
    itemKind: z.enum(["asset_type", "consumable"]),
    itemKey: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(10000),
    note: z.string().trim().min(1).max(2000),
    capacityAcknowledged: z.boolean().default(false),
  }),
  submitProposalInput.extend({
    action: z.literal("handover"),
    lineId: z.uuid(),
  }),
  submitProposalInput.extend({
    action: z.literal("extend"),
    returnBy: z.iso.date(),
    reason: z.string().trim().min(1).max(2000),
  }),
]);
export type ReviewProposalInput = z.input<typeof reviewProposalInput>;
export const proposalMessageInput = proposalIdentityInput.extend({
  messageId: z.uuid(),
  body: z.string().trim().min(1).max(10000),
  extensionDate: z.iso.date().nullable().default(null),
});
export type ProposalRecord = typeof s.proposals.$inferSelect;
export type ProposalLine = typeof s.proposalLines.$inferSelect;
export interface ProposalContents {
  sites: (typeof s.proposalSites.$inferSelect)[];
  lines: (ProposalLine & { siteKey: string; itemKey: string })[];
}
export type ReviewProposalData = z.output<typeof reviewProposalInput>;
