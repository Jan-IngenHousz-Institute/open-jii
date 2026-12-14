// Phase 2 spend cap. Reserve before a paid turn, settle at reported usage, refuse past the cap.
// Usage: node ledger.mjs <ledger.json> [add <id> <usd> <note>]   prints totals, or records
// spend the harness did not drive (cold start, network check) from gateway figures.
import { mkdirSync, readFileSync, rmdirSync, writeFileSync, existsSync, renameSync } from "node:fs";

export const CAP_USD = 20;
export const RESERVE_USD = 0.75;
export const PRICE = {
  input: 2.199967e-6,
  output: 10.999989e-6,
  model: "system.ai.gpt-6-2-sol",
  source: "Nest AI spike price snapshot, regional rates",
};

export function costOf(usage) {
  if (!usage || usage.inputTokens == null || usage.outputTokens == null) return null;
  return usage.inputTokens * PRICE.input + usage.outputTokens * PRICE.output;
}

function withLock(path, fn) {
  const lock = `${path}.lock`;
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (i > 200)
        throw new Error(`Ledger lock ${lock} is stuck; remove it only if no run is active`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const state = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { capUsd: CAP_USD, price: PRICE, entries: [] };
    const out = fn(state);
    writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 2));
    renameSync(`${path}.tmp`, path);
    return out;
  } finally {
    rmdirSync(lock);
  }
}

export function totals(state) {
  let settled = 0;
  let open = 0;
  for (const e of state.entries) {
    if (e.state === "settled") settled += e.usd;
    else if (e.state === "reserved") open += e.reservedUsd;
  }
  return { settled, open, committed: settled + open, capUsd: state.capUsd };
}

export function reserve(path, id, note, usd = RESERVE_USD) {
  return withLock(path, (state) => {
    const t = totals(state);
    if (t.committed + usd > state.capUsd)
      throw new Error(
        `Spend cap: ${t.committed.toFixed(4)} committed + ${usd} would pass USD ${state.capUsd}`,
      );
    state.entries.push({
      id,
      note,
      state: "reserved",
      reservedUsd: usd,
      at: new Date().toISOString(),
    });
    return totals(state);
  });
}

/** Settles at reported usage. Without usage the reservation stays open for reconciliation. */
export function settle(path, id, usage) {
  return withLock(path, (state) => {
    const e = state.entries.find((x) => x.id === id && x.state === "reserved");
    if (!e) throw new Error(`No open reservation ${id}`);
    const usd = costOf(usage);
    if (usd === null) {
      e.note = `${e.note ?? ""} [usage missing, kept reserved]`.trim();
      return totals(state);
    }
    Object.assign(e, { state: "settled", usd, usage, settledAt: new Date().toISOString() });
    return totals(state);
  });
}

export function addExternal(path, id, usd, note) {
  return withLock(path, (state) => {
    state.entries.push({
      id,
      note,
      state: "settled",
      usd,
      external: true,
      at: new Date().toISOString(),
    });
    return totals(state);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [path, cmd, id, usd, ...note] = process.argv.slice(2);
  if (!path) throw new Error("usage: node ledger.mjs <ledger.json> [add <id> <usd> <note>]");
  if (cmd === "add") console.log(addExternal(path, id, Number(usd), note.join(" ")));
  else console.log(withLock(path, (s) => totals(s)));
}
