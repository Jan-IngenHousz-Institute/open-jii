import { names } from "../runtime.mjs";

export const common =
  " Return only a Python function analyze(data) with a dictionary result. Inputs may omit keys. Standard Python syntax is available, including methods, loops, comprehensions, lambdas and try/except. Use only these built-ins (no imports or I/O): " +
  names.join(", ") +
  ". Neither bool nor type is available.";
const macroSource = "apps/macro-sandbox/lib/wrappers/wrapper.py#L400-L415";
const protocolSource = "apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L63-L73";
function work(n, reason, prompt, rules, source = macroSource) {
  return {
    id: "work-" + n,
    category: "work",
    reason,
    source,
    sites: {},
    turns: [{ prompt: prompt + (rules.vectors ? common : ""), ...rules }],
  };
}
const sets = [
  { label: "blank", value: 900 },
  { label: "ambient", value: 12 },
  { label: "high", value: 19 },
  { label: "ambient", value: 7 },
  { label: "high", value: 10 },
];
export const workTasks = [
  work(
    "01",
    "Repair a repeated-set index error in a synthetic PIRK-style comparison.",
    'Repair this macro: def analyze(data): return {"reserve": data["sets"][2]["value"]-data["sets"][1]["value"]}. Each entry in sets is a dict. Ignore entries with no label. Ignore labels other than ambient and high. A new ambient supersedes an unmatched one. A high consumes the pending ambient even if either value is missing or null. Report high minus ambient for the last complete valid pair, or None under reserve if no valid pair. A null or absent sets list is empty.',
    {
      vectors: [
        [{ sets }, { reserve: 3 }],
        [
          {
            sets: [
              { label: "ambient", value: 2 },
              { label: "ambient", value: null },
              { label: "high", value: 5 },
            ],
          },
          { reserve: null },
        ],
        [
          { sets: [{ value: 100 }, { label: "ambient", value: 2 }, { label: "high", value: 5 }] },
          { reserve: 3 },
        ],
        [{ sets: [sets[1], sets[0], {}, sets[2], sets[3]] }, { reserve: 7 }],
        [{ sets: [sets[2], sets[1], { label: "high", value: null }, sets[2]] }, { reserve: null }],
        [{ sets: [sets[1], { label: "ambient" }, sets[2]] }, { reserve: null }],
        [{ sets: [] }, { reserve: null }],
        [{ sets: sets.slice(0, 3) }, { reserve: 7 }],
        [{ sets: [sets[1], sets[3], sets[2], sets[4]] }, { reserve: 12 }],
        [
          { sets: [...sets, { label: "ambient", value: 2 }, { label: "high" }, sets[2]] },
          { reserve: 3 },
        ],
        [
          {
            sets: [
              { label: "ambient", value: 0 },
              { label: "high", value: -1 },
            ],
          },
          { reserve: -1 },
        ],
        [{}, { reserve: null }],
        [{ sets: null }, { reserve: null }],
        [{ sets: [{ label: "ambient", value: null }, sets[2]] }, { reserve: null }],
      ],
    },
    protocolSource,
  ),
  work(
    "02",
    "Distinguish nulls and booleans from valid zeroes using the wrapper built-ins.",
    'Fix def analyze(data): return {"mean": sum(data["values"])/len(data["values"])}. For a missing, null or empty list return mean None and n 0. Otherwise use only numbers, excluding booleans, strings and nulls. Return exactly mean and n.',
    {
      vectors: [
        ...[{}, { values: null }, { values: [] }, { values: [false, "8", null, true] }].map((x) => [
          x,
          { mean: null, n: 0 },
        ]),
        [{ values: [-2, 0, 1.5, true, "3"] }, { mean: -1 / 6, n: 3 }],
        [{ values: [0, 0] }, { mean: 0, n: 2 }],
        [{ values: [5, null, 7, false, null] }, { mean: 6, n: 2 }],
      ],
    },
  ),
  work(
    "03",
    "Correct unit and interval-count errors on an irregular pulse trace.",
    'Fix def analyze(data): return {"ms": len(data["us"])*1000}. The us list contains timestamps in microseconds, in acquisition order. Add positive consecutive differences only. A null breaks adjacency. Report elapsed milliseconds under ms and the number of positive intervals under n. A missing or null list has no intervals.',
    {
      vectors: [
        [{ us: [100, 100, 250, 10, 1010, null, 4000, 4500] }, { ms: 1.65, n: 3 }],
        [{ us: [0, 1, null, 100] }, { ms: 0.001, n: 1 }],
        [{ us: [1, 3, null, 100, 103, null] }, { ms: 0.005, n: 2 }],
        [{ us: [] }, { ms: 0, n: 0 }],
        [{ us: [null, 3, null, null, 5, 4, 4, 6, null] }, { ms: 0.002, n: 1 }],
        [{ us: [8000] }, { ms: 0, n: 0 }],
        [{ us: null }, { ms: 0, n: 0 }],
        [{}, { ms: 0, n: 0 }],
      ],
    },
  ),
  work(
    "04",
    "Fix an off-by-one trace window and reject clipped or empty windows.",
    'Repair def analyze(data): return {"peak": max(data["trace"][data["lo"]:data["hi"]])}. lo and hi are one-based inclusive sample numbers. Return peak and its first one-based index as at, ignoring null readings. For absent or null inputs, out-of-bounds endpoints, reversed windows or no valid readings, both fields must be None. Endpoints are integers when present.',
    {
      vectors: [
        [
          { trace: [6, null, 6, null], lo: 1, hi: 4 },
          { peak: 6, at: 1 },
        ],
        [
          { trace: [90, null, 0, -1, 88], lo: 2, hi: 4 },
          { peak: 0, at: 3 },
        ],
        [
          { trace: [9, 4, 8, 11], lo: 2, hi: 4 },
          { peak: 11, at: 4 },
        ],
        [
          { trace: [1, 6, 6, 3], lo: 2, hi: 3 },
          { peak: 6, at: 2 },
        ],
        [
          { trace: [null, -7], lo: 2, hi: 2 },
          { peak: -7, at: 2 },
        ],
        ...[
          { trace: [1, 2], lo: 2, hi: 1 },
          { trace: [null], lo: 1, hi: 1 },
          { trace: [2], lo: 1, hi: 2 },
          { trace: [2], lo: 0, hi: 1 },
          { trace: null, lo: 1, hi: 1 },
          { trace: [1], lo: null, hi: 1 },
          { trace: [1], lo: 1, hi: null },
          { trace: [1], lo: 1 },
          { trace: [1], hi: 1 },
          { lo: 1, hi: 1 },
          { trace: [], lo: 1, hi: 1 },
          {},
        ].map((x) => [x, { peak: null, at: null }]),
      ],
    },
  ),
  work(
    "05",
    "Write a weighted median with explicit ties and row validity.",
    "Write a macro for a list rows of [value, weight] pairs. Ignore pairs with a null component or nonpositive weight. Return the smallest observed value whose cumulative weight after ascending sort reaches at least half the total, under median. Return the total valid weight under weight. A null or missing list is empty. For no valid pairs return None and 0.",
    {
      vectors: [
        [
          {
            rows: [
              [5, 1],
              [1, 1],
            ],
          },
          { median: 1, weight: 2 },
        ],
        [
          {
            rows: [
              [7, 2],
              [-1, 3],
              [7, 2],
              [8, 0],
              [null, 8],
            ],
          },
          { median: 7, weight: 7 },
        ],
        [
          {
            rows: [
              [1, 0.2],
              [0, 0.3],
              [6, null],
            ],
          },
          { median: 0, weight: 0.5 },
        ],
        [
          {
            rows: [
              [9, -1],
              [5, 0],
            ],
          },
          { median: null, weight: 0 },
        ],
        [
          {
            rows: [
              [4, 3],
              [4, null],
              [4, -1],
              [9, 1],
              [null, 1],
            ],
          },
          { median: 4, weight: 4 },
        ],
        [{ rows: [] }, { median: null, weight: 0 }],
        [
          {
            rows: [
              [10, 3],
              [1, -10],
              [2, 1],
            ],
          },
          { median: 10, weight: 4 },
        ],
        [{}, { median: null, weight: 0 }],
        [{ rows: null }, { median: null, weight: 0 }],
      ],
    },
  ),
  work(
    "06",
    "Keep whole-set repetition distinct from block repetition and convert time units.",
    'Write only a MultispeQ protocol JSON array, one entry with set_repeats and _protocol_set_. Repeat the whole set three times. First block label "base" has one 12-pulse phase at 1.5 ms spacing. Second block label "test" has two phases, 4 pulses at 0.25 ms and 8 at 2 ms, and runs its pulse train two times (protocol_repeats 2). Use only label, pulses, pulse_distance and where requested protocol_repeats on blocks. Omit all other fields.',
    {
      protocol: [
        {
          set_repeats: 3,
          _protocol_set_: [
            { label: "base", pulses: [12], pulse_distance: [1500] },
            { label: "test", pulses: [4, 8], pulse_distance: [250, 2000], protocol_repeats: 2 },
          ],
        },
      ],
    },
    protocolSource,
  ),
  work(
    "07",
    "Preserve aligned phase arrays when inserting a measurement phase.",
    'Adapt this MultispeQ JSON: [{"set_repeats":2,"_protocol_set_":[{"label":"curve","pulses":[3,6],"pulse_distance":[800,1500],"detectors":[[1],[2]],"pulse_length":[[8],[14]]}]}]. Insert a middle phase on detector 3 with half the original final pulse count, double the first spacing and a pulse length equal to the arithmetic mean of the original lengths. Keep every other field unchanged and add nothing else. Reply with the JSON array only.',
    {
      protocol: [
        {
          set_repeats: 2,
          _protocol_set_: [
            {
              label: "curve",
              pulses: [3, 3, 6],
              pulse_distance: [800, 1600, 1500],
              detectors: [[1], [3], [2]],
              pulse_length: [[8], [11], [14]],
            },
          ],
        },
      ],
    },
    protocolSource,
  ),
  work(
    "08",
    "Distinguish a low pulse peak from baseline drift using a controlled repeat.",
    'A synthetic light-adapted trace has steady Fs 600 and pulse peak Fm′ 610. At higher pulse intensities under otherwise unchanged conditions, Fs stays 600 while peaks rise to 840, 900, 900. What explains the first near-zero ΦPSII? Return only JSON with cause ("weak pulse", "baseline drift" or "clipping"), bias ("low" or "high" for the first Fm′), evidence ("rising then plateau", "falling" or "baseline shift") and yield (ΦPSII using the plateau, three decimals).',
    {
      facts: { cause: "weak pulse", bias: "low", evidence: "rising then plateau", yield: 1 / 3 },
      tolerance: 0.00051,
    },
    "https://pmc.ncbi.nlm.nih.gov/articles/PMC4085971/",
  ),
];
