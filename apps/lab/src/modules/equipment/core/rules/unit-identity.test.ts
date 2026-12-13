import { expect, it } from "vitest";
import { canonicalSerial } from "./unit-identity.ts";

it("canonicalizes unit identity and the byte-reversed calibration rig", () => {
	expect(canonicalSerial("ambit", "bcf10b75dc3c", "calibration-rig")).toBe(
		"3C:DC:75:0B:F1:BC",
	);
	expect(canonicalSerial("ambyte", "20:6e:f1:fa:79:9c")).toBe(
		"20:6E:F1:FA:79:9C",
	);
	expect(canonicalSerial("multispeq", "03:25:05:AB")).toBe("03:25:05:ab");
	expect(() => canonicalSerial("multispeq", "mock-1")).toThrow();
	expect(() => canonicalSerial("multispeq", "HELIOS-MS7-240901")).toThrow();
});
