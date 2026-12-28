import { z } from "zod";

const zFields = z.record(z.string(), z.unknown());
type Fields = z.output<typeof zFields>;

/**
 * The things a result lists, or the one it is. Never anything from inside them. Null when the
 * result has no such shape.
 */
export function resultEntries(result: unknown): Fields[] | null {
  if (Array.isArray(result)) {
    return result.flatMap((entry) => {
      const fields = zFields.safeParse(entry).data;
      return fields ? [fields] : [];
    });
  }
  const fields = zFields.safeParse(result).data;
  if (!fields) return null;
  if (typeof fields.id === "string") return [fields];
  // A search in one collection holds the list or a page of it.
  if ("view" in fields) return resultEntries(fields.data);
  const lists = Object.values(fields).filter((value) => Array.isArray(value));
  return lists.length > 0 ? lists.flatMap((list) => resultEntries(list) ?? []) : null;
}
