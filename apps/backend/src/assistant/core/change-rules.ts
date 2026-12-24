import { z } from "zod";

import type { ResourceType } from "@repo/database";

/** Items with a revision that goes up with every edit, whose edits can be undone exactly. */
export type EditedType = "protocol" | "macro" | "workbook";

export interface ChangedItem {
  type: ResourceType;
  id: string;
}

export type UndoWay =
  /** Writes the old values of the fields back. */
  | { kind: "fields"; type: EditedType }
  /** Removes the links it added, or adds the one it removed. `others` is the input field. */
  | { kind: "add_links" | "remove_link"; type: "protocol" | "macro"; others: string };

export type LinkWay = Exclude<UndoWay, { kind: "fields" }>;

/** Everything that can be undone. */
export const UNDO: Readonly<Partial<Record<string, UndoWay>>> = {
  "protocols.updateProtocol": { kind: "fields", type: "protocol" },
  "macros.updateMacro": { kind: "fields", type: "macro" },
  "workbooks.updateWorkbook": { kind: "fields", type: "workbook" },
  "protocols.addCompatibleMacros": { kind: "add_links", type: "protocol", others: "macroIds" },
  "macros.addCompatibleProtocols": { kind: "add_links", type: "macro", others: "protocolIds" },
  "protocols.removeCompatibleMacro": { kind: "remove_link", type: "protocol", others: "macroId" },
  "macros.removeCompatibleProtocol": { kind: "remove_link", type: "macro", others: "protocolId" },
};

/** The edits that raise the revision of their item by one. */
export const FIELD_EDITS = Object.keys(UNDO).filter((name) => UNDO[name]?.kind === "fields");

/** How to read what an edit replaces. */
export interface CurrentRead {
  operation: string;
  /** The fields of the edit's input that this read takes too. */
  ids: readonly string[];
  /** The fields it gives. Left out when `values` can give all of them. */
  fields?: readonly string[];
  /** The replaced values, by the name of the field that replaces them. */
  values: (result: unknown, input: Record<string, unknown>) => unknown;
}

const zFlow = z.object({ graph: z.unknown() });
const zSheets = z.array(z.object({ metadataId: z.string(), metadata: z.unknown() }));

/**
 * Edits whose old values have another shape in the read than in the edit, which the contract does
 * not say. Every other edit is compared with the read on its own path.
 */
export const OTHER_READS: Readonly<Partial<Record<string, CurrentRead>>> = {
  "experiments.updateExperimentLocations": {
    ...{ operation: "experiments.getExperimentLocations", ids: ["id"] },
    values: (locations) => ({ locations }),
  },
  "experiments.updateFlow": {
    ...{ operation: "experiments.getFlow", ids: ["id"] },
    values: (flow) => zFlow.safeParse(flow).data?.graph,
  },
  "experiments.updateExperimentMetadata": {
    ...{ operation: "experiments.listExperimentMetadata", ids: ["id"] },
    values: (sheets, { metadataId }) =>
      zSheets.safeParse(sheets).data?.find((sheet) => sheet.metadataId === metadataId),
  },
};

/** A change that takes longer has lost its process. */
export const CHANGE_SECONDS = 30;

/** The links a change of this item adds or removes. */
export const linksOf = ({ type, others }: LinkWay, id: string, input: Record<string, unknown>) => ({
  type,
  id,
  others: [input[others]].flat().map(String),
});

/**
 * When a change added its links, so that an undo takes no others. Null when its end was only settled
 * later, because somebody else can have removed them and made them again by then.
 */
export function addedDuring(change: { startedAt: Date | null; finishedAt: Date | null }) {
  const { startedAt: from, finishedAt: to } = change;
  if (!from || !to || to.getTime() - from.getTime() > CHANGE_SECONDS * 1000) return null;
  return { from, to };
}
