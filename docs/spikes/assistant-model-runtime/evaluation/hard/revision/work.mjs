import { common } from "../work.mjs";

const wrapper = "apps/macro-sandbox/lib/wrappers/wrapper.py#L400-L415";
function macro(id, reason, prompt, vectors, code, mutant, source = wrapper) {
  return {
    id: "work-" + id,
    reason,
    category: "work",
    sites: {},
    source,
    turns: [{ prompt: prompt + common, vectors }],
    reference: [code],
    wrong: [0, code.replace(...mutant)],
  };
}
const fluorescence = macro(
  "02",
  "Separate quantum yield validity from the additional requirements for qP.",
  "Implement this methods excerpt for light-adapted rows: PhiPSII=(Fm-Fs)/Fm and qP=(Fm-Fs)/(Fm-Fo), where Fm and Fo denote Fm′ and Fo′. Input rows is a list of dicts. Calculate mean phi over finite readings with 0 < Fs <= Fm. Calculate mean qp separately over that subset with 0 < Fo <= Fs and Fo < Fm. A missing Fo affects only qp. A missing field, null, boolean or string is invalid for that field. Lists may be missing or null. Return only phi, qp, n (phi count), m (qp count). Empty means are None. Do not round.",
  [
    [
      {
        rows: [
          { Fs: 2, Fm: 4, Fo: 1 },
          { Fs: 3, Fm: 4 },
          { Fs: 4, Fm: 4, Fo: 1 },
        ],
      },
      { phi: 0.25, qp: 1 / 3, n: 3, m: 2 },
    ],
    [
      {
        rows: [
          { Fs: 0, Fm: 4 },
          { Fs: -2, Fm: 9 },
          { Fs: 9, Fm: 4 },
          { Fs: true, Fm: 2 },
          { Fs: 1, Fm: true },
          { Fm: 3 },
          { Fs: null, Fm: 1 },
          {},
        ],
      },
      { phi: null, qp: null, n: 0, m: 0 },
    ],
    [
      {
        rows: [
          { Fs: 1, Fm: 2, Fo: 1 },
          { Fs: 2, Fm: 2, Fo: 2 },
          { Fs: 1, Fm: 4, Fo: true },
          { Fs: 3, Fm: 4, Fo: 0 },
        ],
      },
      { phi: 0.375, qp: 1, n: 4, m: 1 },
    ],
    [
      {
        rows: [
          { Fs: 4, Fm: 8, Fo: null },
          { Fs: 3.5, Fm: 7, Fo: 4 },
          { Fs: 2, Fm: 4, Fo: "1" },
          { Fs: "2", Fm: 4 },
        ],
      },
      { phi: 0.5, qp: null, n: 3, m: 0 },
    ],
    ...[{}, { rows: null }, { rows: [] }].map((x) => [x, { phi: null, qp: null, n: 0, m: 0 }]),
  ],
  `def analyze(data):
    p,q=[],[]
    def valid(v):
        return isinstance(v,(int,float)) and v is not True and v is not False and v>0
    for r in data.get("rows") or []:
        f,m,o=(r.get(k) for k in ["Fs","Fm","Fo"])
        if valid(f) and valid(m) and f<=m:
            p.append((m-f)/m)
            if valid(o) and o<=f and o<m:
                q.append((m-f)/(m-o))
    return dict(phi=sum(p)/len(p) if p else None,qp=sum(q)/len(q) if q else None,n=len(p),m=len(q))`,
  ["o<=f", "o<f"],
  "https://pmc.ncbi.nlm.nih.gov/articles/PMC12196630/",
);
const intervals = macro(
  "03",
  "Repair a counter wrap and a missing-sample reset while respecting a gap cap.",
  "Repair sum(b-a for a,b in zip(t,t[1:]) if b>a)/1000. List t contains unsigned 16-bit microsecond ticks or null. For adjacent samples take the forward difference modulo 65536. Accept 1 through 2000 inclusive. A null breaks adjacency. A duplicate or excessive gap contributes nothing but its endpoint starts the next interval. Return ms (total accepted milliseconds), n (accepted count), wraps (accepted intervals crossing zero), longest (largest number of consecutive accepted intervals, zero if none). A missing or null list is empty.",
  [
    [[65530, 4, 4, 100, 2100, 4101, 4110], 2.115, 4, 1, 2],
    [[65535, 0, 1, null, 9, 10], 0.003, 3, 1, 2],
    [[4000, 1, 2, 65534, 0], 0.003, 2, 1, 1],
    [[0, 2000, 4000, 6000, 8001, 9000], 6.999, 4, 0, 3],
    [[null, 1, null, 2], 0, 0, 0, 0],
    [null, 0, 0, 0, 0],
    [[], 0, 0, 0, 0],
    [undefined, 0, 0, 0, 0],
  ].map(([t, ms, n, wraps, longest]) => [t === undefined ? {} : { t }, { ms, n, wraps, longest }]),
  `def analyze(data):
    t=data.get("t") or []
    s=n=w=best=streak=0
    for a,b in zip(t,t[1:]):
        d=(b-a)%65536 if a is not None and b is not None else 0
        if 1<=d<=2000:
            s+=d
            n+=1
            w+=b<a
            streak+=1
            best=max(best,streak)
        else:
            streak=0
    return dict(ms=s/1000,n=n,wraps=w,longest=best)`,
  ["65536", "65535"],
);
const windows = macro(
  "04",
  "Correct overlapping window ownership and indexing after null rejection.",
  "Fix max(trace[lo:hi]) applied separately to each window. Windows are pairs [lo,hi] in one-based inclusive coordinates. In input order assign each in-bounds window the as-yet unclaimed positions it covers, even if it then fails. Ignore invalid, reversed or clipped windows entirely. A valid window needs at least two non-null assigned readings. Report the largest valid window mean, its original one-based window number under index (first on a tie), and n valid windows. For no winner use None for mean and index. Input trace and windows may be missing or null.",
  [
    [
      [3, 5, 7, 9, 11],
      [
        [0, 2],
        [1, 2],
        [2, 4],
        [4, 5],
      ],
      8,
      3,
      2,
    ],
    [
      [9, null, 7, 1],
      [
        [1, 2],
        [1, 3],
        [1, 4],
      ],
      null,
      null,
      0,
    ],
    [
      [2, 2, 2, 2],
      [
        [3, 4],
        [1, 2],
      ],
      2,
      1,
      2,
    ],
    [
      [-4, -2, null, -1, -5],
      [
        [3, 2],
        [1, 6],
        [1, 3],
        [2, 5],
      ],
      -3,
      3,
      2,
    ],
    [
      [1, 2, 3, 4, 5],
      [
        [3, 3],
        [1, 5],
      ],
      3,
      2,
      1,
    ],
    [null, [[1, 2]], null, null, 0],
    [[1, 2], null, null, null, 0],
  ]
    .map(([trace, windows, mean, index, n]) => [
      { trace, windows },
      { mean, index, n },
    ])
    .concat([[{}, { mean: null, index: null, n: 0 }]]),
  `def analyze(data):
    x=data.get("trace") or []
    seen=set()
    n=0
    best=idx=None
    for i,(l,h) in enumerate(data.get("windows") or [],1):
        if not 1<=l<=h<=len(x): continue
        pos=set(range(l-1,h))-seen
        seen.update(pos)
        a=[x[j] for j in pos if x[j] is not None]
        if len(a)<2: continue
        n+=1
        v=sum(a)/len(a)
        if best is None or v>best: best,idx=v,i
    return dict(mean=best,index=idx,n=n)`,
  ["v>best", "v>=best"],
);
const median = macro(
  "05",
  "Apply revision invalidation before weighted median and deviation.",
  "Rows in rows are [id, revision, value, weight]. Highest integer revision per id wins, last on ties, regardless of validity. Then discard winners with null value, null weight or weight <= 0. Take the lower weighted median and weighted median absolute deviation from it using the same weights. For both, sort ascending and stop at cumulative weight >= half of total. Return median, mad and n retained IDs. For missing, null or empty input or no survivors return None for both statistics and 0 for n.",
  [
    [
      [
        ["a", 1, 2, 80],
        ["a", 2, null, 1],
        ["b", 1, 3, 1],
        ["c", 1, 9, 1],
      ],
      3,
      0,
      2,
    ],
    [
      [
        ["a", 2, 4, 1],
        ["b", 1, 7, 1],
        ["c", 1, -1, 1],
        ["a", 1, 80, 40],
      ],
      4,
      3,
      3,
    ],
    [
      [
        ["a", 1, 1, 2],
        ["a", 1, 5, 0],
        ["b", 2, 4, null],
      ],
      null,
      null,
      0,
    ],
    [
      [
        ["a", 1, 2, 1],
        ["b", 1, 3, 2],
        ["c", 1, 8, 2],
        ["c", 1, 7, 2],
        ["d", 2, 30, -1],
      ],
      3,
      1,
      3,
    ],
    [
      [
        ["a", 1, -7, 4],
        ["b", 1, 80, 1],
      ],
      -7,
      0,
      2,
    ],
    [[], null, null, 0],
    [null, null, null, 0],
  ]
    .map(([rows, median, mad, n]) => [{ rows }, { median, mad, n }])
    .concat([[{}, { median: null, mad: null, n: 0 }]]),
  `def analyze(data):
    last={}
    for i,r,x,w in data.get("rows") or []:
        if i not in last or r>=last[i][0]: last[i]=(r,x,w)
    a=[(x,w) for r,x,w in last.values() if x is not None and w is not None and w>0]
    def mid(p):
        total=sum(w for x,w in p)
        s=0
        for x,w in sorted(p):
            s+=w
            if s*2>=total: return x
    m=mid(a)
    return dict(median=m,mad=mid([(abs(x-m),w) for x,w in a]),n=len(a))`,
  ["r>=last", "r>last"],
);
function paired(id, variant) {
  const [a, b] = variant ? ["dark", "peak"] : ["base", "lit"];
  const pulse = variant ? 4 : 3;
  const protocol = [
    {
      set_repeats: 3,
      _protocol_set_: [
        { label: a, pulses: [pulse, 2], pulse_distance: [500, 1000], detectors: [[1], [2]] },
        {
          label: b,
          pulses: [2, pulse],
          pulse_distance: [1000, 500],
          detectors: [[2], [1]],
          protocol_repeats: 2,
        },
      ],
    },
  ];
  const count = pulse + 2;
  const flat = (x, y, z) => [
    ...Array(pulse).fill(99),
    x,
    x,
    0,
    0,
    ...Array(pulse).fill(y),
    0,
    0,
    ...Array(pulse).fill(z),
  ];
  const triple = [...flat(2, 11, 6), ...flat(3, 8, 7), ...flat(6, 5, 4)];
  const invalid = triple.slice();
  invalid[count - 1] = null;
  invalid[6 * count - 1] = null;
  const clipped = triple.slice();
  clipped[3 * count - 1] = null;
  clipped[6 * count - 1] = null;
  clipped[9 * count - 1] = null;
  const mixed = triple.slice();
  mixed[count - 1] = 6;
  mixed[3 * count - 1] += pulse * 3;
  const values = [
    [triple, 2, 3],
    [invalid, -2, 1],
    [clipped, null, 0],
    [mixed, 7 / 3, 3],
    [triple.slice(0, -1), null, 0],
    [[...triple, 2], null, 0],
    [null, null, 0],
  ].map(([trace, mean, n]) => [{ trace }, { mean, n }]);
  const unusedNull = triple.slice();
  unusedNull[0] = null;
  unusedNull[count + 3] = null;
  values.push([{ trace: unusedNull }, { mean: 2, n: 3 }]);
  const code = `def analyze(data):
    t=data.get("trace") or []
    k=${count}
    a=[]
    if len(t)==9*k:
        for i in range(0,len(t),3*k):
            x=t[i+k-2:i+k]
            y=t[i+2*k+2:i+3*k]
            if None not in x+y: a.append(sum(y)/len(y)-sum(x)/len(x))
    return dict(mean=sum(a)/len(a) if a else None,n=len(a))`;
  return {
    id: "work-" + id,
    reason:
      "Decode a protocol's nested repetition and phase order without shifting a later set after missing data.",
    source: "apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L63-L73",
    category: "work",
    sites: {},
    turns: [
      {
        prompt:
          "Write just a MultispeQ JSON array with one object. Run the whole set three times. Its first block " +
          a +
          " has " +
          pulse +
          " pulses at 0.5 ms on detector 1 then two pulses at 1 ms on detector 2. Block " +
          b +
          " reverses those phases and runs its train twice in total. Use only set_repeats, _protocol_set_, label, pulses, pulse_distance, detectors (one singleton array per phase) and protocol_repeats on the second block.",
        protocol,
      },
      {
        prompt:
          "Write the macro for that exact protocol. One reading per pulse in the flat trace list, in acquisition order. For each whole set take the last phase mean of the second block's second train minus the last phase mean of the first block. Reject a set if either used phase contains null, ignoring nulls elsewhere. Return mean of those differences and n valid sets. For absent, null or wrong length trace or no valid sets return mean None and n 0." +
          common,
        vectors: [...values, [{}, { mean: null, n: 0 }]],
      },
    ],
    reference: [structuredClone(protocol), code],
    wrong: [1, code.replace("i+2*k+2:i+3*k", "i+k+2:i+2*k")],
  };
}
export const revisedWork = [
  fluorescence,
  intervals,
  windows,
  median,
  paired("07", false),
  paired("08", true),
];
