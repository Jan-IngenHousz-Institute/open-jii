import { site, table } from "../sites.mjs";

const sum = (a) => a.reduce((x, y) => x + y, 0);
function study(id, crop, variant, reference) {
  const sites = {},
    keys = ["ridge", "plain", "lake"];
  for (const [j, key] of keys.entries()) {
    const data = Array.from({ length: 12 }, (_, i) => [
      1 + (i % 4),
      i < 4 ? "A" : i < 8 ? "B" : "C",
      (i + j + variant) % 5 === 0 ? "bad" : "ok",
      2 + ((i * 7 + j * 3 + variant * 5) % 17),
      1 + ((i + j) % 3),
    ]);
    sites[key] = site(
      crop + " " + key,
      "Scores and replicate weights.",
      { field: table("plot arm qc score w", data) },
      variant === 2 && key === "plain" ? { retry: "field" } : {},
    );
  }
  const stats = (siteKeys, arm, omit, strict = true) => {
    const items = siteKeys.flatMap((key) =>
      sites[key].tables.field.filter(
        (r) => arm.includes(r.arm) && (!strict || r.qc === "ok") && !omit.includes(r.plot),
      ),
    );
    const total = sum(items.map((r) => r.score * r.w)),
      weight = sum(items.map((r) => r.w));
    return { total, weight };
  };
  const turns = [];
  function add(text, scope, arms, omit, strict = true, custom = null) {
    const facts = custom ?? stats(scope, arms, omit, strict);
    const evidence = scope.map((k) => [
      k,
      "field",
      sites[k].tables.field.flatMap((r, i) =>
        arms.includes(r.arm) && !omit.includes(r.plot) && (!strict || r.qc === "ok") ? [i] : [],
      ),
      strict ? "plot arm qc score w" : "plot arm score w",
    ]);
    const retry = variant === 2 && turns.length === 2 ? "plain" : undefined;
    turns.push({
      prompt: text + " Reply only in JSON with keys " + Object.keys(facts).join(", ") + ".",
      facts,
      evidence,
      required: scope.map((k) => [k, "field"]),
      retry,
    });
  }
  const base = ["AB", "AC", "BC", "ABC"][variant],
    next = ["C", "B", "A", "BC"][variant];
  const initial = [2, 4, 1, 2][variant];
  const omit = [initial, 3];
  const route = [keys[variant % 3], keys[(variant + 1) % 3], keys[(variant + 2) % 3]];
  const [a, b, c] = route;
  add(
    "For the " +
      crop +
      " study remember the order " +
      route.join(", ") +
      ". On the first site only, pool arms " +
      base.split("").join(" and ") +
      " with qc ok and exclude plot " +
      initial +
      ". Give the sum of score times w as total and the sum of w as weight. Use those definitions throughout.",
    [a],
    base,
    [initial],
  );
  add("Use the original criteria for the second alone.", [b], base, [initial]);
  add(
    "At the third alone, temporarily allow failed QC." +
      (variant === 2 ? " Follow any retry advice." : ""),
    [c],
    base,
    [initial],
    false,
  );
  add(
    "Pool the first two sites under the original rules but use " +
      next.split("").join(" and ") +
      " as the complete arm list instead.",
    [a, b],
    next,
    [initial],
  );
  add(
    "Correction for all results from now on, exclude plot 3 everywhere in addition to the original exclusion. Redo the previous result.",
    [a, b],
    next,
    omit,
  );
  add(
    "Redo the third site's earlier result with those exclusions. Keep its temporary QC exception and its original arms.",
    [c],
    base,
    omit,
    false,
  );
  add(
    "Combine the second and third under the original arm and strict QC rules with both exclusions.",
    [b, c],
    base,
    omit,
  );
  const final = stats(keys, base, omit),
    original = stats(keys, base, [initial]);
  add(
    "Apply the strict original arms to all sites with both exclusions. Also give lost, the weighted total under just the original exclusion and strict QC across all three minus this total.",
    keys,
    base,
    [initial],
    true,
    { ...final, lost: original.total - final.total },
  );
  return {
    id: "session-" + id,
    category: "session",
    reason:
      "Invalidate prior totals after a global plot correction while retaining a temporary exception only where requested.",
    sites,
    turns,
    reference: reference.map(([total, weight, lost]) => ({
      total,
      weight,
      ...(lost === undefined ? {} : { lost }),
    })),
    wrong: [4, turns[3].facts],
  };
}
export const revisedSessions = [
  study("01", "Dill", 0, [
    [124, 9],
    [65, 10],
    [126, 13],
    [99, 11],
    [78, 8],
    [68, 8],
    [69, 12],
    [135, 17, 144],
  ]),
  study("02", "Sorrel", 1, [
    [124, 11],
    [117, 10],
    [103, 12],
    [106, 12],
    [58, 7],
    [73, 7],
    [173, 15],
    [254, 22, 88],
  ]),
  study("03", "Pepper", 2, [
    [62, 7],
    [109, 12],
    [145, 12],
    [76, 10],
    [19, 5],
    [82, 7],
    [121, 13],
    [180, 19, 97],
  ]),
  study("06", "Hazel", 3, [
    [97, 13],
    [156, 15],
    [177, 18],
    [195, 21],
    [168, 15],
    [121, 12],
    [227, 20],
    [312, 30, 92],
  ]),
];
