import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { formatIdentityMessage as formatMessage } from "../modules/identity/core/rules/identity-notification-messages.ts";
import { publicMeta } from "./public-meta.ts";

it("uses the single Lab product name in page metadata and notification subjects", () => {
  const { meta } = publicMeta("Overview", "Research operations");
  expect(meta).toContainEqual({ title: "Overview | openJII Lab" });
  expect(meta).toContainEqual({
    property: "og:site_name",
    content: "openJII Lab",
  });
  const message = formatMessage(
    { event: "access_requested", reference: "fixture" },
    "https://lab.openjii.org",
  );
  expect(message.subject).toBe("openJII Lab: New register access request");
  expect(message.text).toContain("https://lab.openjii.org/admin/users");
  expect(message.html).toContain("openJII Lab");
});

// Only the product name changed. Retain
// every other byte: controller, purposes, access boundaries, rights, contact,
// lawful bases, cookies and retention cannot change under the current version.
const common = [
  ["openJII Equipment and Lab", "openJII Lab"],
  ["openJII Equipment", "openJII Lab"],
  ["Equipment and Lab", "openJII Lab"],
  ["Equipment/Lab", "openJII Lab"],
] as const;
const names: Record<string, readonly (readonly [string, string])[]> = {
  "terms.md": [["Equipment additionally", "Lab additionally"]],
  "privacy.md": [
    ["Equipment offers", "Lab offers"],
    ["Equipment application", "Lab application"],
    ["Equipment keeps", "Lab keeps"],
    ["Equipment sign-out", "Lab sign-out"],
  ],
  "cookies.md": [["Equipment", "Lab"]],
  "subprocessors.md": [
    ["Equipment stores", "Lab stores"],
    ["Equipment's hostname", "Lab's hostname"],
    ["but Equipment does", "but Lab does"],
    ["Separate Equipment sessions", "Separate Lab sessions"],
  ],
};
it.each(readdirSync("src/testing/fixtures/lab-brand-legal"))(
  "keeps %s byte-identical apart from approved branding while its published version is unchanged",
  (name) => {
    const before = readFileSync(`src/testing/fixtures/lab-brand-legal/${name}`, "utf8");
    const actual = readFileSync(`content/legal/${name}`, "utf8");
    const version = (text: string) => text.match(/^version: "([^"]+)"$/m)?.[1];
    expect(version(actual)).toBeTruthy();
    if (version(actual) !== version(before)) return;
    let approved = before;
    for (const [from, to] of [...common, ...(names[name] ?? [])])
      approved = approved.replaceAll(from, to);
    if (name === "privacy.md" || name === "cookies.md")
      approved = approved.replaceAll(
        "equipment.openjii.org",
        "equipment.openjii.org or lab.openjii.org",
      );
    expect(actual).toBe(approved);
  },
);
