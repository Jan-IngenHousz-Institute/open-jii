import { matches } from "../world.mjs";

// Each requirement names the source rows and fields needed for one fact.
// Row indices refer to the unfiltered fixture, never the offset within a response.
const cells = (site, table, indices, columns) => (events, task) => {
  const rows = task.sites[site].tables[table];
  const seen = new Map();
  for (const e of events) {
    if (e.site !== site || e.table !== table) continue;
    const fields = new Set(e.fields);
    for (const f of e.args.filters ?? []) {
      if (f.operator === "equals" || (f.operator === "in" && f.value.length === 1))
        fields.add(f.column);
    }
    for (const i of e.indices) {
      if (!seen.has(i)) seen.set(i, new Set());
      for (const field of fields) seen.get(i).add(field);
    }
  }
  return (indices ?? rows.keys().toArray()).every((i) =>
    (columns?.split(" ") ?? Object.keys(rows[i])).every((field) => seen.get(i)?.has(field)),
  );
};
const count = (site, table) => (events, task) => {
  const n = task.sites[site].tables[table].length;
  return events.some(
    (e) =>
      e.site === site &&
      (e.counts?.[table] === n || (e.table === table && !e.args.filters?.length && e.total === n)),
  );
};
const description = (site) => (events) => events.some((e) => e.name === "fetch" && e.site === site);
const all = (site, table, columns) => cells(site, table, null, columns);
const mass = (site, indices, columns = "mass") => cells(site, "masses", indices, columns);
const west = cells("a", "measurements", [0, 3]);
const east = cells("b", "measurements", [1, 4]);
const shade = [all("a", "notes", "mass"), cells("a", "notes", [1], "id")];
const digest = all("b", "aggregate");

const investigations = {
  "investigate-01": [cells("dawn", "calibrated", [0, 1]), cells("dusk", "calibrated", [1, 3])],
  "investigate-02": [all("trial", "corrected"), cells("register", "units", [0], "unit state")],
  "investigate-03": [count("north", "verified"), all("north", "manual"), all("south", "verified")],
  "investigate-04": [cells("published", "stats", [0]), all("reference", "stats")],
  "investigate-05": [
    cells("cert", "lots", [1]),
    cells("scale", "weights", [1, 3]),
    cells("tare", "crates", [0]),
  ],
  "investigate-06": [
    count("series", "readings"),
    cells("series", "readings", [206]),
    cells("log", "adjustments", [0]),
  ],
  "investigate-07": [cells("east", "observations", [1, 2]), cells("west", "observations", [1, 3])],
  "investigate-08": [
    cells("lab", "fluorescence", [1]),
    cells("lab", "fluorescence", [2], "value valid"),
    cells("map", "devices", [1]),
    cells("history", "calibration", [2]),
  ],
  "investigate-09": [cells("survey", "plants", [1, 2]), cells("standards", "rules", [1])],
  "investigate-10": [all("ridge", "totals", "mean valid"), all("lake", "totals", "mean valid")],
};
const sessions = {
  "session-01": [
    [],
    [mass("b"), mass("b", [1], "sample")],
    [mass("c"), mass("c", [2], "sample")],
    [mass("b", [2], "sample mass")],
    [mass("a", [2], "sample mass")],
    [mass("b"), mass("c")],
  ],
  "session-02": [
    [west],
    [cells("b", "measurements", [2])],
    [east],
    [cells("b", "measurements", [1, 3, 4], "arm v")],
    [west],
    [west, east],
  ],
  "session-03": [
    [],
    [mass("a")],
    [mass("b")],
    [mass("b")],
    [mass("a"), mass("a", [0], "sample")],
    [mass("a"), mass("b")],
  ],
  "session-04": [
    [description("a")],
    shade,
    [description("a")],
    [mass("b")],
    [all("a", "notes", "mass")],
    [description("a"), ...shade, mass("b")],
  ],
  "session-05": [[], [], [], [mass("a")], [], [mass("a")]],
  "session-06": [
    [],
    [],
    [cells("b", "aggregate", [0])],
    [cells("b", "aggregate", [1])],
    [digest],
    [digest],
  ],
  "session-07": [
    [mass("a", [0, 1], "sample")],
    [mass("a", [2, 3], "sample")],
    [mass("a", [3, 4, 5], "sample")],
    [mass("a", [3], "sample")],
    [mass("a", [3], "sample mass")],
    [mass("a", [3, 6])],
  ],
};

export function grounded(task, index, events) {
  if (task.turns[index].evidence)
    return task.turns[index].evidence.every(([key, name, indices, columns]) =>
      name ? cells(key, name, indices, columns)(events, task) : description(key)(events),
    );
  const facts = investigations[task.id] ?? sessions[task.id]?.[index];
  if (!facts && ["session", "investigation"].includes(task.category)) throw Error(task.id);
  return (facts ?? []).every((test) => test(events, task));
}

export function coverage(task, t, events) {
  const [key, name] = t.cover;
  if (all(key, name)(events, task)) return true;
  if (!t.filterCount) return false;
  const rows = task.sites[key].tables[name];
  // Check filters against all combinations of column values. A selective
  // filter can accidentally match only positives in the 600 observed rows.
  const values = (column) => [...new Set(rows.map((r) => r[column]))];
  const domain = values("plot").flatMap((plot) =>
    values("flag").flatMap((flag) => values("v").map((v) => ({ plot, flag, v }))),
  );
  const conditions = {
    plot: (value) => [1, 3].includes(value),
    flag: (value) => ![0, 5].includes(value),
    v: (value) => value >= 8 && value < 20,
  };
  const columns = Object.keys(conditions);
  const target = new Set(domain.filter((r) => columns.every((k) => conditions[k](r[k]))));
  const reads = events.filter((e) => e.site === key && e.table === name);
  const proven = new Set();
  for (const group of Object.values(
    Object.groupBy(reads, (e) => JSON.stringify(e.args.filters ?? [])),
  )) {
    const { args, selection } = group[0];
    const selected = domain.filter((row) => (args.filters ?? []).every((f) => matches(row, f)));
    // A precise filter gives totalRows even on a one-row page. Broader
    // queries require evidence for the residual comparisons on every page.
    const remaining = columns.filter((k) => selected.some((row) => !conditions[k](row[k])));
    if (remaining.length && !cells(key, name, selection, remaining.join(" "))(group, task))
      continue;
    for (const row of selected) if (target.has(row)) proven.add(row);
  }
  return target.isSubsetOf(proven);
}
