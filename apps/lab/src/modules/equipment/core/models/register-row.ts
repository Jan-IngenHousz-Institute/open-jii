import type * as s from "../../../../db/schema.ts";
import type { Asset } from "./unit.ts";

export type RegisterRow = Asset & {
  typeKey: string;
  kitRole: (typeof s.assetTypes.$inferSelect)["kitRole"];
  typeName: string;
  holder: string;
  project: string;
  location: string;
  currentLocationId: string;
  parentTag: string;
  allocation: typeof s.allocations.$inferSelect | null;
  activity: string;
  attention: string[];
  openErrors: (typeof s.errors.$inferSelect)[];
  upcoming: (typeof s.allocations.$inferSelect)[];
};
