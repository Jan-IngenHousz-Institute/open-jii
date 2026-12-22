import { describe, expect, it } from "vitest";

import { readTheme, renderCss, renderTypeScript } from "../../../scripts/generate-theme.mjs";

// White, black and pure red have exact hex values, so a wrong mode or a wrong name shows.
const themeCss = `
:root {
  --page: oklch(1 0 0);
  --page-text: oklch(0 0 0);
  --alias: var(--page-text);
  --radius: 0.5rem;
  --font-sans: var(--font-inter), Inter, sans-serif;
  --font-mono: var(--font-jetbrains-mono), "JetBrains Mono", monospace;
  --shadow-sm: none;
}
.dark {
  --page: oklch(0 0 0);
  --page-text: oklch(0.62796 0.25768 29.2339);
  --alias: var(--page-text);
  --radius: 0.5rem;
  --font-sans: var(--font-inter), Inter, sans-serif;
  --font-mono: var(--font-jetbrains-mono), "JetBrains Mono", monospace;
}
@theme inline {
  --color-page: var(--page);
  --color-page-text: var(--page-text);
  --color-alias: var(--alias);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-lg: var(--radius);
}
`;

describe("generate-theme", () => {
  const theme = readTheme(themeCss);

  it("writes each colour under its name in its mode for NativeWind", () => {
    const [light, dark] = renderCss(theme).split("@media (prefers-color-scheme: dark)");

    expect(light).toContain("--page: #ffffff;\n  --page-text: #000000;\n  --alias: #000000;");
    expect(dark).toContain("--page: #000000;\n    --page-text: #ff0000;\n    --alias: #ff0000;");
  });

  it("writes each colour under its name in its mode for TypeScript", () => {
    const [light, dark] = renderTypeScript(theme).split("  dark: {");

    expect(light).toContain('page: "#ffffff",\n    pageText: "#000000",\n    alias: "#000000",');
    expect(dark).toContain('page: "#000000",\n    pageText: "#ff0000",\n    alias: "#ff0000",');
  });

  it("writes radii in px and fonts as face names", () => {
    expect(renderCss(theme)).toContain("--radius-sm: 4px;\n  --radius-lg: 8px;");
    expect(renderCss(theme)).toContain('--font-bold: "Inter-Bold";');
    expect(renderTypeScript(theme)).toContain('mono: "JetBrainsMono-Regular"');
  });
});
