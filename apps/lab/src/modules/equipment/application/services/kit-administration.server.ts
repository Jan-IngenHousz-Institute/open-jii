import type { Actor } from "../../../../common/transaction.server";
import { domainTransaction } from "../../../../common/transaction.server";
import type { Database } from "../../../../db/client.server";
import {
	type KitAdministrationInput,
	kitAdministrationInput,
} from "../../core/models/kit-administration";
import { readKitAdministrationSnapshot } from "../../infrastructure/repositories/kit-administration.repository.server";
import { changeKitConsumable } from "../use-cases/change-kit-consumable/change-kit-consumable.server";
import { changeKitRule } from "../use-cases/change-kit-rule/change-kit-rule.server";
import { setKitParameters } from "../use-cases/set-kit-parameters/set-kit-parameters.server";
import { requireKitRuleAdministrator } from "./kit-rule-authorization.server";
export async function changeKitAdministration(
	db: Database,
	actor: Actor,
	input: KitAdministrationInput,
) {
	const data = kitAdministrationInput.parse(input);
	return domainTransaction(db, async (tx) => {
		await requireKitRuleAdministrator(tx, actor);
		const before = await readKitAdministrationSnapshot(tx);
		if (before.revision !== data.revision)
			throw new Error(
				"Kit settings changed in another window. Reload them before saving.",
			);
		if (data.action === "parameters")
			await setKitParameters(tx, actor, data, before);
		else if (data.action === "consumable") {
			const unchanged = await changeKitConsumable(tx, actor, data, before);
			if (unchanged) return unchanged;
		} else await changeKitRule(tx, actor, data, before);
		return { revision: (await readKitAdministrationSnapshot(tx)).revision };
	});
}
