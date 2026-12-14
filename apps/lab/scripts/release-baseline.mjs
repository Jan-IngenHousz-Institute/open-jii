import { execFileSync } from "node:child_process";

export function verifyConditions(_, { branch }) {
  const valid = branch.tags.some(({ gitTag }) => {
    const tag = /^lab-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(gitTag);
    return tag && (Number(tag[1]) > 1 || (tag[1] === "1" && Number(tag[2]) >= 38));
  });
  if (!valid)
    throw new Error(
      "Lab release refused. The owner must tag the Lab import on main with lab-v1.38.0 or a later stable continuation reachable from this commit.",
    );
}

if (import.meta.main) {
  const tags = execFileSync("git", ["tag", "--merged", "HEAD", "--list", "lab-v*"], {
    encoding: "utf8",
  });
  verifyConditions(
    {},
    {
      branch: {
        tags: tags
          .trim()
          .split("\n")
          .map((gitTag) => ({ gitTag })),
      },
    },
  );
}
