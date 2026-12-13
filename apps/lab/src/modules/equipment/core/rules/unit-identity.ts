export function canonicalSerial(
  kind: string,
  value: string,
  source: "standard" | "calibration-rig" = "standard",
) {
  const raw = value.trim();
  if (kind === "multispeq") {
    const serial = raw.toLowerCase();
    if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){3}$/.test(serial))
      throw new Error("MultispeQ identity must be four MAC bytes (03:25:05:25)");
    return serial;
  }
  if (kind === "ambit" || kind === "ambyte") {
    const compact = raw.replaceAll(":", "");
    if (!/^[0-9a-f]{12}$/i.test(compact)) throw new Error("Identity must be a six-byte MAC");
    const bytes = compact.match(/.{2}/g) ?? [];
    if (source === "calibration-rig") {
      if (kind !== "ambit") throw new Error("Only Ambits have calibration-rig identities");
      bytes.reverse();
    }
    return bytes.join(":").toUpperCase();
  }
  if (!raw) throw new Error("Serial number is required");
  return raw;
}
