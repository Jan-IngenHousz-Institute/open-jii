import { eq } from "drizzle-orm";
import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { KitAdministrationData } from "../../../core/models/kit-administration.ts";
import type { readKitAdministrationSnapshot } from "../../../infrastructure/repositories/kit-administration.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function changeKitConsumable(
	tx: Transaction,
	actor: Actor,
	data: Extract<KitAdministrationData, { action: "consumable" }>,
	before: Awaited<ReturnType<typeof readKitAdministrationSnapshot>>,
) {
	const previous = before.consumables.find((row) => row.key === data.key);
	if (data.create ? !!previous : !previous)
		throw new Error(
			data.create
				? "This consumable key already exists"
				: "Consumable was not found",
		);
	if (
		!data.active &&
		before.rules.some((rule) => rule.active && rule.consumableKey === data.key)
	)
		throw new Error(
			"Disable or remap active rules using this consumable before deactivating it.",
		);
	const values = { name: data.name, active: data.active };
	if (
		previous &&
		previous.name === values.name &&
		previous.active === values.active
	)
		return { revision: before.revision };
	const [saved] = data.create
		? await tx
				.insert(s.consumables)
				.values({ key: data.key, ...values })
				.returning()
		: await tx
				.update(s.consumables)
				.set(values)
				.where(eq(s.consumables.key, data.key))
				.returning();
	await writeEvent(tx, actor.id, "consumable_changed", null, {
		key: data.key,
		before: previous ?? null,
		after: saved,
		reason: data.changeReason,
	});
}
