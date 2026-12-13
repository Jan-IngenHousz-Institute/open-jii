import { and, eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";

import type { Actor } from "../../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { isOpenProposalActor } from "../../../../identity/infrastructure/better-auth/open-proposals.server.ts";
import { proposalDraftState, submitProposalInput } from "../../../core/models/proposal.ts";
import type {
  ProposalAnswers,
  ProposalContents,
  ProposalDraftState,
  ProposalRecord,
} from "../../../core/models/proposal.ts";
import { proposalLineCountRole } from "../../../core/rules/proposal-line-role.ts";
import { requireProposalTeamSites } from "../../../core/rules/proposal-sites.ts";
import { requireProposalVersion } from "../../../core/rules/proposal-version.ts";
import { readProposalContents } from "../../../infrastructure/repositories/proposal-contents.repository.server.ts";
import { proposalRecordById } from "../../services/proposal-access.server.ts";
import {
  requireProposalActor,
  requireProposalProjectSelection,
} from "../../services/proposal-authorization.server.ts";
import { requireProposalSubmissionSlot } from "../../services/proposal-limits.server.ts";
import { resolveProposalRequester } from "../../services/proposal-requester.server.ts";
import { buildProposalPreview } from "../../services/proposal-suggestions.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";

function requestedLines(
  state: ProposalDraftState,
  frame: Awaited<ReturnType<typeof buildProposalPreview>>,
) {
  const lines = frame.kit.lines.map((line) => ({
    ...line,
    suggestedQuantity: line.quantity,
    requestedQuantity: line.quantity,
    researcherReason: "",
  }));
  const seen = new Set<string>();
  for (const edit of state.edits) {
    const key = `${edit.siteKey}:${edit.itemKind}:${edit.itemKey}`;
    if (seen.has(key)) throw new Error("An item can appear only once per site");
    seen.add(key);
    if (!frame.answers.sites.some((site) => site.key === edit.siteKey))
      throw new Error("An edited item has an unknown site");
    const requestedQuantity = Number(edit.quantity);
    if (
      !/^\d+$/.test(edit.quantity) ||
      !Number.isInteger(requestedQuantity) ||
      requestedQuantity < 0 ||
      requestedQuantity > 10000
    )
      throw new Error("Requested quantities must be whole numbers from 0 to 10,000");
    const existing = lines.find(
      (line) =>
        line.siteKey === edit.siteKey &&
        line.itemKind === edit.itemKind &&
        line.itemKey === edit.itemKey,
    );
    if (existing) {
      if (requestedQuantity !== existing.suggestedQuantity && !edit.reason.trim())
        throw new Error("Give a reason for each quantity you change or remove");
      existing.requestedQuantity = requestedQuantity;
      existing.researcherReason = edit.reason.trim();
    } else {
      const item = (
        edit.itemKind === "asset_type" ? frame.config.types : frame.config.consumables
      ).find((row) => row.key === edit.itemKey);
      if (!item) throw new Error("The added item is no longer in the catalogue");
      if (!edit.reason.trim()) throw new Error("Give a reason for each item you add");
      lines.push({
        siteKey: edit.siteKey,
        itemKind: edit.itemKind,
        itemKey: edit.itemKey,
        itemName: item.name,
        quantity: 0,
        suggestedQuantity: 0,
        requestedQuantity,
        researcherReason: edit.reason.trim(),
        reasons: [],
        ruleKeys: [],
      });
    }
  }
  if (!lines.some((line) => line.requestedQuantity > 0) && !frame.answers.otherMeasurement)
    throw new Error("Request at least one item or describe another measurement for the team");
  return lines;
}
function changes(
  before: ({ proposal: ProposalRecord } & ProposalContents) | null,
  answers: ProposalAnswers,
  lines: ReturnType<typeof requestedLines>,
) {
  if (!before) return [];
  const result: s.JsonObject[] = [];
  const old = before.proposal;
  for (const key of [
    "title",
    "aim",
    "setting",
    "experimentUrl",
    "projectId",
    "collectOn",
    "returnBy",
    "measure",
    "otherMeasurement",
    "text",
  ] as const)
    if (old[key] !== answers[key])
      result.push({ field: key, before: old[key], after: answers[key] });
  const oldSites = new Map(before.sites.map((site) => [site.key, site]));
  for (const site of answers.sites) {
    const previous = oldSites.get(site.key);
    for (const [key, value] of Object.entries(site))
      if (key !== "key" && previous?.[key as keyof typeof previous] !== value)
        result.push({
          field: `${site.key}.${key}`,
          before: previous ? (previous[key as keyof typeof previous] ?? null) : null,
          after: value,
        });
    oldSites.delete(site.key);
  }
  for (const key of oldSites.keys())
    result.push({ field: `${key}.site`, before: "present", after: null });
  const oldLines = new Map(
    before.lines
      .filter((line) => !line.adminAdded)
      .map((line) => [
        `${line.siteKey}.${line.itemKind}.${line.itemKey}`,
        {
          requestedQuantity: line.requestedQuantity,
          researcherReason: line.researcherReason,
          suggestedQuantity: line.suggestedQuantity,
          itemName: line.itemName,
          ruleReasons: line.ruleReasons,
          ruleKeys: line.ruleKeys,
        },
      ]),
  );
  for (const line of lines) {
    const key = `${line.siteKey}.${line.itemKind}.${line.itemKey}`;
    const previous = oldLines.get(key);
    const current = {
      requestedQuantity: line.requestedQuantity,
      researcherReason: line.researcherReason,
      suggestedQuantity: line.suggestedQuantity,
      itemName: line.itemName,
      ruleReasons: line.reasons,
      ruleKeys: line.ruleKeys,
    };
    for (const field of Object.keys(current) as (keyof typeof current)[])
      if (!isDeepStrictEqual(previous?.[field], current[field]))
        result.push({
          field: `${key}.${field}`,
          before: previous?.[field] ?? null,
          after: current[field],
        });
    oldLines.delete(key);
  }
  for (const [key, line] of oldLines) result.push({ field: key, before: line, after: null });

  return result;
}
export async function submitProposal(
  db: Database,
  actor: Actor,
  input: z.input<typeof submitProposalInput>,
) {
  const data = submitProposalInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const proposal = await proposalRecordById(tx, actor, data.id, true);
    requireProposalVersion(proposal, data.version);
    if (!["draft", "changes_requested"].includes(proposal.status) || !proposal.draftState)
      throw new Error("Only a saved draft or a proposal awaiting changes can be submitted");
    const submittedAt = new Date();
    await requireProposalSubmissionSlot(tx, actor.id, submittedAt);
    const state = proposalDraftState.parse(proposal.draftState);
    requireProposalProjectSelection(actor, state.answers.projectId);
    const frame = await buildProposalPreview(tx, state);
    if (frame.kit.fingerprint !== state.suggestionFingerprint)
      throw new Error(
        "Review the suggested kit before submitting. The answers or kit rules have changed.",
      );
    if (!frame.answers.collectOn || new Date(`${frame.answers.returnBy}T23:59:00Z`) <= new Date())
      throw new Error("Choose a loan window that has not ended");

    const previous = await readProposalContents(tx, proposal);
    requireProposalTeamSites(previous, frame.answers.sites);
    const lines = requestedLines(state, frame);
    const old = proposal.status === "changes_requested" ? { proposal, ...previous } : null;
    const diff = changes(old, frame.answers, lines);
    const personId = isOpenProposalActor(actor)
      ? null
      : await resolveProposalRequester(tx, await requireProposalActor(tx, actor), actor.id);
    // Team-owned records and their site identities survive every revision.
    await tx
      .delete(s.proposalLines)
      .where(
        and(eq(s.proposalLines.proposalId, proposal.id), eq(s.proposalLines.adminAdded, false)),
      );
    for (const site of previous.sites) {
      if (!frame.answers.sites.some((next) => next.key === site.key))
        await tx.delete(s.proposalSites).where(eq(s.proposalSites.id, site.id));
    }
    const savedSites: (typeof s.proposalSites.$inferSelect)[] = [];
    for (const site of frame.answers.sites) {
      const existing = previous.sites.find((row) => row.key === site.key);
      const [saved] = existing
        ? await tx
            .update(s.proposalSites)
            .set({
              ...site,
              locationId:
                existing.name === site.name && existing.place === site.place
                  ? existing.locationId
                  : null,
            })
            .where(eq(s.proposalSites.id, existing.id))
            .returning()
        : await tx
            .insert(s.proposalSites)
            .values({ ...site, proposalId: proposal.id })
            .returning();
      savedSites.push(saved);
    }
    if (lines.length)
      await tx.insert(s.proposalLines).values(
        lines.map((line) => ({
          proposalId: proposal.id,
          siteId: savedSites.find((site) => site.key === line.siteKey)?.id ?? "",
          itemKind: line.itemKind,
          typeId:
            line.itemKind === "asset_type"
              ? frame.config.types.find((type) => type.key === line.itemKey)?.id
              : null,
          consumableKey: line.itemKind === "consumable" ? line.itemKey : null,
          itemName: line.itemName,
          countRole: proposalLineCountRole(line, frame.config.rules),
          suggestedQuantity: line.suggestedQuantity,
          requestedQuantity: line.requestedQuantity,
          researcherReason: line.researcherReason,
          ruleReasons: line.reasons,
          ruleKeys: line.ruleKeys,
        })),
      );
    const { sites: _sites, ...answers } = frame.answers;
    const [saved] = await tx
      .update(s.proposals)
      .set({
        ...answers,
        requesterPersonId: personId,
        status: "submitted",
        draftState: null,
        suggestionParameters: frame.kit.parameters,
        suggestionNotices: frame.kit.notices,
        submittedAt,
        updatedAt: new Date(),
        version: proposal.version + 1,
      })
      .where(eq(s.proposals.id, proposal.id))
      .returning();
    await writeEvent(
      tx,
      actor.id,
      old ? "proposal_resubmitted" : "proposal_submitted",
      null,
      {
        proposalId: proposal.id,
        reference: proposal.reference,
        setting: answers.setting,
        changes: diff,
        sites: frame.answers.sites.map((site) => ({ ...site })),
        lines: lines.map((line) => ({ ...line })),
      },
      submittedAt,
    );
    return { id: saved.id, version: saved.version };
  });
}
