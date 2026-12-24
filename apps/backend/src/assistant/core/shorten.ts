import { zItem } from "./item-sources";

export interface Shortened {
  value: unknown;
  /** What a reader has to know about the parts that are missing, in a few sentences. */
  leftOut: string[];
}

interface Fitted {
  value: unknown;
  size: number;
}

interface Place {
  path: string;
  /** Only for a list. */
  items?: { kept: number; from: number };
}

const MAX_NAMED_PLACES = 5;
const MAX_PATH_BYTES = 120;

// What tells an item apart, leads to its page, and names its version when it is edited.
const KEPT_FIRST = new Set([...Object.keys(zItem.shape), "revision"]);
// Room for `"source":12345,` in everything that can get one.
const SOURCE_BYTES = 16;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const LEFT_OUT_BYTES = bytes(null);

/**
 * Makes a JSON value fit by cutting its long lists and leaving out its long texts. Every field that
 * stays keeps its name, and no text is cut in the middle. Null when that is not enough. It looks at
 * each part once, because a result can be as large as a request.
 */
export function shorten(value: unknown, maxBytes: number): Shortened | null {
  // As it is sent: dates are texts by then, and fields without a value are gone.
  const sent: unknown = JSON.parse(JSON.stringify(value));
  const sizes = new Map<object, number>();
  const places: Place[] = [];

  function sizeOf(node: unknown): number {
    if (typeof node !== "object" || node === null) return bytes(node);
    const known = sizes.get(node);
    if (known !== undefined) return known;

    let size = 1;
    if (Array.isArray(node)) {
      for (const item of node) size += sizeOf(item) + 1;
    } else {
      for (const [key, child] of Object.entries(node)) size += bytes(key) + sizeOf(child) + 2;
      if ("id" in node) size += SOURCE_BYTES;
    }
    // Two brackets, and a comma after all but the last entry.
    size = Math.max(size, 2);
    sizes.set(node, size);
    return size;
  }

  function fit(node: unknown, path: string, room: number): Fitted | null {
    const size = sizeOf(node);
    if (size <= room) return { value: node, size };
    if (Array.isArray(node)) return fitList(node, path, room);
    return typeof node === "object" && node !== null ? fitObject(node, path, room) : null;
  }

  function fitList(list: unknown[], path: string, room: number): Fitted | null {
    if (room < 2) return null;
    let size = 1;
    let kept = 0;
    while (kept < list.length && size + sizeOf(list[kept]) + 1 <= room) {
      size += sizeOf(list[kept]) + 1;
      kept += 1;
    }
    const items = { kept, from: list.length };
    places.push({ path, items });
    if (kept > 0) return { value: list.slice(0, kept), size };

    const first = fit(list[0], `${path}[0]`, room - 2);
    if (!first) return { value: [], size: 2 };
    items.kept = 1;
    return { value: [first.value], size: first.size + 2 };
  }

  /** Short fields stay whole. The long ones share the room that is left. */
  function fitObject(node: object, path: string, room: number): Fitted | null {
    const fields = Object.entries(node).map(([key, child]: [string, unknown]) => {
      const size = sizeOf(child);
      const least = Math.min(size, LEFT_OUT_BYTES);
      return { key, child, size, least, isFirst: KEPT_FIRST.has(key) };
    });
    const least = fields.reduce((sum, field) => sum - field.size + field.least, sizeOf(node));
    let spare = room - least;
    if (spare < 0) return null;

    const values = new Map<string, unknown>();
    const order = fields.toSorted(
      (a, b) => Number(b.isFirst) - Number(a.isFirst) || a.size - b.size,
    );
    for (const [index, field] of order.entries()) {
      const share = field.isFirst ? spare : Math.floor(spare / (order.length - index));
      const childPath = path ? `${path}.${field.key}` : field.key;
      const fitted = fit(field.child, childPath, field.least + share);
      if (!fitted) places.push({ path: childPath });
      values.set(field.key, fitted?.value ?? null);
      spare -= (fitted?.size ?? LEFT_OUT_BYTES) - field.least;
    }
    return {
      value: Object.fromEntries(fields.map(({ key }) => [key, values.get(key)])),
      size: room - spare,
    };
  }

  const fitted = fit(sent, "", maxBytes);
  return fitted && { value: fitted.value, leftOut: describe(places) };
}

/** Names a few places. There can be thousands, and a name can be as long as a text. */
function describe(places: Place[]): string[] {
  const cut = places.filter(({ items }) => !items || items.kept < items.from);
  const named = cut.filter(({ path }) => bytes(path) <= MAX_PATH_BYTES).slice(0, MAX_NAMED_PLACES);
  const sentences = named.map(({ path, items }) =>
    items
      ? `${path || "result"} holds the first ${items.kept} of ${items.from}.`
      : `${path} is too long and was left out.`,
  );
  const others = cut.length - named.length;
  if (others > 0) sentences.push(`Other places shortened or left out: ${others}.`);
  return sentences;
}
