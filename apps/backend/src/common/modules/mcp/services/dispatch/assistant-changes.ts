/**
 * What the assistant may do with a change operation once the researcher allows changes:
 * - `ordinary` creates or edits the researcher's own work, and runs straight away.
 * - `ask` changes who can see or join something, contacts someone, publishes, runs code, or deletes
 *   what its input leaves out. It needs a yes.
 * - `never` cannot be found or called.
 *
 * An operation that fits two groups takes the stricter one, and one missing here is refused.
 */
export type ChangeGroup = "ordinary" | "ask" | "never";

export const CHANGE_GROUPS: Readonly<Record<string, ChangeGroup>> = {
  "experiments.createExperiment": "ordinary",
  "experiments.updateExperiment": "ordinary",
  "experiments.setVisibility": "ask",
  "experiments.deleteExperiment": "never",
  // Starts a paid job and leaves a file that others in the experiment can download.
  "experiments.initiateExport": "ask",
  "experiments.addAnnotation": "ordinary",
  "experiments.addAnnotationsBulk": "ordinary",
  // Deletes the text of a flag when the input leaves it out, whoever wrote it.
  "experiments.updateAnnotation": "ask",
  "experiments.deleteAnnotation": "never",
  "experiments.deleteAnnotationsBulk": "never",
  "experiments.addExperimentLocations": "ordinary",
  // Replaces every location, so one left out of the list is deleted.
  "experiments.updateExperimentLocations": "ask",
  "experiments.removeExperimentDevice": "never",
  "experiments.createExperimentMetadata": "ordinary",
  // Replaces the whole sheet, so a row or column left out is deleted.
  "experiments.updateExperimentMetadata": "ask",
  "experiments.deleteExperimentMetadata": "never",
  "experiments.createFlow": "ordinary",
  "experiments.updateFlow": "ordinary",
  // Attaching and upgrading publish a workbook version when the workbook has unpublished edits.
  "experiments.attachWorkbook": "ask",
  "experiments.upgradeWorkbookVersion": "ask",
  // Removes the experiment's flow, and only attaching again, which needs a yes, brings it back.
  "experiments.detachWorkbook": "ask",
  // Copies the version's cells into the flow, which shows them to everyone who can see the
  // experiment, even when the workbook is private.
  "experiments.setWorkbookVersion": "ask",
  "experiments.createExperimentDashboard": "ordinary",
  "experiments.updateExperimentDashboard": "ordinary",
  "experiments.deleteExperimentDashboard": "never",
  "experiments.createExperimentVisualization": "ordinary",
  "experiments.updateExperimentVisualization": "ordinary",
  "experiments.deleteExperimentVisualization": "never",
  "experiments.createJoinRequest": "ask",
  "experiments.approveJoinRequest": "ask",
  "experiments.rejectJoinRequest": "ask",
  "experiments.cancelJoinRequest": "ask",
  "experiments.revokeJoinCode": "ask",
  "experiments.redeemJoinCode": "ask",
  "experiments.createTransferRequest": "never",
  "experiments.projectTransfer": "never",

  "iot.ensureMobileDevice": "never",
  "iot.registerIotDevice": "never",
  "iot.bulkRegisterIotDevices": "never",
  "iot.deleteIotDevice": "never",
  "iot.revokeIotCredentials": "never",
  "iot.retireIotDevice": "never",
  "iot.reinstateIotDevice": "never",
  "iot.onboardDevice": "never",
  "iot.createIotDeviceGroup": "ordinary",
  "iot.updateIotDeviceGroup": "ordinary",
  "iot.deleteIotDeviceGroup": "never",
  "iot.onboardIotDeviceGroup": "never",
  "iot.revokeIotDeviceGroupCredentials": "never",
  "iot.addIotDeviceGroupMembers": "ask",
  "iot.removeIotDeviceGroupMember": "ask",
  // A definition's script computes the coefficients that instruments are corrected with.
  "iot.createCalibrationDefinition": "never",
  "iot.updateCalibrationDefinition": "never",
  "iot.deleteCalibrationDefinition": "never",
  "iot.setCalibrationDefinitionVisibility": "ask",
  "iot.createCalibrationRun": "never",
  "iot.createExternalCalibrationRun": "never",
  "iot.approveCalibrationRun": "never",
  "iot.rejectCalibrationRun": "never",
  "iot.reportDeviceCalibrationWrite": "never",

  "macros.createMacro": "ordinary",
  "macros.updateMacro": "ordinary",
  "macros.deleteMacro": "never",
  "macros.setVisibility": "ask",
  "macros.addCompatibleProtocols": "ordinary",
  // Unlinks the two. Both stay as they are, and adding the link again restores it.
  "macros.removeCompatibleProtocol": "ordinary",
  // Runs the macro's code on the platform's paid compute.
  "macros.executeMacro": "ask",
  // Accepts only signed webhook requests.
  "macros.executeMacroBatch": "never",

  "newsletter.subscribe": "never",
  "newsletter.subscribeDirect": "never",
  "newsletter.unsubscribe": "never",

  "notifications.markNotificationsRead": "never",
  "notifications.markAllNotificationsRead": "never",
  "notifications.updateNotificationPreference": "never",
  "notifications.unsubscribeEmailByToken": "never",
  "notifications.resubscribeEmailByToken": "never",

  "organizations.setOrganizationProfileDisplay": "never",
  "organizations.linkOrganizationRor": "never",
  "organizations.unlinkOrganizationRor": "never",
  "organizations.createOrganizationJoinRequest": "ask",
  "organizations.cancelMyOrganizationJoinRequest": "ask",
  "organizations.decideOrganizationJoinRequest": "ask",

  "protocols.createProtocol": "ordinary",
  "protocols.updateProtocol": "ordinary",
  "protocols.deleteProtocol": "never",
  "protocols.setVisibility": "ask",
  "protocols.addCompatibleMacros": "ordinary",
  "protocols.removeCompatibleMacro": "ordinary",

  "sharing.createGrant": "ask",
  "sharing.updateGrant": "ask",
  "sharing.revokeGrant": "ask",
  "sharing.leaveResource": "ask",
  "sharing.transferResourceAdmin": "never",
  "sharing.transferResourceOrganization": "never",

  "users.createUserProfile": "never",
  "users.importFromOrcid": "never",
  "users.setAffiliationFromRor": "never",
  "users.deleteUser": "never",
  "users.createInvitation": "ask",
  "users.revokeInvitation": "ask",
  "users.markWhatsNewSeen": "never",

  "visits.recordVisit": "never",

  "workbooks.createWorkbook": "ordinary",
  "workbooks.updateWorkbook": "ordinary",
  "workbooks.deleteWorkbook": "never",
  "workbooks.setVisibility": "ask",
  "workbooks.publishWorkbookVersion": "ask",
};

interface AskWhen {
  /** Leaving visibility out creates a public item, which cannot be made private again. */
  notPrivate?: true;
  fields: readonly string[];
}

/** Input that makes an ordinary change need a yes, because it decides who can see or join the item. */
export const ASK_WHEN: Readonly<Record<string, AskWhen>> = {
  "experiments.createExperiment": {
    notPrivate: true,
    fields: ["organizationId", "members", "embargoUntil"],
  },
  // Making an archived experiment active again also reopens its join codes.
  "experiments.updateExperiment": { fields: ["status", "embargoUntil", "anonymizeContributors"] },
  "iot.createIotDeviceGroup": { fields: ["organizationId"] },
  "macros.createMacro": { notPrivate: true, fields: ["organizationId"] },
  "protocols.createProtocol": { notPrivate: true, fields: ["organizationId"] },
  "workbooks.createWorkbook": { notPrivate: true, fields: ["organizationId"] },
};

export function needsApproval(name: string, input: Record<string, unknown>) {
  if (CHANGE_GROUPS[name] !== "ordinary") return true;
  if (!Object.hasOwn(ASK_WHEN, name)) return false;
  const { notPrivate, fields } = ASK_WHEN[name];
  return (
    (notPrivate === true && input.visibility !== "private") ||
    fields.some((field) => input[field] !== undefined)
  );
}

/** Tells the model which input turns an ordinary change into one that needs a yes. */
export function approvalNote(name: string) {
  if (!Object.hasOwn(ASK_WHEN, name)) return undefined;
  const { notPrivate, fields } = ASK_WHEN[name];
  return [
    notPrivate && 'Needs approval unless visibility is "private".',
    `Needs approval when it sets ${fields.join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Reads outside the basic set, because they return people's names or addresses. Each supplies an ID
 * that a change above takes and no basic read returns. Available only while changes are allowed.
 */
export const READS_FOR_CHANGES: ReadonlySet<string> = new Set([
  // The user ID for sharing.createGrant.
  "sharing.searchGranteeUsers",
  // The grant ID for sharing.updateGrant and sharing.revokeGrant.
  "sharing.listGrants",
  // The request ID for experiments.approveJoinRequest and experiments.rejectJoinRequest.
  "experiments.listJoinRequests",
  // The request ID for experiments.cancelJoinRequest.
  "experiments.getMyJoinRequest",
  // The request ID for organizations.decideOrganizationJoinRequest.
  "organizations.listOrganizationJoinRequests",
  // The invitation ID for users.revokeInvitation.
  "users.listInvitations",
]);
