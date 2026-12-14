import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { parseMarkdown } from "./markdown.tsx";

it("every legal page declares its version, update date and adoption status", () => {
  for (const name of readdirSync("content/legal")) {
    const { data } = parseMarkdown(readFileSync(`content/legal/${name}`, "utf8"));
    expect(data.version, name).toMatch(/^\d{4}-\d{2}-\d{2}(?:\.\d+)?$/);
    expect(Number.isNaN(Date.parse(data.last_updated)), name).toBe(false);
    expect(data.legal_review_status, name).toBe(
      ["cookies.md", "privacy.md", "subprocessors.md"].includes(name)
        ? "Draft for service owner approval, 2026-12-14"
        : "Adopted from openJII's policies (service owner decision, 2026-11-13)",
    );
  }
});

it("uses the adopted controller/contact and describes service-specific processing", () => {
  const source = readFileSync("content/legal/privacy.md", "utf8");
  for (const term of [
    "Bornsesteeg 48A",
    "6708 PE Wageningen",
    "openjii@jii.org",
    "terms acceptance",
    "custody",
    "telemetry",
    "seed",
    "WAF",
    "as long as",
    "supervisory authority",
  ])
    expect(source.toLowerCase()).toContain(term.toLowerCase());
  for (const name of [
    ...readdirSync("content/legal").map((name) => `content/legal/${name}`),
    ...readdirSync("content/guide").map((name) => `content/guide/${name}`),
  ]) {
    const page = readFileSync(name, "utf8");
    for (const email of page.match(/[\w.+%-]+@[\w.-]+\.[a-z]+/gi) ?? [])
      expect(email).toBe("openjii@jii.org");
    expect(page).not.toContain("awaiting legal review");
  }
  expect(readFileSync("content/legal/cookies.md", "utf8")).toContain("365 days");
});

it("serves the published contact with an unexpired canonical security policy", async () => {
  const { securityText, SECURITY_EXPIRES } = await import("../common/http/security-txt.server.ts");
  const response = securityText({
    BETTER_AUTH_URL: "https://cdn.example.invalid",
  });
  expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(response.headers.has("cache-control")).toBe(false);
  const body = await response.text();
  expect(body).toContain("Contact: mailto:openjii@jii.org\n");
  expect(body).toContain("Canonical: https://cdn.example.invalid/.well-known/security.txt\n");
  expect(body).toContain(`Expires: ${SECURITY_EXPIRES}\n`);
  expect(Date.parse(SECURITY_EXPIRES)).toBeGreaterThan(Date.now());
  expect(Date.parse(SECURITY_EXPIRES) - Date.now()).toBeLessThan(366 * 86400000);
  expect(body.endsWith("\n")).toBe(true);
});

it.each([{}, { BETTER_AUTH_URL: "http://localhost:3100" }])(
  "falls back to the canonical Lab origin for %j",
  async (environment) => {
    const { securityText } = await import("../common/http/security-txt.server.ts");
    const body = await securityText(environment).text();
    expect(body).toContain("Canonical: https://lab.openjii.org/.well-known/security.txt\n");
    expect(body).toContain("Policy: https://lab.openjii.org/legal/responsible-disclosure\n");
    expect(body).not.toContain("equipment.openjii.org");
  },
);

it("describes the limits of Lab recording, migration and storage", () => {
  const notice = readFileSync("content/legal/cookies.md", "utf8");
  for (const term of [
    "approximate location",
    "class and style",
    "free text",
    "must configure",
    'ph_replay_pending_buffer_["lab_prod","<project>"]',
    "_cookie_identity_change_pending",
    "openjii_analytics_consent_accepted_at",
    "before starting analytics on your next visit",
    "a request your browser was already preparing",
    "accepted again on the other site",
    "ph_lab_prod",
    "ph_lab_prod_window_id",
    "host-only",
    "separate visitor identifiers",
    "ph_debug",
    "even if you accepted on both sites",
  ])
    expect(notice).toContain(term);
  expect(notice).not.toContain("accepted on just one site");
});
