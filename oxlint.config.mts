import { readdirSync } from "node:fs";
import type { OxlintOverride } from "oxlint";
import { defineConfig } from "oxlint";

const features = readdirSync(new URL("./apps/mobile/src/features/", import.meta.url), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

export default defineConfig({
  plugins: ["typescript", "react", "nextjs", "import"],
  categories: {
    correctness: "off",
  },
  options: {
    typeAware: true,
    reportUnusedDisableDirectives: "warn",
  },
  ignorePatterns: [
    "**/*.config.*",
    "**/next-env.d.ts",
    "**/.next/**",
    "**/.releaserc.js",
    "apps/backend/**/*.mts",
    "apps/web/**/env.ts",
    "apps/macro-sandbox/**/*.js",
    "apps/macro-sandbox/**/*.mjs",
    "apps/macro-sandbox/test/scripts/**",
    "apps/macro-sandbox/test/data/**",
    "apps/docs/.source/**",
    "apps/e2e/playwright-report/**",
    "apps/e2e/test-results/**",
    "apps/lab/src/routeTree.gen.ts",
    "apps/lab/playwright-report/**",
    "apps/lab/test-results/**",
    "packages/api/scripts/**",
    "packages/cms/**/__generated/**",
    "packages/database/scripts/**",
    "packages/ui/src/**/*.ts",
    "**/dist/**",
    "**/node_modules/**",
    "**/.turbo/**",
    "**/coverage/**",
    "**/out/**",
    "**/.expo/**",
    "apps/mobile/expo-plugins/**",
  ],
  jsPlugins: ["./tooling/oxlint/theme-tokens.mjs"],
  overrides: [
    {
      files: ["**/*.{js,ts,tsx}"],
      excludeFiles: ["packages/ui/src/**"],
      rules: {
        "for-direction": "error",
        "no-async-promise-executor": "error",
        "no-case-declarations": "error",
        "no-compare-neg-zero": "error",
        "no-cond-assign": "error",
        "no-constant-binary-expression": "error",
        "no-constant-condition": "error",
        "no-control-regex": "error",
        "no-debugger": "error",
        "no-delete-var": "error",
        "no-dupe-else-if": "error",
        "no-duplicate-case": "error",
        "no-empty": "error",
        "no-empty-character-class": "error",
        "no-empty-pattern": "error",
        "no-empty-static-block": "error",
        "no-ex-assign": "error",
        "no-extra-boolean-cast": "error",
        "no-fallthrough": "error",
        "no-global-assign": "error",
        "no-invalid-regexp": "error",
        "no-irregular-whitespace": "error",
        "no-loss-of-precision": "error",
        "no-misleading-character-class": "error",
        "no-nonoctal-decimal-escape": "error",
        "no-prototype-builtins": "error",
        "no-regex-spaces": "error",
        "no-self-assign": "error",
        "no-shadow-restricted-names": "error",
        "no-sparse-arrays": "error",
        "no-unsafe-finally": "error",
        "no-unsafe-optional-chaining": "error",
        "no-unused-labels": "error",
        "no-unused-private-class-members": "error",
        "no-useless-backreference": "error",
        "no-useless-catch": "error",
        "no-useless-escape": "error",
        "require-yield": "error",
        "use-isnan": "error",
        "valid-typeof": "error",
        "no-var": "error",
        "prefer-const": "error",
        "prefer-rest-params": "error",
        "prefer-spread": "error",
        "typescript/ban-ts-comment": "error",
        "no-array-constructor": "error",
        "typescript/no-duplicate-enum-values": "error",
        "typescript/no-empty-object-type": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-extra-non-null-assertion": "error",
        "typescript/no-misused-new": "error",
        "typescript/no-namespace": "error",
        "typescript/no-non-null-asserted-optional-chain": "error",
        "typescript/no-require-imports": "error",
        "typescript/no-this-alias": "error",
        "typescript/no-unnecessary-type-constraint": "error",
        "typescript/no-unsafe-declaration-merging": "error",
        "typescript/no-unsafe-function-type": "error",
        "no-unused-expressions": "error",
        "no-unused-vars": [
          "error",
          {
            argsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
          },
        ],
        "typescript/no-wrapper-object-types": "error",
        "typescript/prefer-as-const": "error",
        "typescript/prefer-namespace-keyword": "error",
        "typescript/triple-slash-reference": "error",
        "typescript/await-thenable": "error",
        "typescript/no-array-delete": "error",
        "typescript/no-base-to-string": "error",
        "typescript/no-duplicate-type-constituents": "error",
        "typescript/no-floating-promises": "error",
        "typescript/no-for-in-array": "error",
        "typescript/no-implied-eval": "error",
        "typescript/no-misused-promises": [
          "error",
          {
            checksVoidReturn: {
              attributes: false,
            },
          },
        ],
        "typescript/no-redundant-type-constituents": "error",
        "typescript/no-unnecessary-type-assertion": "error",
        "typescript/no-unsafe-argument": "error",
        "typescript/no-unsafe-assignment": "error",
        "typescript/no-unsafe-call": "error",
        "typescript/no-unsafe-enum-comparison": "error",
        "typescript/no-unsafe-member-access": "error",
        "typescript/no-unsafe-return": "error",
        "typescript/no-unsafe-unary-minus": "error",
        "typescript/only-throw-error": "error",
        "typescript/prefer-promise-reject-errors": "error",
        "typescript/require-await": "error",
        "typescript/restrict-plus-operands": "error",
        "typescript/restrict-template-expressions": "error",
        "typescript/unbound-method": "error",
        "typescript/adjacent-overload-signatures": "error",
        "typescript/array-type": "error",
        "typescript/ban-tslint-comment": "error",
        "typescript/class-literal-property-style": "error",
        "typescript/consistent-generic-constructors": "error",
        "typescript/consistent-indexed-object-style": "error",
        "typescript/consistent-type-assertions": "error",
        "typescript/consistent-type-definitions": "error",
        "typescript/dot-notation": "error",
        "typescript/no-confusing-non-null-assertion": "error",
        "no-empty-function": "error",
        "typescript/no-inferrable-types": "error",
        "typescript/non-nullable-type-assertion-style": "error",
        "typescript/prefer-find": "error",
        "typescript/prefer-for-of": "error",
        "typescript/prefer-function-type": "error",
        "typescript/prefer-includes": "error",
        "typescript/prefer-nullish-coalescing": "error",
        "typescript/prefer-optional-chain": "error",
        "typescript/prefer-regexp-exec": "error",
        "typescript/prefer-string-starts-ends-with": "error",
        "typescript/consistent-type-imports": [
          "warn",
          {
            prefer: "type-imports",
            fixStyle: "separate-type-imports",
          },
        ],
        "typescript/no-unnecessary-condition": [
          "error",
          {
            allowConstantLoopConditions: true,
          },
        ],
        "typescript/no-non-null-assertion": "error",
        "import/consistent-type-specifier-style": ["error", "prefer-top-level"],
      },
    },
    {
      files: ["**/*.{test,spec}.{ts,tsx}"],
      rules: {
        "typescript/unbound-method": "off",
      },
    },
    {
      files: ["apps/lab/**/*.{ts,tsx}"],
      excludeFiles: ["apps/lab/src/components/dialog-focus.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            name: "@repo/ui/components/dialog",
            importNames: ["DialogContent"],
            message: "Use LabDialogContent from dialog-focus.tsx to restore keyboard focus.",
          },
        ],
      },
    },
    {
      files: ["apps/lab/**/*.{ts,tsx}"],
      rules: {
        // Keep guards on empty queries and indexed reads. noUncheckedIndexedAccess found 2,209 errors.
        "typescript/no-unnecessary-condition": "off",
        // An empty string must still select the fallback.
        "typescript/prefer-nullish-coalescing": [
          "error",
          {
            ignorePrimitives: { string: true, boolean: true },
            ignoreConditionalTests: true,
            ignoreMixedLogicalExpressions: true,
          },
        ],
        // Router control flow throws typed redirects and not-found results.
        "typescript/only-throw-error": [
          "error",
          {
            allow: [
              {
                from: "package",
                package: "@tanstack/router-core",
                name: ["Redirect", "NotFoundError"],
              },
            ],
          },
        ],
        // Disabled workers and test doubles deliberately return no-op callbacks.
        "no-empty-function": "off",
        // Async adapters, hooks and mocks must reject on failure, even without an await.
        "typescript/require-await": "off",
      },
    },
    {
      files: ["apps/lab/**/*.{test,spec}.{ts,tsx}", "apps/lab/src/testing/**"],
      rules: {
        // These assertions exercise raw JSON responses and intentionally malformed fixtures.
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-return": "off",
        // Test doubles may return a synchronous value instead of the real promise.
        "typescript/await-thenable": "off",
        // Preserve the fixture's filter, pattern and capture semantics.
        "typescript/prefer-find": "off",
        "typescript/prefer-string-starts-ends-with": "off",
        "typescript/prefer-regexp-exec": "off",
      },
    },
    {
      files: ["apps/backend/**"],
      rules: {
        "typescript/no-explicit-any": "off",
        "typescript/no-floating-promises": "warn",
        "typescript/no-unsafe-argument": "warn",
      },
    },
    {
      files: ["apps/backend/**"],
      excludeFiles: [
        "apps/backend/**/*.spec.ts",
        "apps/backend/test/**",
        "apps/backend/scripts/**",
      ],
      rules: {
        // Nest injects constructor classes through emitted runtime metadata.
        "typescript/consistent-type-imports": "off",
      },
    },
    {
      files: ["apps/web/components/cms/**", "packages/cms/**"],
      rules: {
        "typescript/no-unnecessary-condition": "off",
      },
    },
    {
      files: ["apps/{web,status,docs,mobile,lab}/**/*.{ts,tsx}"],
      rules: {
        "react/rules-of-hooks": "error",
        "react/exhaustive-deps": "warn",
        "react/set-state-in-effect": "error",
        "react/no-deriving-state-in-effects": "error",
      },
    },
    {
      files: ["apps/{web,status,docs}/**/*.{ts,tsx}"],
      rules: {
        "nextjs/google-font-display": "warn",
        "nextjs/google-font-preconnect": "warn",
        "nextjs/next-script-for-ga": "warn",
        "nextjs/no-async-client-component": "warn",
        "nextjs/no-before-interactive-script-outside-document": "warn",
        "nextjs/no-css-tags": "warn",
        "nextjs/no-head-element": "warn",
        "nextjs/no-html-link-for-pages": "error",
        "nextjs/no-img-element": "warn",
        "nextjs/no-page-custom-font": "warn",
        "nextjs/no-styled-jsx-in-document": "warn",
        "nextjs/no-sync-scripts": "error",
        "nextjs/no-title-in-document-head": "warn",
        "nextjs/no-typos": "warn",
        "nextjs/no-unwanted-polyfillio": "warn",
        "nextjs/inline-script-id": "error",
        "nextjs/no-assign-module-variable": "error",
        "nextjs/no-document-import-in-page": "error",
        "nextjs/no-head-import-in-document": "error",
        "nextjs/no-script-component-in-head": "error",
      },
    },
    {
      files: ["apps/{web,docs}/app/**/{opengraph-image,twitter-image,icon}.*"],
      rules: {
        "nextjs/no-img-element": "off",
      },
    },
    {
      files: ["apps/{web,status,lab}/**/*.tsx", "packages/ui/src/**/*.tsx"],
      rules: {
        "theme/tokens": "error",
      },
    },
    {
      files: ["packages/ui/src/**/*.tsx"],
      rules: {
        "react/exhaustive-deps": "warn",
        "react/set-state-in-effect": "error",
        "react/no-deriving-state-in-effects": "error",
      },
    },
    {
      files: ["apps/web/**"],
      rules: {
        "no-restricted-properties": [
          "error",
          {
            object: "process",
            property: "env",
            message: "Use `import { env } from '~/env'` instead to ensure validated types.",
          },
        ],
        "no-restricted-imports": [
          "error",
          {
            name: "process",
            importNames: ["env"],
            message: "Use `import { env } from '~/env'` instead to ensure validated types.",
          },
        ],
      },
    },
    {
      files: ["packages/mcp/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["backend", "backend/**", "**/apps/backend", "**/apps/backend/**"],
                message: "The tool registry must be usable without the backend.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["apps/mobile/**"],
      rules: {
        "typescript/no-explicit-any": "off",
        "no-unused-vars": [
          "warn",
          {
            argsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
          },
        ],
        "typescript/no-floating-promises": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-enum-comparison": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/unbound-method": "off",
        "typescript/consistent-type-imports": "off",
        "typescript/no-unnecessary-condition": "off",
      },
    },
    {
      files: ["apps/mobile/src/shared/**"],
      excludeFiles: ["apps/mobile/src/shared/composition/**", "apps/mobile/src/shared/**/*.test.*"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["~/features/**"],
                message: "Wire features from shared/composition instead.",
              },
            ],
          },
        ],
      },
    },
    ...features.map((feature): OxlintOverride => ({
      files: [`apps/mobile/src/features/${feature}/**`],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  "~/features/*/screens/**",
                  "~/features/*/components/**",
                  `!~/features/${feature}/screens/**`,
                  `!~/features/${feature}/components/**`,
                ],
                message:
                  "Another feature's screens and components are private. Use hooks, stores or services, or move shared UI to shared/ui.",
              },
            ],
          },
        ],
      },
    })),
  ],
});
