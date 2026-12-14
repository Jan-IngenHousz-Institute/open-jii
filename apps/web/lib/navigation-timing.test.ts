import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { navigationTiming, routeShape } from "./navigation-timing";

describe("navigationTiming", () => {
  it("hands the navigation to the page it landed on, once", () => {
    navigationTiming.start("/en-US/platform/workbooks?view=mine", "push");

    expect(navigationTiming.take("/en-US/platform/workbooks")).toMatchObject({ type: "push" });
    expect(navigationTiming.take("/en-US/platform/workbooks")).toBeNull();
  });

  it("drops a navigation that landed somewhere else", () => {
    navigationTiming.start("/en-US/platform/workbooks", "push");

    expect(navigationTiming.take("/en-US/login")).toBeNull();
  });
});

describe("routeShape", () => {
  it("takes record ids out of the path", () => {
    expect(
      routeShape("/en-US/platform/experiments/3e5309b8-d5f2-4f7a-b20a-8b5e1e73a9f1/data"),
    ).toBe("/en-US/platform/experiments/:id/data");
  });
});

it("templates every dynamic page in the Next route tree except supported locale codes", () => {
  const paths = readdirSync(join(process.cwd(), "app"), {
    recursive: true,
    encoding: "utf8",
  }).filter((path) => path.endsWith("page.tsx") && path.includes("["));
  expect(paths).toContain("[locale]/join/[code]/page.tsx");
  for (const path of paths) {
    const url =
      "/" +
      path
        .split("/")
        .slice(0, -1)
        .filter((part) => !part.startsWith("("))
        .join("/")
        .replace("[locale]", "en-US")
        .replace("[...notFound]", "FixtureA/FixtureB")
        .replaceAll(/\[[^\]]+\]/g, "FixtureA");
    expect(routeShape(url), path).not.toContain("Fixture");
  }
  expect(routeShape("/en-US/join/ABCD2345")).toBe("/en-US/join/:code");
  expect(routeShape("/de-DE/platform/experiments/new")).toBe("/de-DE/platform/experiments/new");
  expect(routeShape("/en-US/platform/devices/groups")).toBe("/en-US/platform/devices/groups");
});
