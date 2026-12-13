import { describe, expect, it } from "vitest";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts";
import { cancelOwnProposal } from "../cancel-own-proposal/cancel-own-proposal.server";
import { postProposalMessage } from "../post-proposal-message/post-proposal-message.server";
import { readMyProposals } from "../read-my-proposals/read-my-proposals.server";
import { saveProposalDraft } from "../save-proposal-draft/save-proposal-draft.server";
import { submitProposal } from "../submit-proposal/submit-proposal.server";
import { readProposal } from "./read-proposal.server";

describe("proposalDraftContext", () => {
	const context = proposalDraftContext();
	const { other, admin, state, save } = context;
	it("restricts private proposals to their owner and current administrators", async () => {
		const saved = await save();
		await expect(
			readProposal(context.store.db, other, saved.id),
		).rejects.toThrow("not found");
		await expect(
			readProposal(context.store.db, { ...other, role: "admin" }, saved.id),
		).rejects.toThrow("not found");
		expect(
			(await readProposal(context.store.db, admin, saved.id)).proposal.id,
		).toBe(saved.id);
		expect(await readMyProposals(context.store.db, other)).toEqual([]);
		expect(await readMyProposals(context.store.db, admin)).toEqual([]);
		await expect(
			saveProposalDraft(context.store.db, other, { ...saved, state: state() }),
		).rejects.toThrow("not found");
		await expect(
			submitProposal(context.store.db, admin, saved),
		).rejects.toThrow("not found");
	});
	it("treats a saved administrator without proved membership as ordinary for other people's proposals", async () => {
		const saved = await save();
		// ensureSession strips administration from the actor when the proof is absent.
		const unproved = { ...admin, role: "user" };
		for (const work of [
			() => readProposal(context.store.db, unproved, saved.id),
			() =>
				postProposalMessage(context.store.db, unproved, {
					id: saved.id,
					messageId: crypto.randomUUID(),
					body: "Refused",
				}),
			() =>
				cancelOwnProposal(context.store.db, unproved, {
					id: saved.id,
					version: saved.version,
					reason: "Refused",
				}),
		])
			await expect(work()).rejects.toThrow("not found");
		expect(
			(await readProposal(context.store.db, admin, saved.id)).proposal.id,
		).toBe(saved.id);
	});
});
