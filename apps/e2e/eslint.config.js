import baseConfig from "@repo/eslint-config/base";

/** @type {import("eslint").Linter.Config} */
export default [
  { ignores: ["playwright-report/**", "test-results/**"] },
  ...baseConfig,
  {
    // A simulator written from the platform's own driver only proves the driver agrees with itself.
    files: ["serial-bench/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@repo/iot", "@repo/iot/*"],
              message: "Simulated instruments follow their firmware, not the platform's drivers.",
            },
          ],
        },
      ],
    },
  },
];
