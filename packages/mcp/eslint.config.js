import baseConfig from "@repo/eslint-config/base";

export default [
  { ignores: ["dist/**"] },
  ...baseConfig,
  {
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
];
