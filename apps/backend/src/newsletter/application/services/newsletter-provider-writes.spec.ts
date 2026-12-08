import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dirname, "../../..");
const ADAPTER = "common/modules/mailchimp/mailchimp.adapter.ts";
const RUNNER = "newsletter/application/services/newsletter-queue.worker.ts";

function sources(dir: string): { path: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : sources(path);
    if (!entry.name.endsWith(".ts") || entry.name.endsWith(".spec.ts")) return [];
    return [{ path: relative(SRC, path), text: readFileSync(path, "utf8") }];
  });
}

/**
 * The queue keeps writes on an address in order only if nothing reaches the provider around it.
 * To call a write, code needs the write port or the adapter itself; these list who has either.
 */
describe("writes to the newsletter provider", () => {
  const files = sources(SRC);
  const mentioning = (pattern: RegExp) =>
    files
      .filter(({ text }) => pattern.test(text))
      .map(({ path }) => path)
      .sort();

  it("are called only by the queue's runner, and by the adapter inside its own methods", () => {
    expect(
      mentioning(
        /\.(subscribePending|subscribeDirect|unsubscribe|deleteMember|moveSubscription)\(/,
      ),
    ).toEqual([ADAPTER, RUNNER].sort());
  });

  it("go through a port that only the queue is given", () => {
    expect(mentioning(/NEWSLETTER_WRITE_PORT|NewsletterWritePort/)).toEqual(
      [
        ADAPTER,
        "newsletter/core/ports/newsletter.port.ts",
        "newsletter/newsletter-queue.module.ts",
        RUNNER,
      ].sort(),
    );
  });

  it("cannot be reached through the adapter from anywhere else", () => {
    expect(mentioning(/\bMailchimpAdapter\b/)).toEqual(
      [
        ADAPTER,
        "common/modules/mailchimp/mailchimp.module.ts",
        "newsletter/newsletter-queue.module.ts",
      ].sort(),
    );
  });
});
