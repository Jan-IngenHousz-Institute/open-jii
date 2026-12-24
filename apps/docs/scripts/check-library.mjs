import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = path.join(appRoot, "out");
// The home page and the API overview only link on. The two references are mostly generated from the specs.
const LEFT_OUT = ["/", "/api", "/api/mqtt", "/api/rest"];

const zSection = z
  .object({ heading: z.string().nullable(), anchor: z.string().nullable(), text: z.string() })
  .refine(({ anchor, heading }) => anchor === null || heading, "An anchor without a heading");
const zPage = z
  .object({
    url: z.url(),
    title: z.string().min(1),
    description: z.string().nullable(),
    sections: z.array(zSection),
  })
  .refine(
    ({ description, sections }) =>
      [description, ...sections.map(({ text }) => text)].some((text) => text?.trim()),
    "A page without text",
  );

const exported = fs
  .readdirSync(outRoot, { recursive: true })
  .filter((file) => file.endsWith(".html") && file !== "404.html" && file !== "_not-found.html")
  .map(
    (file) =>
      `/${file
        .split(path.sep)
        .join("/")
        .replace(/(^index)?\.html$/, "")}`,
  );
const { pages } = z
  .object({ pages: z.array(zPage) })
  .parse(JSON.parse(fs.readFileSync(path.join(outRoot, "library.json"), "utf8")));
const listed = new Set(pages.map((page) => new URL(page.url).pathname));
const problems = exported
  .filter((route) => !listed.has(route) && !LEFT_OUT.includes(route))
  .map((route) => `${route} is missing from library.json`);
let anchors = 0;

for (const page of pages) {
  const route = new URL(page.url).pathname;
  const file = path.join(outRoot, `${route}.html`);
  if (!fs.existsSync(file)) {
    problems.push(`${route} has no exported page`);
    continue;
  }
  const html = fs.readFileSync(file, "utf8");
  for (const { anchor } of page.sections) {
    if (anchor === null) continue;
    anchors += 1;
    if (!html.includes(`id="${anchor}"`)) problems.push(`${route}#${anchor} is not on the page`);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(`FAIL ${problem}`);
  throw new Error(`${problems.length} problem(s) in library.json`);
}

console.log(`Library file passed: ${pages.length} pages, ${anchors} anchors.`);
console.log(`Left out on purpose: ${LEFT_OUT.join(", ")}`);
