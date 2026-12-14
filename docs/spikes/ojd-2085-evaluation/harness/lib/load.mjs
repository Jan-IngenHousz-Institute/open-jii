import { loadavg } from "node:os";

// Host rule: latency is valid only while the 1-minute load is under 32.
export const LOAD_LIMIT = 32;

export async function waitForQuietHost(log = console.log) {
  let warned = false;
  while (loadavg()[0] >= LOAD_LIMIT) {
    if (!warned) log(`load ${loadavg()[0].toFixed(1)} >= ${LOAD_LIMIT}; waiting`);
    warned = true;
    await new Promise((r) => setTimeout(r, 30_000));
  }
  return loadavg()[0];
}
