import { contract } from "@repo/api/contract";

import {
  buildReadCatalogue,
  lookupRead,
} from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import type { EnrolledRead } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { measurementProjection } from "../../experiments/presentation/measurement-operations";

// Schema-only fixtures. Dispatch tests use the application's actual providers.
export const project = measurementProjection({
  query: vi.fn(),
  columns: vi.fn(),
  distinct: vi.fn(),
});
export const candidates = buildReadCatalogue(contract, project);
export const httpReads = candidates.filter((op) => "requestPath" in op);
export function enrolledOperation(name: string, reads: readonly EnrolledRead[] = candidates) {
  return lookupRead(name, new Map(reads.map((op) => [op.name, op])));
}
