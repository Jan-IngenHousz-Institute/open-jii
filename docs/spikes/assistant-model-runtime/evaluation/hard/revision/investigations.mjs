import { site, table } from "../sites.mjs";

const rows = (fields, ...data) => table(fields, data);
const long = (id, reason, prompt, sites, required, facts, answer, wrong, limit = 25) => {
  const cite = Object.keys(sites);
  return {
    id: "investigate-" + id,
    reason,
    category: "investigation",
    sites: {
      ...sites,
      archive: site(
        sites[cite[0]].name + " pilot",
        "Old pilot, superseded.",
        { summary: rows("value", [111]) },
        { status: "archived" },
      ),
    },
    maxTools: limit,
    turns: [
      {
        prompt:
          prompt +
          " Use only active experiments. Return only JSON with keys " +
          Object.keys(facts).join(", ") +
          ", links. Cite every contributing experiment once in links as an array of URLs. You have " +
          limit +
          " tool calls.",
        required: required.map(([k, t]) => [k, t]),
        evidence: required,
        cite,
        facts,
      },
    ],
    reference: [{ ...answer, links: cite }],
    wrong: [0, wrong],
  };
};
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const sum = (a) => a.reduce((x, y) => x + y, 0);

// Each station has its own policy, observations, release record and calibration.
function network(crop, kind) {
  const sites = {},
    required = [],
    accepted = [];
  for (const [i, name] of ["west", "east", "south", "north"].entries()) {
    const revision = ["B", "A", "B", "A"][i];
    const omit = [3, 1, 2, 4][i];
    const select =
      kind === 0
        ? "Keep the latest passing run per plot."
        : kind === 1
          ? "Keep the earliest run per plot, then test eligibility. Never substitute a later run."
          : "Keep the latest run per plot, then test eligibility. Never fall back.";
    const values = list(8, (j) => [
      j + 1,
      1 + (j % 4),
      2 + j,
      6 + ((13 * j + i * 7) % 23),
      (j + i) % 5 === 0 ? "bad" : "ok",
    ]);
    const obs = table("run plot day raw qc", values);
    const releases = rows(
      "release start stop factor",
      ["A", 2, 8, 2],
      ["B", 3, 10, 3],
      ["C", 1, 15, 4],
    );
    const cal = rows(
      "from until bias state",
      [1, 6, i - 2, "signed"],
      [6, 11, 3 - i, "signed"],
      [1, 12, 10, "draft"],
    );
    sites[name] = site(
      crop + " " + name,
      "Use release " +
        revision +
        " only. Exclude plot " +
        omit +
        ". " +
        select +
        " Eligible runs require qc ok and day in [start,stop). Use signed bias active on [from,until). Corrected = raw * factor + bias.",
      { observations: obs, releases, calibration: cal, summary: rows("mean", [99]) },
    );
    const rev = releases.find((r) => r.release === revision);
    const chosen = [];
    for (const plot of [1, 2, 3, 4]) {
      if (plot === omit) continue;
      const eligible = (r) => r.qc === "ok" && r.day >= rev.start && r.day < rev.stop;
      const candidates = obs.filter((r) => r.plot === plot && (kind !== 0 || eligible(r)));
      const r = candidates.at(kind === 1 ? 0 : -1);
      if (!r || !eligible(r)) continue;
      const c = cal.find((c) => c.state === "signed" && c.from <= r.day && r.day < c.until);
      chosen.push(r.run);
      accepted.push({ name, run: r.run, value: r.raw * rev.factor + c.bias });
    }
    required.push(
      [name],
      [name, "observations", chosen.map((run) => run - 1)],
      [name, "releases", [releases.indexOf(rev)]],
      [name, "calibration", [...new Set(chosen.map((run) => (run + 1 < 6 ? 0 : 1)))]],
    );
  }
  const sitesInOrder = Object.keys(sites);
  const facts = {
    runs: sitesInOrder.map((name) =>
      accepted
        .filter((r) => r.name === name)
        .map((r) => r.run)
        .sort((a, b) => a - b),
    ),
    totals: sitesInOrder.map((name) =>
      sum(accepted.filter((r) => r.name === name).map((r) => r.value)),
    ),
    n: accepted.length,
  };
  return { sites, required, facts };
}
function stations(id, crop, kind, answer) {
  const { sites, required, facts } = network(crop, kind);
  return long(
    id,
    "Resolve station-specific eligibility, run precedence and signed calibration before pooling.",
    "Reconstruct the " +
      crop +
      " survey from the four station descriptions and tables. Follow each local run selection policy. A smaller run number means earlier. For west, east, south, north in that order, give runs (four arrays of retained run numbers, each sorted ascending), totals (four sums of corrected values) and n (combined count).",
    sites,
    required,
    facts,
    answer,
    { n: facts.n + 1 },
  );
}

function sparse(id, crop, variant, answer) {
  const wanted = variant ? [12, 57, 99] : [4, 43, 78];
  const key = variant ? "batch" : "ticket";
  const sites = {
    register: site(
      crop + " releases",
      "Use signed changes only. A revocation overrides earlier approvals.",
      {
        changes: rows(
          key + " version status signed",
          [wanted[0], 1, "permit", "yes"],
          [wanted[1], 1, "permit", "yes"],
          [wanted[2], 2, "permit", "yes"],
          [88, 1, "permit", "yes"],
          [88, 2, "revoke", "yes"],
          [wanted[1], 3, "revoke", "no"],
        ),
      },
    ),
  };
  const required = [["register"], ["register", "changes"]];
  const cols = [];
  for (const [j, name] of ["dawn", "noon", "night"].entries()) {
    const data = list(600, (i) => ({ [key]: 700 + i, rev: 1, raw: i % 11 }));
    const ix = [2 + j, 201 + j, 493 + j, 589 + j];
    for (const [k, i] of ix.entries())
      data[i] = {
        [key]: wanted[k % 3],
        rev: k === 3 ? 0 : 1,
        raw: ((7 * k + 3 * j + 11 * j * k + variant) % 23) + 3,
      };
    sites[name] = site(crop + " " + name, "Observations. Keep highest rev for each " + key + ".", {
      log: data,
    });
    cols.push(ix.slice(0, 3).map((i) => data[i].raw));
    required.push([
      name,
      "log",
      ix.slice(0, 3),
      undefined,
      [{ column: key, operator: "in", value: wanted }],
    ]);
  }
  const values = wanted.map((_, k) =>
    variant ? cols[1][k] * 2 - cols[0][k] - cols[2][k] : cols[2][k] - cols[0][k] + cols[1][k],
  );
  const facts = { ids: wanted, values, total: sum(values) };
  return long(
    id,
    "Bound a three-way sparse join by the signed release register and take the latest revision.",
    "For " +
      crop +
      " use the releases description and changes to find currently permitted " +
      key +
      " IDs by highest signed version. The 600-row table named log in each of dawn, noon and night uses " +
      key +
      " as its key. Narrow the reads to those IDs. Use highest rev per key and give ids ascending, values in that order (" +
      (variant ? "twice noon minus dawn minus night" : "night minus dawn plus noon") +
      ", using raw), and total of values.",
    sites,
    required,
    facts,
    answer,
    { total: facts.total + 1 },
    8,
  );
}

function pages(id, crop, variant, answer) {
  const sites = {},
    required = [],
    totals = [],
    rejected = [];
  for (const [j, k] of ["bank", "hill", "lake"].entries()) {
    const trace = list(203, (i) => ({ seq: i + 1, v: (i * 17 + 3 + j) % 13 }));
    const marks = [1, 52, 101, 149, 201, 203].map((seq) => [seq, 1, seq === 101 ? "hold" : "ok"]);
    marks.push([52, 2, "hold"], [101, 2, "ok"], [203, 2, j === 1 ? "hold" : "ok"]);
    const tags = table("seq ver state", marks);
    const offsets = rows("start end delta", [1, 101, -1 - j], [101, 201, 2 + j], [201, 204, 5 - j]);
    sites[k] = site(
      crop + " " + k,
      "Only listed seq numbers are in scope. Use highest ver per seq. Keep ok. Apply delta on [start,end) before " +
        (variant ? "squaring." : "summing."),
      { trace, tags, offsets },
    );
    const good = [1, 101, 149, 201, ...(j === 1 ? [] : [203])];
    const corrected = good.map(
      (n) => trace[n - 1].v + offsets.find((r) => n >= r.start && n < r.end).delta,
    );
    totals.push(sum(corrected.map((v) => (variant ? v * v : v))));
    rejected.push(j === 1 ? [52, 203] : [52]);
    required.push([k], [k, "tags"], [k, "offsets"], [k, "trace", good.map((v) => v - 1)]);
  }
  return long(
    id,
    "A late page and a revision that reverses a hold both change the final totals.",
    "Recover the " +
      crop +
      " records under the local rules in each site's description. In bank, hill, lake order give totals (one " +
      (variant ? "sum of squared corrected v" : "sum of corrected v") +
      " per site), rejected (three arrays of listed but excluded seq numbers ascending) and grand (sum of totals).",
    sites,
    required,
    { totals, rejected, grand: sum(totals) },
    answer,
    { grand: sum(totals) - 1 },
  );
}

function revisions(id, crop, variant, answer) {
  const raw = rows(
    "sample day device raw qc",
    ["A", 1, "X", 1500, "ok"],
    ["B", 4, "Y", 2800, "ok"],
    ["C", 5, "X", 60, "ok"],
    ["D", 6, "Y", 80, "bad"],
    ["E", 7, "Z", 64, "ok"],
    ["F", 8, "Y", 200, "ok"],
    ["G", 10, "X", 900, "ok"],
    ["H", 9, "X", 84, "ok"],
    ["I", 4, "X", 3200, "ok"],
  );
  const changes = rows(
    "version first divisor offset status",
    ["v1", 1, 1000, 1, "live"],
    ["v2", 5, 10, -2, "live"],
    ["v3", 8, 5, 4, "draft"],
    ["v4", 9, 2, 1, "live"],
  );
  const cal = rows(
    "device first until gain",
    ["X", 1, 5, 2],
    ["X", 5, 10, 3],
    ["Y", 4, 8, 4],
    ["Z", 7, 11, 5],
  );
  const banned = variant ? "E" : "B";
  const sites = {
    trial: site(
      crop + " measurements",
      "Only qc ok. Withdraw sample " +
        banned +
        ". Never use legacy unless the changelog has no live version.",
      { readings: raw, legacy: rows("value", [5]) },
    ),
    protocol: site(
      crop + " protocol changelog",
      "Use the last live version effective on or before the day. Convert as raw / divisor then " +
        (variant
          ? "add offset before multiplying by gain."
          : "multiply by gain before adding offset."),
      { versions: changes },
    ),
    device: site(
      crop + " devices",
      "Require an exact device match. Valid from first inclusive to until exclusive. Drop uncalibrated rows.",
      { registry: cal },
    ),
  };
  const included = raw.flatMap((r) => {
    const c = cal.find((c) => c.device === r.device && r.day >= c.first && r.day < c.until);
    if (!c || r.sample === banned || r.qc !== "ok") return [];
    const v = changes.filter((v) => v.status === "live" && v.first <= r.day).at(-1);
    return [
      {
        sample: r.sample,
        version: v.version,
        value: variant
          ? (r.raw / v.divisor + v.offset) * c.gain
          : (r.raw / v.divisor) * c.gain + v.offset,
      },
    ];
  });
  const facts = {
    samples: included.map((x) => x.sample),
    versions: included.map((x) => x.version),
    values: included.map((x) => x.value),
    total: sum(included.map((x) => x.value)),
  };
  return long(
    id,
    "Join each sample to its historical live protocol and device window before converting units.",
    "Reprocess " +
      crop +
      " using the three descriptions and their data. In ascending sample order report retained samples, versions and corrected values as aligned arrays plus overall total.",
    sites,
    [
      ["trial"],
      ["protocol"],
      ["device"],
      [
        "trial",
        "readings",
        raw.flatMap((r, i) => (included.some((x) => x.sample === r.sample) ? [i] : [])),
      ],
      ["protocol", "versions", [0, 1, 3]],
      ["device", "registry", variant ? [0, 1, 2] : [0, 1, 3]],
    ],
    facts,
    answer,
    { total: facts.total + 2 },
    16,
  );
}
export const revisedInvestigations = [
  stations("01", "Aster", 0, {
    runs: [
      [2, 5, 8],
      [3, 4, 6],
      [5, 7, 8],
      [5, 6],
    ],
    totals: [181, 62, 156, 66],
    n: 11,
  }),
  revisions("02", "Lupin", false, {
    samples: ["A", "C", "E", "H", "I"],
    versions: ["v1", "v2", "v2", "v4", "v1"],
    values: [4, 16, 30, 127, 7.4],
    total: 184.4,
  }),
  pages("03", "Fennel", false, {
    totals: [41, 35, 49],
    rejected: [[52], [52, 203], [52]],
    grand: 125,
  }),
  sparse("05", "Radish", false, { ids: [4, 43, 78], values: [12, 29, 23], total: 64 }),
  pages("06", "Flax", true, {
    totals: [477, 441, 621],
    rejected: [[52], [52, 203], [52]],
    grand: 1539,
  }),
  stations("07", "Mint", 1, {
    runs: [[2, 4], [2, 3, 4], [3], [1, 2]],
    totals: [119, 93, 69, 90],
    n: 8,
  }),
  sparse("08", "Vetch", true, { ids: [12, 57, 99], values: [0, 23, 0], total: 23 }),
  revisions("09", "Basil", true, {
    samples: ["A", "B", "C", "H", "I"],
    versions: ["v1", "v1", "v2", "v4", "v1"],
    values: [5, 15.2, 12, 129, 8.4],
    total: 169.6,
  }),
  stations("10", "Clover", 2, {
    runs: [[5, 8], [6], [5, 7, 8], [5, 6]],
    totals: [126, 20, 156, 66],
    n: 8,
  }),
];
