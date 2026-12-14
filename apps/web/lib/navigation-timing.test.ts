import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { shapeEvent } from "@repo/analytics/browser/shape-event";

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
  const shape = shapeEvent(
    { service: "web", environment: "prod", events: {}, routeTemplate: routeShape },
    true,
  );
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
    const raw = url.replaceAll("Fixture", "Fixture%2FTail") + "?q=secret%20suffix";
    const result = shape({
      event: "$exception",
      properties: {
        $exception_list: [
          {
            value: "GET " + raw + " failed",
            stacktrace: { frames: [{ filename: raw, abs_path: location.origin + raw }] },
          },
        ],
        $current_url: location.origin + raw,
        $pathname: raw,
      },
    });
    expect(result?.properties.$pathname, path).toBe(routeShape(url));
    expect(result?.properties.$current_url, path).toBe(location.origin + routeShape(url));
    expect(JSON.stringify(result), path).not.toMatch(/Fixture|Tail|secret|suffix/);
  }
  expect(routeShape("/en-US%2Fjoin%2FABC%2FDEF")).toBe("/en-US/join/:code");
  expect(routeShape("/en-US/join/ABCD2345")).toBe("/en-US/join/:code");
  expect(routeShape("/de-DE/platform/experiments/new")).toBe("/de-DE/platform/experiments/new");
  expect(routeShape("/en-US/platform/devices/groups")).toBe("/en-US/platform/devices/groups");
});

it.each(["%3F", "%23", "%253F"])(
  "strips encoded query and fragment separators %s on web",
  (separator) => {
    const path = "/en-US/search" + separator + "name=secret%20suffix";
    expect(routeShape(path)).toBe("/en-US/search");
    const shape = shapeEvent(
      { service: "web", environment: "prod", events: {}, routeTemplate: routeShape },
      true,
    );
    const event = shape({
      event: "$exception",
      properties: {
        $current_url: location.origin + path,
        $pathname: path,
        $exception_list: [
          { value: path, stacktrace: { frames: [{ filename: path, abs_path: path }] } },
        ],
      },
    });
    expect(event?.properties.$current_url).toBe(location.origin + "/en-US/search");
    expect(JSON.stringify(event)).not.toMatch(/secret|suffix/);
  },
);
