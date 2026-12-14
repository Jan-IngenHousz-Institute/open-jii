import type { DraftValidation } from "@repo/api/domains/agent-change/draft.schema";

const MAX_DEPTH = 64;
const MAX_ARRAY_LENGTH = 2_000;
const MAX_VALUES = 32_000;
const MAX_TEXT_BYTES = 1_048_576;
const MAX_DRAFT_REFERENCES = 500;

type Root = "cells" | "code";

function draftTooLarge(root: Root, limit: string): DraftValidation {
  return {
    ok: false,
    diagnostics: [
      {
        level: "error",
        code: "draft-too-large",
        field: root,
        path: [root],
        message: `Draft exceeds the limit of ${limit}. Shorten the draft and validate again.`,
      },
    ],
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function reference(cell: Record<string, unknown>) {
  if (!isObject(cell.payload)) return;
  if (cell.type !== "protocol" && cell.type !== "macro") return;
  const id = cell.type === "protocol" ? cell.payload.protocolId : cell.payload.macroId;
  if (typeof id === "string") return `${cell.type}:${id.toLowerCase()}`;
}

export function checkDraftLimits(root: Root, draft: unknown): DraftValidation | undefined {
  const pending = [{ value: draft, depth: 1 }];
  let remaining = MAX_VALUES - 1;
  let bytes = 0;
  let sets = 0;
  const references = new Set<string>();
  for (let current = pending.pop(); current; current = pending.pop()) {
    const { value, depth } = current;
    if (typeof value === "string") bytes += Buffer.byteLength(value);
    if (isObject(value) || Array.isArray(value)) {
      if (depth > MAX_DEPTH) return draftTooLarge(root, `${MAX_DEPTH} levels of nesting`);
      if (Array.isArray(value)) {
        if (value.length > MAX_ARRAY_LENGTH) {
          const unit = root === "cells" && depth === 1 ? "cells" : "items per array";
          return draftTooLarge(root, `${MAX_ARRAY_LENGTH} ${unit}`);
        }
        if (root === "code" && depth === 1) sets = value.length;
        remaining -= value.length;
        if (remaining < 0) return draftTooLarge(root, `${MAX_VALUES} JSON values`);
        for (const item of value as unknown[]) pending.push({ value: item, depth: depth + 1 });
      } else {
        if (root === "cells" && depth === 2) {
          const id = reference(value);
          if (id) references.add(id);
          if (references.size > MAX_DRAFT_REFERENCES) {
            return draftTooLarge(
              root,
              `${MAX_DRAFT_REFERENCES} distinct protocol and macro references`,
            );
          }
        }
        for (const key in value) {
          if (!Object.hasOwn(value, key)) continue;
          if (--remaining < 0) return draftTooLarge(root, `${MAX_VALUES} JSON values`);
          bytes += Buffer.byteLength(key);
          const item = value[key];
          if (root === "code" && key === "_protocol_set_" && Array.isArray(item)) {
            sets += item.length;
            if (sets > MAX_ARRAY_LENGTH)
              return draftTooLarge(root, `${MAX_ARRAY_LENGTH} protocol sets`);
          }
          pending.push({ value: item, depth: depth + 1 });
        }
      }
    }
    if (bytes > MAX_TEXT_BYTES) return draftTooLarge(root, "1 MiB of text in keys and values");
  }
}
