# @repo/theme

The colours, fonts and radii of openJII. The web platform, the status page and the docs import them from here, and the components in `@repo/ui` use these tokens.

- `src/theme.css` holds every value, for light and dark mode, and turns each into a Tailwind utility. An app imports it after Tailwind: `@import "@repo/theme/theme.css";`.
- `src/fonts` declares the self-hosted fonts for Next.js. Import only what the app shows, because every import adds that font's files and CSS to the build: `@repo/theme/fonts/inter`, `@repo/theme/fonts/jetbrains-mono`. Put the font's `variable` on `<html>`, so `theme.css` can resolve `--font-sans` and `--font-mono`.

The package is read from source, so there is nothing to build. A Next.js app lists it in `transpilePackages`.

The comment at the top of `src/theme.css` explains how to swap the theme.
