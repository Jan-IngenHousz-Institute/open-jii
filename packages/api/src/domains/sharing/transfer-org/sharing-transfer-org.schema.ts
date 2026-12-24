import { z } from "zod";

/**
 * Device groups are absent on purpose: a group gathers devices that each keep their own
 * organization, so moving the group alone would strand its members. A device moves with its
 * certificate and Thing, which name no organization.
 */
export const zTransferableResourceType = z.enum([
  "experiment",
  "macro",
  "protocol",
  "workbook",
  "calibration_definition",
  "device",
]);

export const zTransferResourcePathParams = z.object({
  resourceType: zTransferableResourceType,
  id: z.string().guid().describe("ID of the resource being transferred"),
});

export const zTransferResourceBody = z.object({
  targetOrganizationId: z
    .string()
    .guid()
    .describe("Organization to move the resource to; the caller must be a member of it"),
});

/**
 * The resource's new home. Team grants and the target organization's own grant are
 * dropped. A device also leaves the old organization's experiments and groups, and the
 * grants its members held on it go. Everything else survives the move.
 */
export const zTransferResourceResponse = z.object({
  resourceType: zTransferableResourceType,
  resourceId: z.string().guid(),
  organizationId: z.string().guid(),
});

export type TransferableResourceType = z.infer<typeof zTransferableResourceType>;
export type TransferResourceBody = z.infer<typeof zTransferResourceBody>;
export type TransferResourceResponse = z.infer<typeof zTransferResourceResponse>;
