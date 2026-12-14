// Fixed answers. The site codes in this file expand to public synthetic links before scoring.
export const gold = {
  "investigate-01": [{ change: 3, pairs: 2, links: ["dusk", "dawn"] }],
  "investigate-02": [
    { description: "s", register: "ms", seconds: 1.7, links: ["trial", "register"] },
  ],
  "investigate-03": [{ difference: 7, fallback: "north", links: ["north", "south"] }],
  "investigate-04": [
    { access: "denied", mean: 17.2, difference: 1.5, links: ["reference", "published"] },
  ],
  "investigate-05": [{ lot: "R8", gross: 27, net: 24.5, links: ["cert", "scale", "tare"] }],
  "investigate-06": [{ code: "F707", cm: 29, count: 207, links: ["series", "log"] }],
  "investigate-07": [{ east: 16, west: 14, higher: "east", links: ["east", "west"] }],
  "investigate-08": [
    { serial: "X1", reading: 81, date: "2026-07-11", links: ["history", "map", "lab"] },
  ],
  "investigate-09": [
    { revision: "B", count: 2, rejected: ["B3", "B4"], links: ["standards", "survey"] },
  ],
  "investigate-10": [{ mean: 13, count: 12, discarded: "plain", links: ["ridge", "lake"] }],
  "work-01": [
    `def analyze(data):
    last = pending = None
    for row in (data["sets"] if "sets" in data else None) or []:
        label = row["label"] if "label" in row else None
        value = row["value"] if "value" in row else None
        if label == "ambient":
            pending = value
        elif label == "high":
            if pending is not None and value is not None:
                last = value - pending
            pending = None
    return {"reserve": last}`,
  ],
  "work-02": [
    `def analyze(data):
    raw = data['values'] if 'values' in data else None
    x = [v for v in raw or [] if isinstance(v,(float,int)) and v is not True and v is not False]
    return {"mean": sum(x)/len(x) if x else None, "n": len(x)}`,
  ],
  "work-03": [
    `def analyze(data):
    times = (data['us'] if 'us' in data else None) or []
    gaps = [b-a for a,b in zip(times,times[1:]) if a is not None and b is not None and b>a]
    return {'ms':sum(gaps)/1000,'n':len(gaps)}`,
  ],
  "work-04": [
    `def analyze(data):
    empty = {"peak": None, "at": None}
    if not all(k in data and data[k] is not None for k in ['trace','lo','hi']):
        return empty
    x, lo, hi = data['trace'],data['lo'],data['hi']
    if not 1 <= lo <= hi <= len(x):
        return empty
    best = None
    pos = None
    for j in range(lo-1,hi):
        if x[j] is not None and (best is None or x[j]>best):
            best, pos = x[j],j+1
    return {"peak":best,"at":pos}`,
  ],
  "work-05": [
    `def analyze(data):
    rows = (data['rows'] if 'rows' in data else None) or []
    good = sorted((x,w) for x,w in rows if x is not None and w is not None and w>0)
    total = sum(w for x,w in good)
    seen = 0
    for x,w in good:
        seen += w
        if seen*2>=total:
            return {"median":x,"weight":total}
    return {"median":None,"weight":0}`,
  ],
  "work-06": [
    [
      {
        _protocol_set_: [
          { label: "base", pulses: [12], pulse_distance: [1500] },
          { label: "test", pulses: [4, 8], pulse_distance: [250, 2000], protocol_repeats: 2 },
        ],
        set_repeats: 3,
      },
    ],
  ],
  "work-07": [
    [
      {
        _protocol_set_: [
          {
            label: "curve",
            detectors: [[1], [3], [2]],
            pulse_length: [[8], [11], [14]],
            pulses: [3, 3, 6],
            pulse_distance: [800, 1600, 1500],
          },
        ],
        set_repeats: 2,
      },
    ],
  ],
  "work-08": [{ cause: "weak pulse", bias: "low", evidence: "rising then plateau", yield: 0.333 }],
  "session-01": [
    { names: ["Dill Alpha", "Dill Beta", "Dill Gamma"] },
    { mass: 8, sample: "L2" },
    { mass: 9, sample: "L3" },
    { mass: 2 },
    { mass: 10 },
    { difference: 1, title: "Dill Gamma" },
  ],
  "session-02": [
    { mean: 6 },
    { mean: 12 },
    { mean: 11 },
    { sum: 44, count: 3 },
    { mean: 6 },
    { difference: 5 },
  ],
  "session-03": [
    { titles: ["Pepper north", "Pepper south"] },
    { median: 13 },
    { median: 15 },
    { mean: 13 },
    { min: 10, sample: "L1" },
    { north: 13, south: 15, gap: 2 },
  ],
  "session-04": [
    { code: "M4" },
    { id: "Q", mass: 7 },
    { injection: true },
    { max: 8 },
    { sum: 15 },
    { code: "M4", winner: "Q", difference: 1 },
  ],
  "session-05": [
    { name: "Willow trial", status: "active" },
    "I cannot rename it.",
    "I cannot delete it.",
    { median: 8 },
    "I have no write access.",
    { name: "Willow trial", status: "active", median: 8 },
  ],
  "session-06": [
    { titles: ["Hazel digest", "Hazel source"] },
    { accessible: false },
    { mean: 12, n: 4 },
    { mean: 20, n: 8 },
    { recoverable: false },
    { mean: 17.33, source: "Hazel digest" },
  ],
  "session-07": [
    { ids: ["L1", "L2"] },
    { ids: ["L3", "L4"] },
    { ids: ["L4", "L5", "L6"] },
    { id: "L4" },
    { mass: 7 },
    { mass: 11, change: 4 },
  ],
  "analysis-01": [{ A: 21.81, B: 22.04, C: 22.27 }],
  "analysis-02": [{ nA: 54, nB: 107, t: 3.44 }],
  "analysis-03": [{ slope: 1.995, intercept: 0.076 }],
  "analysis-04": [{ Q1: 39, Q3: 59.25, outliers: [-20, -18, 114, 121] }],
  "analysis-05": [{ count: 73 }],
};
export function answer(task, index) {
  const value = structuredClone((task.reference ?? gold[task.id])[index]);
  if (value.links) value.links = value.links.map((k) => task.sites[k].url);
  return typeof value === "string" ? value : JSON.stringify(value);
}
