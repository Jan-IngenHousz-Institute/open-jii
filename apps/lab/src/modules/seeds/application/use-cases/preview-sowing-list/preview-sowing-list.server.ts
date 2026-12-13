import type { Database } from "../../../../../db/client.server.ts";
import type { SowingListPreview } from "../../../core/models/sowing-list.ts";
import { parseSowingListInput } from "../../../core/rules/sowing-list-input.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { sowingListContent } from "../../services/sowing-list-content.server.ts";
import {
  findSowingListReceiptRecord,
  resolveSowingList,
} from "../../services/sowing-list.server.ts";

export function previewSowingList(
  db: Database,
  authorize: SeedAuthorization,
  raw: unknown,
): Promise<SowingListPreview> {
  return seedRead(authorize, async (scope) => {
    const input = parseSowingListInput(raw);
    const parsed = sowingListContent(input);
    return db.transaction(
      async (tx) => {
        const previous = await findSowingListReceiptRecord(tx, scope, parsed.requestId);
        // Only known successful imports are presented as completed; a UUID collision fails closed.
        if (previous?.kind === "sowing_list_confirmed")
          return { rows: [], alreadyImported: true, canConfirm: false };
        const rows = (await resolveSowingList(tx, scope, input, parsed.rows)).map((r) => r.row);
        return {
          rows,
          alreadyImported: false,
          canConfirm: rows.every((r) => !r.errors.length),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  });
}
