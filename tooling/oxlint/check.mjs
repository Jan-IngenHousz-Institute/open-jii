import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = mkdtempSync(resolve(".oxlint-test-"));
const binary = resolve("node_modules/oxlint/bin/oxlint");
const files = new Map();

function fixture(path, source, expected = []) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), source);
  files.set(path, expected);
}

function lint(...args) {
  const { stdout, stderr, status } = spawnSync(process.execPath, [binary, "-f", "json", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  assert.ok(status === 0 || status === 1, stderr || stdout);
  return JSON.parse(stdout).diagnostics;
}

const typed = `
  export const unusedParameter = (_ok: string, unused: number) => _ok;
  declare const maybe: string | null;
  export const length = maybe!.length;
  export function test(s: string) { if (s !== null) return s; }
  export function loop() { while (true) { break; } }
  Promise.resolve();
  [1].forEach(async (x) => { await Promise.resolve(x); });
  declare const data: any;
  declare function accept(n: number): void;
  accept(data);
  export const unsafe = data.field;
  data();
  export function leak(): string { return data; }
`;
const effects = `
  import { useEffect, useState } from "react";
  export function Name({ first, last }: { first: string; last: string }) {
    const [fullName, setFullName] = useState("");
    useEffect(() => { setFullName(first + " " + last); }, [first, last]);
    return <span>{fullName}</span>;
  }
`;
const condition = "export function test(s: string) { if (s !== null) return s; }";
const method = "class C { method() { return this; } } export const fn = new C().method;";
const theme = 'export const classes = ["bg-[#123456]", "hover:text-red-500/50", `border-surface`];';
const injection = `
  import { Service } from "./service";
  declare function Injectable(): ClassDecorator;
  @Injectable()
  export class Controller { constructor(readonly service: Service) {} }
`;

try {
  copyFileSync("oxlint.config.mts", join(root, "oxlint.config.mts"));
  mkdirSync(join(root, "tooling/oxlint"), { recursive: true });
  copyFileSync("tooling/oxlint/theme-tokens.mjs", join(root, "tooling/oxlint/theme-tokens.mjs"));
  fixture(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        paths: {
          "@tanstack/react-router": [
            "../apps/lab/node_modules/@tanstack/react-router/dist/esm/index.d.ts",
          ],
          react: ["../apps/web/node_modules/@types/react/index.d.ts"],
          "react/*": ["../apps/web/node_modules/@types/react/*"],
        },
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        skipLibCheck: true,
      },
    }),
  );
  fixture("packages/api/base.ts", typed, [
    "no-unused-vars",
    "no-non-null-assertion",
    "no-unnecessary-condition",
    "no-floating-promises",
    "no-misused-promises",
    "no-explicit-any",
    "no-unsafe-argument",
    "no-unsafe-assignment",
    "no-unsafe-member-access",
    "no-unsafe-call",
    "no-unsafe-return",
  ]);
  fixture(
    "apps/lab/src/quantity.ts",
    "declare const quantity: number | undefined; export const count = quantity || 1;",
    ["prefer-nullish-coalescing"],
  );
  const directDialogContent =
    'import { DialogContent } from "@repo/ui/components/dialog"; export { DialogContent };';
  fixture("apps/lab/src/components/direct.tsx", directDialogContent, ["no-restricted-imports"]);
  fixture("apps/lab/src/components/dialog-focus.tsx", directDialogContent);
  fixture("apps/web/direct.tsx", directDialogContent);
  fixture(
    "apps/lab/src/components/workflow.tsx",
    'import { Dialog } from "@repo/ui/components/dialog"; import { LabDialogContent } from "./dialog-focus.tsx"; export { Dialog, LabDialogContent };',
  );

  const labGuards = `
    import { redirect, notFound } from "@tanstack/react-router";
    declare const option: string | undefined;
    declare const user: { blocked: boolean } | null;
    export const fallback = option || "default";
    export const blocked = user && user.blocked;
    export function guard(s: string) { if (s !== null) return s; }
    export const noop = () => {};
    export async function hook() { return 1; }
    export function go() { throw redirect({ href: "/" }); }
    export function missing() { throw notFound(); }
    export function wrong() { throw "bad"; }
  `;
  fixture("apps/lab/src/guards.ts", labGuards, ["prefer-optional-chain", "only-throw-error"]);
  fixture("apps/web/guards.ts", labGuards, [
    "no-unnecessary-condition",
    "prefer-nullish-coalescing",
    "prefer-optional-chain",
    "no-empty-function",
    "require-await",
    "only-throw-error",
    "only-throw-error",
    "only-throw-error",
  ]);
  const labTests = `
    declare const data: any;
    declare function accept(n: number): void;
    accept(data);
    export const unsafe = data.field;
    data();
    export function leak(): string { return data; }
    export async function read() { return await 1; }
    export const first = [1].filter(n => n > 0)[0];
    export const starts = /^x/.test("xyz");
    export const match = "xyz".match(/y/);
    Promise.resolve();
    [1].forEach(async (x) => { await Promise.resolve(x); });
  `;
  const labPromiseRules = ["no-explicit-any", "no-floating-promises", "no-misused-promises"];
  const strictTestRules = [
    ...labPromiseRules,
    "no-unsafe-argument",
    "no-unsafe-assignment",
    "no-unsafe-member-access",
    "no-unsafe-call",
    "no-unsafe-return",
    "await-thenable",
    "prefer-find",
    "prefer-string-starts-ends-with",
    "prefer-regexp-exec",
  ];
  fixture("apps/lab/src/guards.test.ts", labTests, labPromiseRules);
  fixture("apps/lab/e2e/browser.spec.ts", labTests, labPromiseRules);
  fixture("apps/lab/src/testing/helper.ts", labTests, labPromiseRules);
  fixture("apps/lab/src/live.ts", labTests, strictTestRules);
  fixture("apps/web/live.test.ts", labTests, strictTestRules);
  fixture("packages/api/method.ts", method, ["unbound-method"]);
  fixture("packages/api/method.test.ts", method);
  fixture(
    "packages/api/unused.ts",
    "// oxlint-disable-next-line no-debugger\nexport const n = 1;",
    ["warn:unused-directive"],
  );
  fixture("packages/api/skipped.config.ts", "debugger;");
  fixture(
    "packages/api/types.ts",
    'import { Service } from "../../apps/backend/src/service"; export type S = Service;',
    ["warn:consistent-type-imports"],
  );
  fixture(
    "packages/api/specifier.ts",
    'import { type Service } from "../../apps/backend/src/service"; export type S = Service;',
    ["consistent-type-specifier-style"],
  );
  fixture(
    "packages/api/attributes.tsx",
    "declare function Button(props: { onClick: () => void }): never; export const view = <Button onClick={async () => { await Promise.resolve(); }} />;",
  );
  fixture("apps/backend/src/service.ts", "export class Service { value = 1; }");
  fixture("apps/backend/src/controller.ts", injection);
  fixture("apps/backend/src/controller.spec.ts", method);
  for (const file of ["src/service.spec.ts", "test/setup.ts", "scripts/seed.ts"]) {
    fixture(
      `apps/backend/${file}`,
      'import { Service } from "../src/service"; export type S = Service;',
      ["warn:consistent-type-imports"],
    );
  }
  fixture(
    "apps/backend/src/warnings.ts",
    "declare function save(n: number): Promise<void>; declare const value: any; save(value);",
    ["warn:no-floating-promises", "warn:no-unsafe-argument"],
  );
  fixture("apps/web/env.ts", "export const env = process.env;");
  fixture(
    "apps/web/access.ts",
    'import { env } from "process"; declare const process: { env: object }; export const pair = [env, process.env];',
    ["no-restricted-imports", "no-restricted-properties"],
  );
  fixture("apps/web/components/cms/example.ts", condition);
  fixture("packages/cms/example.ts", condition);
  fixture("packages/mcp/bad.ts", 'import "backend"; import "../../apps/backend/src/service";', [
    "no-restricted-imports",
    "no-restricted-imports",
  ]);
  fixture(
    "apps/mobile/src/features/auth/private.ts",
    'import "~/features/home/screens/start"; import "~/features/home/components/card";',
    ["no-restricted-imports", "no-restricted-imports"],
  );
  fixture(
    "apps/mobile/src/features/auth/own.ts",
    'import "~/features/auth/screens/start"; import "~/features/auth/components/card"; import "~/features/home/hooks/user";',
  );
  fixture("apps/mobile/src/shared/bad.ts", 'import "~/features/home/hooks/user";', [
    "no-restricted-imports",
  ]);
  fixture("apps/mobile/src/shared/composition/wire.ts", 'import "~/features/home/hooks/user";');
  fixture("apps/mobile/src/shared/wire.test.ts", 'import "~/features/home/hooks/user";');
  fixture("apps/mobile/src/features/home/types.ts", typed, [
    "warn:no-unused-vars",
    "no-non-null-assertion",
    "no-misused-promises",
  ]);
  for (const dir of ["apps/web", "apps/status", "apps/lab", "packages/ui/src"]) {
    fixture(dir + "/theme.tsx", theme, ["tokens", "tokens", "tokens"]);
  }
  fixture("packages/ui/src/scoped.tsx", "export const value: any = 1; Promise.resolve();");
  fixture(
    "apps/web/conditional.tsx",
    'import { useState } from "react"; export function Page({show}: {show:boolean}) { if(show) useState(0); return null; }',
    ["rules-of-hooks"],
  );
  fixture(
    "apps/web/deps.tsx",
    'import { useEffect } from "react"; export function Page({n}: {n:number}) { useEffect(() => console.log(n), []); return null; }',
    ["warn:exhaustive-deps"],
  );
  for (const dir of [
    "apps/web",
    "apps/docs",
    "apps/status",
    "apps/mobile/src",
    "apps/lab",
    "packages/ui/src",
  ]) {
    fixture(dir + "/effects.tsx", effects, ["set-state-in-effect", "no-deriving-state-in-effects"]);
  }
  for (const dir of ["apps/web", "apps/docs", "apps/status"]) {
    fixture(
      dir + "/page.tsx",
      'export const view = <><img src="/a.png" /><script src="/a.js" /></>;',
      ["warn:no-img-element", "no-sync-scripts"],
    );
  }

  for (const dir of ["apps/web/app", "apps/docs/app/guide"]) {
    for (const name of ["opengraph-image", "twitter-image", "icon"]) {
      fixture(`${dir}/${name}.tsx`, 'export const logo = <img src="/logo.png" />;');
    }
    fixture(`${dir}/page.tsx`, 'export const logo = <img src="/logo.png" />;', [
      "warn:no-img-element",
    ]);
  }

  const diagnostics = lint(".");
  const actual = new Map();
  for (const { filename, severity, code, message } of diagnostics) {
    const name =
      code?.match(/\(([^)]+)\)$/)?.[1] ??
      (message.startsWith("Unused") ? "unused-directive" : message);
    const rules = actual.get(filename) ?? [];
    rules.push((severity === "warning" ? "warn:" : "") + name);
    actual.set(filename, rules);
  }
  for (const [file, expected] of files) {
    assert.deepEqual((actual.get(file) ?? []).sort(), expected.sort(), file);
    actual.delete(file);
  }
  assert.equal(actual.size, 0, JSON.stringify([...actual]));
  assert.deepEqual(lint("--fix", "apps/backend/src/controller.ts"), []);
  assert.equal(readFileSync(join(root, "apps/backend/src/controller.ts"), "utf8"), injection);
  console.log(`Verified ${files.size} fixtures and the NestJS fix pass.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
