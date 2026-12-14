import { readFileSync } from "node:fs";

const wrapper = readFileSync(
  new URL("../../../../apps/macro-sandbox/lib/wrappers/wrapper.py", import.meta.url),
  "utf8",
);
const literal = wrapper.match(/"__builtins__":\s*\{([^}]+)\}/u)[1];
export const names = [...literal.matchAll(/"(\w+)":\s*\1\b/gu)].map((match) => match[1]);
