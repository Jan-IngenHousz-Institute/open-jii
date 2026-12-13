import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { FleetFreshness } from "./fleet-freshness.tsx";

it("shows successful source completion/cutoff and flags staleness as time passes without a new sync", () => {
  const now = Date.parse("2026-11-12T12:00:00.000Z");
  const stats = {
    sourceRefreshedAt: now,
    sourceCutoff: now - 60000,
    sourceWatermark: now - 3600000,
    sourceStaleAfterMinutes: 30,
  };
  const fresh = renderToStaticMarkup(createElement(FleetFreshness, { stats, now }));
  expect(fresh).toContain('role="status"');
  expect(fresh).toContain("2026-11-12 12:00:00 UTC");
  expect(fresh).toContain("Source cutoff 2026-11-12 11:59:00 UTC");
  expect(fresh).toContain("Source watermark 2026-11-12 11:00:00 UTC");
  const stale = renderToStaticMarkup(
    createElement(FleetFreshness, { stats, now: now + 30 * 60000 + 1 }),
  );
  expect(stale).toContain('role="alert"');
  expect(stale).toContain("Fleet source stale");
  expect(stale).toContain("Recorded activity is retained");
  expect(stale).toContain("not evidence of no activity");
  expect(renderToStaticMarkup(createElement(FleetFreshness, {}))).toBe("");
});
