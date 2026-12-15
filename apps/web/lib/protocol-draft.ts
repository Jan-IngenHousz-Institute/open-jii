import { checkProtocol } from "@repo/api/domains/protocol/protocol-validator";
import type { JsonValue } from "@repo/api/domains/protocol/protocol.schema";
import type { Schedule } from "@repo/multispeq-protocol/schedule";
import { indexSource } from "@repo/multispeq-protocol/source";
import type { Range } from "@repo/multispeq-protocol/source";

export interface DraftIssue extends Range {
  severity: "error" | "warning";
  path: string;
  key: string;
  message?: string;
  suggestion?: string;
  related?: string;
}
export interface Draft {
  text: string;
  value?: JsonValue;
  index?: ReturnType<typeof indexSource>;
  issues: DraftIssue[];
  plan?: Schedule;
}
export function readDraft(text: string, family: string, strict = false): Draft {
  try {
    const value = JSON.parse(text) as JsonValue;
    const index = indexSource(text);
    if (index.duplicates.length)
      return {
        text,
        issues: index.duplicates.map((r) => ({
          ...r,
          severity: "error",
          path: "",
          key: "duplicate",
        })),
      };
    const check = checkProtocol(value, family, strict);
    const issues: DraftIssue[] = check.issues.map((i) => ({
      ...i,
      ...index.locate(i.path, i.rule === "multispeq.field.unknown"),
      key: i.rule.slice("multispeq.".length).replace(".", "_"),
    }));
    return { text, index, plan: check.plan, issues, value: check.valid ? value : undefined };
  } catch (error) {
    const from = Math.min(
      text.length,
      Number(
        /position (\d+)/.exec(error instanceof Error ? error.message : "")?.[1] ?? text.length,
      ),
    );
    return {
      text,
      issues: [
        { from, to: Math.min(text.length, from + 1), path: "", key: "syntax", severity: "error" },
      ],
    };
  }
}
