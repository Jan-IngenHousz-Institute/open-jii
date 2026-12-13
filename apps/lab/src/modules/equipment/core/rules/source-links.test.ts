import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { DeviceSourceLink, DiscoveryExperimentLink } from "../../../../components/source-links.tsx";
import { experimentSourceLink, rememberExperiment } from "./source-links.ts";

const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const at = "2026-11-12T10:00:00.000Z";
const later = "2026-11-12T11:00:00.000Z";

it.each([
  ["open_jii_prod", "https://openjii.org", "Production"],
  ["open_jii_dev", "https://dev.openjii.org", "Development"],
])("opens a unique %s experiment on its default-locale page", (catalog, origin, environment) => {
  const provenance = rememberExperiment(null, catalog, first, at);
  expect(experimentSourceLink(provenance)).toEqual({
    href: `${origin}/en-US/platform/experiments/${first}`,
    environment,
  });
  const html = renderToStaticMarkup(createElement(DiscoveryExperimentLink, { provenance }));
  expect(html).toContain(`href="${origin}/en-US/platform/experiments/${first}"`);
  expect(html).toContain(environment);
  expect(html).toContain('rel="noreferrer noopener"');
});

it("retains the latest known experiment per catalog across sparse, stale and replayed observations", () => {
  const known = rememberExperiment(null, "open_jii_prod", first, at);
  expect(rememberExperiment(known, "open_jii_prod", null, later)).toEqual(known);
  expect(rememberExperiment(known, "open_jii_prod", "invalid", later)).toEqual(known);
  expect(rememberExperiment(known, "open_jii_prod", second, "2026-11-12T09:00:00.000Z")).toEqual(
    known,
  );
  expect(rememberExperiment(known, "open_jii_prod", first, at)).toEqual(known);
  const updated = rememberExperiment(known, "open_jii_prod", second, later);
  expect(experimentSourceLink(updated)).toHaveProperty(
    "href",
    `https://openjii.org/en-US/platform/experiments/${second}`,
  );
});

it("never chooses between environments or conflicting equally recent experiments", () => {
  const known = rememberExperiment(null, "open_jii_prod", first, at);
  for (const ambiguous of [
    rememberExperiment(known, "open_jii_dev", first, later),
    rememberExperiment(known, "open_jii_prod", second, at),
  ]) {
    expect(experimentSourceLink(ambiguous)).toEqual({ reason: "ambiguous" });
    const html = renderToStaticMarkup(
      createElement(DiscoveryExperimentLink, { provenance: ambiguous }),
    );
    expect(html).toContain("Unavailable — ambiguous experiment provenance");
    expect(html).not.toContain("href=");
  }
});

it("shows unavailable states for missing and untrusted provenance, without guessing a device URL", () => {
  for (const provenance of [
    null,
    rememberExperiment(null, "unknown", first, at),
    rememberExperiment(null, "open_jii_prod", "../../bad", at),
  ]) {
    expect(experimentSourceLink(provenance)).toEqual({ reason: "missing" });
    const html = renderToStaticMarkup(createElement(DiscoveryExperimentLink, { provenance }));
    expect(html).toContain("Unavailable — no experiment provenance");
    expect(html).not.toContain("href=");
  }
  const html = renderToStaticMarkup(createElement(DeviceSourceLink));
  expect(html).toContain("Unavailable — no matched openJII registry identity");
  expect(html).not.toContain("href=");
});
