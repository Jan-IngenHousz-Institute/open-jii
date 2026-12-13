import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function git(...args) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function buildInformation() {
  const revision = process.env.BUILD_REVISION || git("rev-parse", "HEAD") || "unknown";
  const tag = git("tag", "--points-at", "HEAD", "--sort=-version:refname")
    .split("\n")
    .find((value) => /^lab-v\d+\.\d+\.\d+$/.test(value));
  const version =
    process.env.BUILD_VERSION ||
    tag ||
    (revision === "unknown" ? "dev" : `commit-${revision.slice(0, 12)}`);
  return { version, revision };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const info = buildInformation();
  if (process.argv.includes("--github-env")) {
    if (![info.version, info.revision].every((value) => /^[A-Za-z0-9.+-]+$/.test(value))) {
      throw new Error("Invalid build identity");
    }
    appendFileSync(
      process.env.GITHUB_ENV,
      `BUILD_VERSION=${info.version}\nBUILD_REVISION=${info.revision}\n`,
    );
  }
  console.log(JSON.stringify(info));
}
