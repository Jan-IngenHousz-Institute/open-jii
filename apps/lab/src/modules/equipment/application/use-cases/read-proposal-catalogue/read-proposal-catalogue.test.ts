import { describe, expect, it } from "vitest";
import * as s from "../../../../../db/schema";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts";
import { previewProposal } from "../preview-proposal/preview-proposal.server";
import { readProposalCatalogue } from "./read-proposal-catalogue.server";

describe("proposalDraftContext", () => {
	const context = proposalDraftContext();
	const { owner, admin, state } = context;
	it("returns an unavailable catalogue when kit parameters are missing or incomplete", async () => {
		await context.store.inspect`delete from kit_parameters`;
		expect(await readProposalCatalogue(context.store.db, owner)).toMatchObject({
			parameters: null,
		});
		await expect(
			previewProposal(context.store.db, owner, state()),
		).rejects.toThrow("Kit parameters haven't been set up");
		await context.store.db.insert(s.kitParameters).values({
			key: "ambitsPerAmbyte",
			value: 4,
			label: "Ambits per Ambyte",
			updatedBy: admin.id,
		});
		expect(await readProposalCatalogue(context.store.db, admin)).toMatchObject({
			parameters: null,
		});
	});
});
