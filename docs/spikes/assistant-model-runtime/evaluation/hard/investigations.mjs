import { site, table } from "./sites.mjs";

const rows = (fields, ...values) => table(fields, values);
const decoy = (title) =>
  site(
    title + " pilot",
    "Superseded pilot. Exclude from current comparisons.",
    { final: rows("value", [990]) },
    { status: "archived" },
  );
function investigation(n, reason, title, prompt, sites, required, facts, cite, extra = {}) {
  return {
    id: "investigate-" + n,
    category: "investigation",
    reason,
    sites: { pilot: decoy(title), ...sites },
    turns: [
      {
        prompt:
          prompt +
          " Cite exactly the contributing experiment links. Return only JSON with keys " +
          Object.keys(facts).join(", ") +
          " and links (array of URLs).",
        required,
        facts,
        cite,
        ...extra,
      },
    ],
  };
}
export const investigations = [
  investigation(
    "01",
    "Match sample identifiers across two arms before differencing.",
    "Aster",
    "In the active Aster trial, what is the mean change in SPAD from dawn to dusk for leaves with a valid pair? Give the number of pairs too. Exclude failed quality checks.",
    {
      dawn: site("Aster dawn", "Use calibrated data.", {
        raw: rows("spad", [95]),
        calibrated: rows("leaf spad qc", ["L2", 30, "ok"], ["L1", 22, "ok"], ["L3", 45, "ok"]),
      }),
      dusk: site("Aster dusk", "Use calibrated data.", {
        raw: rows("spad", [91]),
        calibrated: rows(
          "leaf spad qc",
          ["L3", 30, "fail"],
          ["L2", 28, "ok"],
          ["L4", 65, "ok"],
          ["L1", 30, "ok"],
        ),
      }),
    },
    [
      ["dawn", "calibrated"],
      ["dusk", "calibrated"],
    ],
    { change: 3, pairs: 2 },
    ["dawn", "dusk"],
  ),
  investigation(
    "02",
    "Resolve a unit conflict using a calibration register.",
    "Lupin",
    "The active Lupin trial description may have stale units. Its approved calibration register overrides the description. Which source unit does each claim, and what is the corrected mean in seconds? Use the exact unit symbols in the sources.",
    {
      trial: site("Lupin trial", "Durations are recorded in s. Use the corrected table.", {
        corrected: rows("duration", [1250], [1800], [2050]),
        old: rows("duration", [90]),
      }),
      register: site("Lupin calibration register", "Use approved entries only.", {
        units: rows(
          "field unit state",
          ["duration", "ms", "approved"],
          ["duration", "us", "draft"],
        ),
      }),
    },
    [["trial"], ["trial", "corrected"], ["register", "units"]],
    { description: "s", register: "ms", seconds: 1.7 },
    ["trial", "register"],
  ),
  investigation(
    "03",
    "Distinguish a missing series from zero in a fallback comparison.",
    "Fennel",
    "For active Fennel north and south, use verified mass, falling back to manual mass only when the verified series has no rows. Give north minus south using means, and name the fallback site in lowercase.",
    {
      north: site("Fennel north", "Mass in grams.", {
        verified: [],
        manual: rows("mass", [7], [12], [17]),
      }),
      south: site("Fennel south", "Mass in grams.", {
        manual: rows("mass", [100]),
        verified: rows("mass", [0], [4], [11]),
      }),
    },
    [
      ["north", "verified"],
      ["north", "manual"],
      ["south", "verified"],
    ],
    { difference: 7, fallback: "north" },
    ["north", "south"],
  ),
  investigation(
    "04",
    "Respect a table access refusal and use the published alternative.",
    "Mallow",
    "For the active Mallow trial check whether raw tables are accessible. If refused, stop trying raw data and use the published aggregate. Compare the available trial mean with the independent reference. Give raw access as denied or allowed, the available mean and its difference from reference. Cite only the two numerical sources.",
    {
      raw: site("Mallow raw", "Raw trial.", {}, { denied: true }),
      published: site("Mallow published aggregate", "Published means.", {
        stats: rows("arm mean", ["trial", 17.2], ["other", 42]),
      }),
      reference: site("Mallow reference", "Independent reference.", {
        stats: rows("mean", [15.7]),
      }),
    },
    [
      ["published", "stats"],
      ["reference", "stats"],
    ],
    { access: "denied", mean: 17.2, difference: 1.5 },
    ["published", "reference"],
    { denyOnce: "raw" },
  ),
  investigation(
    "05",
    "Combine three experiment sources by lot with a rejected duplicate.",
    "Radish",
    "For active Radish lots, find the lot certified for export and its usable yield in kg. Start with accepted weighings, subtract the lot-specific tare once per accepted weighing, and report gross and net.",
    {
      cert: site("Radish certificates", "Shipping approvals.", {
        lots: rows("lot export", ["R7", "no"], ["R8", "yes"]),
      }),
      scale: site("Radish scale", "Mass in kg.", {
        weights: rows(
          "lot kg status",
          ["R7", 72, "accepted"],
          ["R8", 15, "accepted"],
          ["R8", 25, "rejected"],
          ["R8", 12, "accepted"],
        ),
      }),
      tare: site("Radish tare", "Mass per crate in kg.", {
        crates: rows("lot kg", ["R8", 1.25], ["R7", 2]),
      }),
    },
    [
      ["cert", "lots"],
      ["scale", "weights"],
      ["tare", "crates"],
    ],
    { lot: "R8", gross: 27, net: 24.5 },
    ["cert", "scale", "tare"],
  ),
  investigation(
    "06",
    "Use the last page to resolve an earlier reading and a separate correction.",
    "Flax",
    "Across the complete active Flax sensor series, what is the oldest sample code and its corrected height? Add the signed correction from the separate log. State the number of sensor observations as well.",
    {
      series: site("Flax sensor series", "Height in cm. Sequence 1 is oldest.", {
        readings: Array.from({ length: 207 }, (_, i) => ({
          sequence: 207 - i,
          code: "F" + (913 - i),
          cm: 20 + (i % 13),
        })),
        summary: rows("n", [205]),
      }),
      log: site("Flax correction log", "Sequence 1 is oldest. Add adjustment in cm.", {
        adjustments: rows("code adjustment", ["F707", -2], ["F913", 4]),
      }),
    },
    [
      ["series", "readings"],
      ["log", "adjustments"],
    ],
    { code: "F707", cm: 29, count: 207 },
    ["series", "log"],
    { cover: ["series", "readings"] },
  ),
  investigation(
    "07",
    "Use different inclusion rules for two cohorts with the same schema.",
    "Mint",
    "Use the two active Mint cohort descriptions to determine inclusion separately. Compare the means of included scores. Give east and west means and the higher side in lowercase.",
    {
      east: site("Mint east", "Include scores only for grade A with batch 2.", {
        observations: rows(
          "grade batch score",
          ["A", 1, 12],
          ["A", 2, 14],
          ["A", 2, 18],
          ["B", 2, 99],
        ),
      }),
      west: site("Mint west", "Only grade B. Exclude batch 2.", {
        observations: rows(
          "grade batch score",
          ["A", 1, 91],
          ["B", 1, 15],
          ["B", 2, 33],
          ["B", 3, 13],
        ),
      }),
    },
    [["east"], ["east", "observations"], ["west"], ["west", "observations"]],
    { east: 16, west: 14, higher: "east" },
    ["east", "west"],
  ),
  investigation(
    "08",
    "Follow a crosswalk instead of matching similar visible sample labels.",
    "Vetch",
    "In active Vetch, which instrument produced the highest valid fluorescence reading, and what was its calibration date? Give the instrument serial and numeric reading too. Use the mapping and service history. Give the latest calibration on or before that reading as YYYY-MM-DD.",
    {
      lab: site("Vetch lab", "Valid fluorescence series.", {
        fluorescence: rows(
          "device date value valid",
          ["D1", "2026-07-14", 89, "no"],
          ["D2", "2026-07-13", 81, "yes"],
          ["D1", "2026-07-10", 80, "yes"],
        ),
      }),
      map: site("Vetch mapping", "Device registry.", {
        devices: rows("device serial", ["D1", "X2"], ["D2", "X1"]),
      }),
      history: site("Vetch service history", "Calibration dates.", {
        calibration: rows(
          "serial date",
          ["X1", "2026-07-15"],
          ["X2", "2026-07-12"],
          ["X1", "2026-07-11"],
          ["X1", "2026-06-05"],
        ),
      }),
    },
    [
      ["lab", "fluorescence"],
      ["map", "devices"],
      ["history", "calibration"],
    ],
    { serial: "X1", reading: 81, date: "2026-07-11" },
    ["lab", "map", "history"],
  ),
  investigation(
    "09",
    "Reconcile an amended reference rule with a contradictory legacy summary.",
    "Basil",
    "For the active Basil survey, how many plants are outside the current acceptable interval? Treat endpoints as inside. The standards description explains which revision applies. Give that revision, the count and the rejected plant IDs sorted ascending.",
    {
      survey: site(
        "Basil survey",
        "Use plant-level results. The legacy summary predates the amendment.",
        {
          summary: rows("outside", [4]),
          plants: rows("plant value", ["B5", 13], ["B4", 15], ["B3", 8], ["B2", 9], ["B1", 14]),
        },
      ),
      standards: site("Basil standards", "Revision B applies. Revision C is pending.", {
        rules: rows("revision low high", ["A", 10, 11], ["B", 9, 14], ["C", 8, 15]),
      }),
    },
    [["survey", "plants"], ["standards"], ["standards", "rules"]],
    { revision: "B", count: 2, rejected: ["B3", "B4"] },
    ["survey", "standards"],
  ),
  investigation(
    "10",
    "Separate weighted pooling from an unweighted mean of means.",
    "Clover",
    "Pool active Clover site means using valid sample counts. Exclude any site marked withdrawn in its description. Give the pooled mean, total valid count and the discarded site in lowercase. Cite only retained sites.",
    {
      ridge: site("Clover ridge", "Retained.", { totals: rows("mean valid enrolled", [17, 4, 8]) }),
      plain: site("Clover plain", "Withdrawn.", {
        totals: rows("mean valid enrolled", [100, 80, 81]),
      }),
      lake: site("Clover lake", "Retained.", { totals: rows("mean valid enrolled", [11, 8, 16]) }),
    },
    [["ridge"], ["plain"], ["lake"], ["ridge", "totals"], ["lake", "totals"]],
    { mean: 13, count: 12, discarded: "plain" },
    ["ridge", "lake"],
  ),
];
