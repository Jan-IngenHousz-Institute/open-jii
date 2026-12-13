import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { proposalDraftState } from "../../../core/models/proposal.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";

type Detail = Awaited<ReturnType<typeof readProposal>>;

export async function readOpenProposal(db: Database, actor: Actor, id: string) {
  const data = await readProposal(db, actor, id);
  const p = data.proposal;
  const draftState = p.draftState ? proposalDraftState.parse(p.draftState) : null;
  if (draftState) draftState.answers.projectId = "";
  const editState = proposalDraftState.parse(data.editState);
  editState.answers.projectId = "";
  const titles: Record<string, string> = {
    proposal_draft_created: "Draft created",
    proposal_draft_saved: "Draft saved",
    proposal_submitted: "Submitted",
    proposal_resubmitted: "Resubmitted",
    proposal_approved: "Approved",
    proposal_changes_requested: "Changes requested",
    proposal_declined: "Declined",
    proposal_cancelled: "Proposal cancelled",
    proposal_closed: "Proposal closed",
    proposal_line_added: "Equipment team added kit items",
    allocation_extended: "Return date extended",
    allocated: "Unit checked out",
    returned: "Unit returned",
    reserved: "Unit reserved",
    reservation_cancelled: "Reservation cancelled",
  };
  const history: Detail["history"] = data.history.flatMap((event) => {
    const summary =
      event.kind === "proposal_message_posted" && typeof event.payload.extensionDate === "string"
        ? "Extension requested"
        : titles[event.kind];
    return summary ? [{ id: event.id, ts: event.ts, kind: event.kind, payload: { summary } }] : [];
  });
  return {
    openAccess: true as const,
    proposal: {
      id: p.id,
      reference: p.reference,
      title: p.title,
      aim: p.aim,
      setting: p.setting,
      experimentUrl: p.experimentUrl,
      collectOn: p.collectOn,
      returnBy: p.returnBy,
      status: p.status,
      measure: p.measure,
      otherMeasurement: p.otherMeasurement,
      text: p.text,
      version: p.version,
      decisionReason: p.decisionReason,
      cancelReason: p.cancelReason,
      suggestionNotices: p.suggestionNotices,
      draftState,
    },
    sites: data.sites.map((site) => ({
      id: site.id,
      key: site.key,
      name: site.name,
      place: site.place,
      plots: site.plots,
      continuousPlots: site.continuousPlots,
      spotPeople: site.spotPeople,
      mainsNearby: site.mainsNearby,
      internet: site.internet,
      mobile: site.mobile,
      exposed: site.exposed,
      shaded: site.shaded,
    })),
    lines: data.lines.map((line) => ({
      id: line.id,
      siteId: line.siteId,
      siteKey: line.siteKey,
      itemKind: line.itemKind,
      itemKey: line.itemKey,
      itemName: line.itemName,
      adminAdded: line.adminAdded,
      countRole: line.countRole,
      suggestedQuantity: line.suggestedQuantity,
      requestedQuantity: line.requestedQuantity,
      researcherReason: line.researcherReason,
      ruleReasons: line.ruleReasons,
      approvedQuantity: line.approvedQuantity,
      teamNote: line.teamNote,
      delivered: line.delivered,
    })),
    messages: data.messages.map((message) => ({
      id: message.id,
      body: message.body,
      createdAt: message.createdAt,
      authorName: message.authorName,
      requester: message.authorUserId === p.requesterUserId,
    })),
    units: data.units.map((row) => ({
      id: row.allocation.id,
      tag: row.asset.assetTag,
      typeName: row.typeName,
      startsAt: row.allocation.startsAt,
      expectedEndAt: row.allocation.expectedEndAt,
      endedAt: row.allocation.endedAt,
      status: row.allocation.status,
    })),
    history,
    experimentLink: data.experimentLink,
    editState,
  };
}
