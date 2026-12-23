import { describe, expect, it } from "vitest";

import { experimentDestination } from "./featured-experiments";

const trial = "/platform/experiments/81a85e53-7971-4e00-b531-a1ac043b61f3";

describe("experimentDestination", () => {
  it.each([
    [trial, "experiment"],
    [`/de-DE${trial}/data`, "experiment"],
    [`${trial}/dashboards`, "experiment"],
    [`/en-US${trial}/dashboards/abc-123?view=1#data`, "dashboard"],
    [`${trial}/dashboards/abc-123/`, "dashboard"],
    [`${trial}?next=/dashboards/id`, "experiment"],
  ])("recognises the destination of %s", (path, expected) => {
    expect(experimentDestination(path)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "/login",
    "/platform",
    "/platform/experiments",
    "/platform/experiments/new",
    "https://example.com" + trial,
    "/" + trial,
    "/\\" + trial,
    trial.slice(1),
    "/platform/experiments//data",
    trial + "/../../users",
    trial + "/%2e%2e",
    "/login?callbackUrl=" + trial,
  ])("does not describe %s as an experiment", (path) => {
    expect(experimentDestination(path)).toBeNull();
  });
});
