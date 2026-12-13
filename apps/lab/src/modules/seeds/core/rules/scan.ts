import { seedLabelCode } from "../models/label.ts";
import type { SeedLabelOrigin } from "./label.ts";

export function parseSeedScan(
	value: string,
	origin: SeedLabelOrigin,
): { kind: "seed"; code: string } | { kind: "instrument"; tag: string } | null {
	const text = value.trim();
	if (text.length > 2048) return null;
	let candidate = text.toUpperCase();
	let kind: "seed" | "instrument" | undefined;
	if (text.startsWith("/") || text.includes(":")) {
		try {
			if (text.startsWith("//")) return null;
			const url = new URL(text, origin);
			if (url.search || url.hash || url.username || url.password) return null;
			const legacy = origin === "https://lab.openjii.org" &&
				url.origin === "https://equipment.openjii.org";
			if (url.protocol !== "https:" || url.port || (url.origin !== origin && !legacy))
				return null;
			const seed = url.pathname.match(/^\/l\/([^/]+)$/);
			const instrument = url.pathname.match(/^\/assets\/([^/]+)$/);
			if (seed) {
				candidate = decodeURIComponent(seed[1]).toUpperCase();
				kind = "seed";
			} else if (instrument) {
				candidate = decodeURIComponent(instrument[1]).toUpperCase();
				kind = "instrument";
			} else return null;
		} catch {
			return null;
		}
	}
	if (kind !== "instrument" && seedLabelCode.safeParse(candidate).success)
		return { kind: "seed", code: candidate };
	if (kind !== "seed" && /^[A-Z]{2,8}-\d+$/.test(candidate))
		return { kind: "instrument", tag: candidate };
	return null;
}
