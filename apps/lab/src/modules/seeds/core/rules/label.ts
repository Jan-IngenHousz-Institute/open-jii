import {
	SEED_LABEL_LIMIT,
	seedLabelCode,
	seedLabelPacketIds,
} from "../models/label.ts";

export function seedLabelUrl(code: string) {
	return `https://lab.openjii.org/l/${seedLabelCode.parse(code)}`;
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
