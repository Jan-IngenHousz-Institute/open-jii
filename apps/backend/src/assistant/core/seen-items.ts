import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import { zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { zRowRevision } from "@repo/api/shared/revision";

import type { AssistantToolName } from "../../common/modules/mcp/services/dispatch/assistant-operations";
import { resultEntries } from "./result-entries";

type Values = Record<string, unknown>;

interface SeenItem {
  revision: string;
  values: Values;
}

const zFields = z.record(z.string(), z.unknown());
const zVersion = z.object({ id: z.string(), revision: zRowRevision });
const zCall = z.object({ name: z.string(), input: zFields.default({}) });

/** What the model was given in this answer, so it can edit only what it has in front of it. */
export class SeenItems {
  private readonly items = new Map<string, SeenItem>();
  /** The start of each item's content, as far as its parts follow each other. */
  private readonly documents = new Map<string, string>();
  private readonly reads = new Map<string, unknown>();

  /** Takes the result as the model gets it, after anything too long was left out. */
  add(tool: AssistantToolName, input: unknown, result: unknown): void {
    if (tool === "fetch") this.addDocument(result);
    if (tool !== "call_operation") return;
    const call = zCall.safeParse(input).data;
    if (call) this.reads.set(readKey(call.name, call.input), result);
    for (const entry of resultEntries(result) ?? []) {
      const { id, revision } = zVersion.safeParse(entry).data ?? {};
      if (id && revision) this.set(id, revision, entry);
    }
  }

  /** The item at that revision, or null when this answer did not give it to the model. */
  at(id: string, revision: unknown): Values | null {
    const item = this.items.get(id);
    return item && item.revision === revision ? item.values : null;
  }

  /** What a read gave the model, or undefined when it was not made. */
  read(operation: string, input: Values): unknown {
    return this.reads.get(readKey(operation, input));
  }

  /** The model knows what it wrote itself. An edit leaves the other fields as they were. */
  save(id: string, revision: string, values: Values, edited?: string): void {
    this.set(id, revision, { ...(edited && this.at(id, edited)), ...values });
  }

  private set(id: string, revision: string, values: Values): void {
    const known = this.at(id, revision) ?? {};
    // At one revision a value only differs because a part was left out, so the longer one is whole.
    const longer = Object.entries(values).filter(
      ([name, value]) => !(name in known) || lengthOf(value) >= lengthOf(known[name]),
    );
    this.items.set(id, { revision, values: { ...known, ...Object.fromEntries(longer) } });
  }

  private addDocument(result: unknown): void {
    const part = zFetchToolOutput.safeParse(result).data;
    if (!part) return;
    const { id, revision: version, offset, content } = part;
    const key = `${id}/${version}`;
    const start = this.documents.get(key) ?? "";
    if (offset > start.length) return;
    const text = start.slice(0, offset) + content;
    if (text.length <= start.length) return;
    this.documents.set(key, text);
    const values = wholeFields(text);
    const { revision } = z.object({ revision: zRowRevision }).safeParse(values).data ?? {};
    if (revision) this.set(id, revision, values);
  }
}

const lengthOf = (value: unknown) => JSON.stringify(value).length;

const readKey = (operation: string, input: Values) =>
  JSON.stringify([operation, Object.entries(input).sort()]);

/**
 * The fields of a JSON object that its first part holds to their end. `fetch` gives a long item in
 * parts, and `JSON.parse` takes no part of a document.
 */
function wholeFields(document: string): Values {
  let depth = 0;
  let end = 0;
  // A text counts as one, also the last one that is cut off.
  for (const { 0: token, index } of document.matchAll(/"(?:[^"\\]|\\.?)*"?|[[\]{},]/g)) {
    if (token === "{" || token === "[") depth += 1;
    if (token === "}" || token === "]") depth -= 1;
    if ((token === "," && depth === 1) || depth === 0) end = index;
  }
  return end > 0 ? zFields.parse(JSON.parse(`${document.slice(0, end)}}`)) : {};
}

/** The fields whose value is not the one the model was given. All of them if it was given nothing. */
export function unseenFields(names: string[], given: Values | null, current: Values): string[] {
  // As the model got it: a date is a text by then, and a field without a value is gone.
  const sent = zFields.parse(JSON.parse(JSON.stringify(current)));
  return names.filter((name) => !given || !isDeepStrictEqual(given[name], sent[name]));
}
