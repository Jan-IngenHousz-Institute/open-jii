import type { Actor } from "../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { kitAdministrationInput } from "../../core/models/kit-administration.ts";
import type { KitAdministrationInput } from "../../core/models/kit-administration.ts";
import { readKitAdministrationSnapshot } from "../../infrastructure/repositories/kit-administration.repository.server.ts";
import { changeKitConsumable } from "../use-cases/change-kit-consumable/change-kit-consumable.server.ts";
import { changeKitRule } from "../use-cases/change-kit-rule/change-kit-rule.server.ts";
import { setKitParameters } from "../use-cases/set-kit-parameters/set-kit-parameters.server.ts";
import { requireKitRuleAdministrator } from "./kit-rule-authorization.server.ts";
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
      throw new Error("Kit settings changed in another window. Reload them before saving.");
    if (data.action === "parameters") await setKitParameters(tx, actor, data, before);
    else if (data.action === "consumable") {
      const unchanged = await changeKitConsumable(tx, actor, data, before);
      if (unchanged) return unchanged;
    } else await changeKitRule(tx, actor, data, before);
    return { revision: (await readKitAdministrationSnapshot(tx)).revision };
  });
}
