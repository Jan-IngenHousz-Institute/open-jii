import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";

const GUIDES = join(import.meta.dirname, "../../guides");
const FRONT_MATTER = /^---\nname: (.+)\ndescription: (.+)\n---\n/;

export interface GuideText {
  text: string;
  /** SHA-256 of the file, so a saved answer can be traced to the version it was based on. */
  hash: string;
}

interface Guide extends GuideText {
  description: string;
  references: Map<string, GuideText>;
}

function load(...path: string[]): GuideText {
  const text = readFileSync(join(GUIDES, ...path), "utf8");
  return { text, hash: createHash("sha256").update(text).digest("hex") };
}

function loadGuide(folder: string): [string, Guide] {
  const main = load(folder, "SKILL.md");
  const [, name, description] = FRONT_MATTER.exec(main.text) ?? [];
  if (name !== folder) throw new Error(`The guide ${folder} has no valid front matter`);
  const directory = join(GUIDES, folder, "references");
  const references = existsSync(directory)
    ? readdirSync(directory).map((file) => `references/${file}`)
    : [];
  return [
    name,
    {
      ...main,
      description,
      references: new Map(references.map((path) => [path, load(folder, path)])),
    },
  ];
}

/** JII's method guides. All are read at start, so a name is only ever looked up, never opened. */
@Injectable()
export class AssistantGuidesService {
  private readonly guides = new Map(
    readdirSync(GUIDES, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => loadGuide(entry.name))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  list(): { name: string; description: string }[] {
    return [...this.guides].map(([name, { description }]) => ({ name, description }));
  }

  /** `reference` is the path as the guide links it, such as `references/schedules.md`. */
  read(name: string, reference?: string): Result<GuideText> {
    const guide = this.guides.get(name);
    if (!guide) return failure(AppError.notFound("There is no guide with this name"));
    const found = reference === undefined ? guide : guide.references.get(reference);
    if (!found) return failure(AppError.notFound("This guide has no reference with this name"));
    return success({ text: found.text, hash: found.hash });
  }
}
