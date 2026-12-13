import {
	SEED_LABEL_LIMIT,
	seedLabelCode,
	seedLabelPacketIds,
} from "../models/label.ts";

export function seedLabelOrigin(stage: string | undefined) {
	if (stage === "dev") return "https://lab.dev.openjii.org";
	if (!stage || stage === "prod") return "https://lab.openjii.org";
	throw new Error("Unknown Lab environment for seed labels");
}
export type SeedLabelOrigin = ReturnType<typeof seedLabelOrigin>;

export function seedLabelUrl(code: string, origin: SeedLabelOrigin) {
	return `${origin}/l/${seedLabelCode.parse(code)}`;
}

export function addSeedLabelPackets(
	current: readonly string[],
	incoming: readonly string[],
) {
	const result = [
		...new Set([
			...seedLabelPacketIds.parse(current),
			...seedLabelPacketIds.parse(incoming),
		]),
	];
	if (result.length > SEED_LABEL_LIMIT)
		throw new Error(
			`The print queue holds at most ${SEED_LABEL_LIMIT} packets. Print or clear it first.`,
		);
	return result;
}
