import { createHash } from "node:crypto";

import type { SowingListInput } from "../../core/models/sowing-list.ts";
import { parseSowingList } from "../../infrastructure/adapters/sowing-list-parser.server.ts";

export function sowingListContent(input: SowingListInput) {
  const rows = parseSowingList(input.csv);
  // Ignore file row order and CSV quoting; exact plot/replicate strings stay keys.
  const values = rows
    .map(({ identifier, replicate, lotCode, packetCode, amount }) => ({
      identifier,
      replicate,
      lotCode,
      packetCode,
      amount,
    }))
    .sort((a, b) =>
      JSON.stringify(a) > JSON.stringify(b) ? 1 : JSON.stringify(a) < JSON.stringify(b) ? -1 : 0,
    );
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        version: 1,
        trialId: input.trialId,
        sownOn: input.sownOn,
        rows: values,
      }),
    )
    .digest("hex");
  // The full SHA-256 remains in the payload; the UUID is its scoped receipt key.
  const requestId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  return { rows, digest, requestId };
}
