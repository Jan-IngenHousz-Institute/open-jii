import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Run immediately after vite build: its Start-generated tree is the reference.
const routeTree = new URL("../src/routeTree.gen.ts", import.meta.url);
const built = readFileSync(routeTree, "utf8");
execFileSync(process.execPath, ["scripts/generate-routes.mjs"], { stdio: "inherit" });
assert.equal(
  readFileSync(routeTree, "utf8"),
  built,
  "generate-routes must match the Start build, including its Register footer",
);
console.log("Route generation matches the Start build.");
