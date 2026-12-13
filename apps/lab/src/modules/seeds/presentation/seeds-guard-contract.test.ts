import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("keeps Equipment approval/admin imports out of feature Seed RPCs", () => {
  const violations: string[] = [];
  const files = ["src/lib", "src/modules/seeds/presentation"].flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => /^seeds.*\.functions\.ts$/.test(name))
      .map((name) => ({ dir, name })),
  );
  expect(files.map((file) => file.name)).toContain("seeds.functions.ts");
  for (const { dir, name } of files) {
    const text = readFileSync(join(dir, name), "utf8");
    const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    for (const node of source.statements) {
      if (
        !ts.isImportDeclaration(node) ||
        !ts.isStringLiteral(node.moduleSpecifier) ||
        !node.moduleSpecifier.text.endsWith("auth.functions")
      )
        continue;
      const bindings = node.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const imported of bindings.elements) {
        const original = imported.propertyName?.text ?? imported.name.text;
        if (
          original === "ensureAdmin" ||
          (original === "ensureSession" && name !== "seeds.functions.ts")
        )
          violations.push(`${name}: ${original}`);
      }
    }
    if (name === "seeds.functions.ts") {
      for (const call of text.matchAll(/\bensureSession\s*\(/g)) {
        if (
          call.index < text.indexOf("export const requestSeedAuthorization") ||
          call.index >= text.indexOf("export const getSeedsAvailability")
        )
          violations.push(`${name}: ensureSession outside requestSeedAuthorization`);
      }
    }
  }
  expect(violations).toEqual([]);
});
