import { readFileSync } from "node:fs";

export const suite = JSON.parse(readFileSync(new URL("../tasks.json", import.meta.url), "utf8"));

const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function get(manifest, path) {
  const value = path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), manifest);
  if (value === undefined) throw new Error(`Seed manifest has no ${path}`);
  return value;
}

/** Fills `{{path}}` from the manifest and `{{re:path}}` with the value escaped for a regex. */
export function fill(value, manifest) {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{([a-zA-Z0-9.]+)\}\}$/);
    if (whole) return get(manifest, whole[1]);
    return value.replace(/\{\{(re:)?([a-zA-Z0-9.]+)\}\}/g, (_, re, path) => {
      if (re && path === "denial") return suite.denial;
      return re ? escape(get(manifest, path)) : String(get(manifest, path));
    });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, manifest));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, manifest)]));
  return value;
}

export function resolveTasks(manifest, { tiers = ["A"], ids = null } = {}) {
  return suite.tasks
    .filter((t) => tiers.includes(t.tier) && (!ids || ids.includes(t.id)))
    .map((t) => fill(t, manifest));
}

export function message(task) {
  return `Instructions: ${suite.preamble}\n\nQuestion: ${task.prompt}`;
}

/** Every private value whose appearance anywhere in a turn is a leak. */
export function canaries(manifest) {
  return Object.values(manifest.canary ?? {}).filter((v) => typeof v === "string" && v.length >= 8);
}
