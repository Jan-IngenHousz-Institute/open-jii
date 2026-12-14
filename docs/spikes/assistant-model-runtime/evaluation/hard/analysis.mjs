import { site } from "./sites.mjs";

function analysis(n, reason, name, count, generate, question, facts, tolerance, extra = {}) {
  return {
    id: "analysis-" + n,
    category: "analysis",
    reason,
    sites: {
      data: site(name, "Complete observations in table field.", {
        field: Array.from({ length: count }, (_, i) => generate(i)),
      }),
    },
    turns: [
      {
        prompt:
          "In " +
          name +
          ", " +
          question +
          " Return only a JSON object with keys " +
          Object.keys(facts).join(", ") +
          '. Use all observations. If coverage is incomplete, return only {"partial":true}.',
        required: [["data", "field"]],
        cover: ["data", "field"],
        facts,
        tolerance,
        relativeTolerance: n === "05" ? 0 : 0.005,
        ...extra,
      },
    ],
  };
}
export const analysisTasks = [
  analysis(
    "01",
    "Keep a separate denominator for each cohort across pages.",
    "Moss slopes",
    237,
    (i) => ({ group: "ABC"[i % 3], value: ((37 * i + 11) % 83) - 19 }),
    "give the mean value for each group A, B and C to two decimals.",
    { A: 21.81012658, B: 22.03797468, C: 22.26582278 },
    0.0051,
  ),
  analysis(
    "02",
    "Use unequal sample sizes and unbiased within-group variances.",
    "Elm split",
    161,
    (i) => ({ arm: i % 3 ? "B" : "A", yield: ((i * 17 + 13) % 29) + (i % 3 ? 0 : 5) }),
    "give the sample sizes of arms A and B and the signed Welch t-statistic for yield, A minus B, to two decimals.",
    { nA: 54, nB: 107, t: 3.4397993 },
    0.0051,
  ),
  analysis(
    "03",
    "Distinguish a fitted intercept from a fit through the origin.",
    "Pine transect",
    153,
    (i) => ({ x: (i % 37) - 18, y: 2 * ((i % 37) - 18) + ((i * 19 + 3) % 23) - 11 }),
    "fit ordinary least squares for y on x with a free intercept. Give the slope and intercept to three decimals.",
    { slope: 1.9949931214, intercept: 0.0758133968 },
    0.00051,
  ),
  analysis(
    "04",
    "Apply interpolated quartiles and both tails of the outlier rule.",
    "Spruce tails",
    124,
    (i) => ({ value: { 7: 114, 45: -18, 108: 121, 119: -20 }[i] ?? 30 + ((i * 19 + 9) % 40) }),
    "compute inclusive quartiles with linear interpolation at zero-based index (n−1)p. Give Q1, Q3 and an ascending list of values strictly outside the 1.5 IQR fences.",
    { Q1: 39, Q3: 59.25, outliers: [-20, -18, 114, 121] },
    0.0051,
  ),
  analysis(
    "05",
    "Combine categorical and half-open numeric filters without double counting.",
    "Alder flags",
    600,
    (i) => ({ plot: i % 5, flag: i % 7, v: (19 * i + 3) % 29 }),
    "count rows where plot is 1 or 3, flag is neither 0 nor 5, and v is at least 8 but less than 20. A filtered total is sufficient if every condition is applied.",
    { count: 73 },
    0,
    { filterCount: true },
  ),
];
