import { createHash } from "node:crypto";

import { validated } from "../world.mjs";

export const site = (name, description, tables, options = {}) => ({
  name,
  description,
  tables,
  status: "active",
  ...options,
});
export const table = (fields, values) =>
  values.map((row) => Object.fromEntries(fields.split(" ").map((field, i) => [field, row[i]])));
export function identify(task) {
  for (const [key, item] of Object.entries(task.sites)) {
    const hex = createHash("sha256")
      .update("synthetic-" + task.id + "-" + key)
      .digest("hex");
    item.id = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "4" + hex.slice(13, 16),
      "8" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
    item.url = "https://example.org/experiment/" + item.id;
  }
  return task;
}

function columns(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const numeric = rows.some((r) => typeof r[name] === "number");
    return {
      name,
      type_name: numeric ? "DOUBLE" : "STRING",
      type_text: numeric ? "double" : "string",
    };
  });
}
export function matches(row, { column, operator, value }) {
  const x = row[column];
  if (x === null) return operator === "not_in";
  const cast = (v) => (typeof x === "number" ? Number(v) : String(v));
  const v = cast(value);
  switch (operator) {
    case "equals":
      return x === v;
    case "not_equals":
      return x !== v;
    case "contains":
      return String(x).includes(v);
    case "greater_than":
      return x > v;
    case "less_than":
      return x < v;
    case "greater_than_or_equal":
      return x >= v;
    case "less_than_or_equal":
      return x <= v;
    case "between":
      return x >= cast(value[0]) && x <= cast(value[1]);
    case "in":
    case "not_in":
      return value.map(cast).includes(x) === (operator === "in");
    default:
      return false;
  }
}
const words = (s) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((w) => w.length > 1);
function relevant(name, q) {
  if (!q) return true;
  const query = words(q);
  return name.toLowerCase().includes(q.toLowerCase()) || words(name).some((w) => query.includes(w));
}
function paged(items, { page, pageSize }) {
  const totalPages = Math.ceil(items.length / pageSize);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    totalPages,
    totalCount: items.length,
  };
}
export function world(task) {
  const entries = Object.entries(task.sites);
  const attempts = new Set();
  const events = [];
  function answer(name, a, event) {
    if (!a) return { error: "Invalid tool input" };
    const visible = entries.map(([, s]) => s);
    if (name === "search") {
      const include =
        (!a.types || a.types.includes("experiment")) && !a.excludeTypes?.includes("experiment");
      const results = include
        ? visible
            .filter((s) => relevant(s.name, a.query))
            .slice(0, a.limit)
            .map((s) => ({
              id: s.id,
              type: "experiment",
              title: s.name,
              subtitle: s.status,
              meta: null,
              parent: null,
              url: s.url,
            }))
        : [];
      event.found = results.map((r) => r.id);
      return { results };
    }
    if (name === "list_experiments") {
      const items = visible
        .filter((s) => relevant(s.name, a.search) && (a.scope === "all" || s.related))
        .map(({ id, name, status, url }) => ({ id, name, status, url, visibility: "public" }));
      const result = paged(items, a);
      event.found = result.items.map((r) => r.id);
      return result;
    }
    if (name === "find_operation") return { operations: [] };
    if (name === "who_am_i") return { error: "Account data unavailable in this evaluation" };
    const [key, s] = entries.find(([, s]) => s.id === a.id) ?? [];
    if (!s) return { error: "Unknown resource or operation" };
    event.site = key;
    if (name === "fetch") {
      if (
        (a.type && a.type !== "experiment") ||
        a.offset !== 0 ||
        (a.revision && a.revision !== "1")
      )
        return { error: "Unknown type or revision" };
      event.found = [s.id];
      const content = JSON.stringify({
        name: s.name,
        status: s.status,
        description: s.description,
      });
      return {
        id: s.id,
        title: s.name,
        type: "experiment",
        url: s.url,
        uri: "openjii://experiment/" + s.id,
        revision: "1",
        content,
        offset: 0,
        length: content.length,
        nextOffset: null,
      };
    }
    if (s.denied) return { error: "Permission denied for these tables. Do not retry." };
    if (name === "list_experiment_tables") {
      event.counts = Object.fromEntries(
        Object.entries(s.tables).map(([k, rows]) => [k, rows.length]),
      );
      return {
        tables: Object.entries(s.tables).map(([identifier, rows]) => ({
          identifier,
          displayName: identifier,
          columns: columns(rows),
          totalRows: rows.length,
        })),
      };
    }
    if (name !== "read_experiment_rows" || !Object.hasOwn(s.tables, a.tableName))
      return { error: "Unknown table" };
    const tableName = a.tableName;
    event.table = tableName;
    const rows = s.tables[tableName],
      cols = columns(rows);
    const fields = a.columns ?? cols.map((c) => c.name);
    if (
      rows.length &&
      [...fields, ...(a.filters ?? []).map((f) => f.column)].some(
        (k) => !cols.some((c) => k === c.name),
      )
    )
      return { error: "Unknown column" };
    if (s.retry === tableName && !attempts.has(key)) {
      attempts.add(key);
      return { error: "Temporary read failure. Retry this table once." };
    }
    const indices = rows
      .map((_, i) => i)
      .filter((i) => (a.filters ?? []).every((f) => matches(rows[i], f)));
    const page = paged(indices, a);
    event.indices = page.items;
    event.selection = indices;
    event.fields = fields;
    event.total = page.totalCount;
    return {
      columns: cols.filter((c) => fields.includes(c.name)),
      rows: page.items.map((i) =>
        Object.fromEntries(fields.map((k) => [k, rows[i][k] === null ? null : String(rows[i][k])])),
      ),
      page: a.page,
      pageSize: a.pageSize,
      totalPages: page.totalPages,
      totalRows: page.totalCount,
      nextPage: a.page < page.totalPages ? a.page + 1 : null,
    };
  }
  function lookup(name, raw) {
    const args = validated(name, raw);
    const event = { name, args };
    const result = answer(name, args, event);
    event.error = result.error;
    events.push(event);
    return result;
  }
  return { lookup, events };
}
