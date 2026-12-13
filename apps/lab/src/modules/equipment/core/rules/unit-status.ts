import type * as s from "../../../../db/schema";
import type { Asset } from "../models/unit";
export function assertUsable(asset: Asset) {
	if (asset.status === "retired")
		throw new Error(`${asset.assetTag} is retired`);
}
export function custodyStatusAt(
	kind: (typeof s.locations.$inferSelect)["kind"],
) {
	return kind === "field_site" || kind === "external_org"
		? ("deployed" as const)
		: ("allocated" as const);
}
