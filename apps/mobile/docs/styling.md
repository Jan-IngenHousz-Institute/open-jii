# Mobile styling

The app is styled with **NativeWind 5** (`className`, Tailwind 4). It has the same theme as the web
platform. No color, corner or font is chosen here.

## Where a value comes from

`packages/theme/src/theme.css` is the only place a value is written. The phone cannot read that
file as it is: React Native has no `oklch()`, NativeWind switches modes with
`prefers-color-scheme` and not with a `.dark` class, and native components need plain strings. So
`scripts/generate-theme.mjs` copies it into two committed files:

| File                                   | Used by                                         |
| -------------------------------------- | ----------------------------------------------- |
| `src/shared/theme/theme.generated.css` | NativeWind classes, through `global.css`        |
| `src/shared/theme/tokens.generated.ts` | `useThemeColors()`, `themeRadius`, `themeFonts` |

After a change in `theme.css`, run `node apps/mobile/scripts/generate-theme.mjs` and commit both files. A
unit test and the `Mobile Styling Guard` job in CI fail while they are out of date. The command is not a
`package.json` script on purpose: those scripts are part of the native fingerprint, so adding one turns
the next release into a full build.

## Rules

- Class names mean what they mean on the web: `bg-card`, `text-muted-foreground`, `border-border`.
  Stock Tailwind colors do not exist, so `bg-gray-500` has no effect.
- Success is `status-active`, a warning is `status-stale`, an error is `destructive`, information is
  `status-published`. Charts use `chart-1` to `chart-5`.
- `brand-accent` (gold) belongs on the `brand-chrome` surface.
- Import `Text` and `TextInput` from `~/shared/ui/text`. The ones from `react-native` show the system
  font.
- A weight is a font file: `font-medium`, `font-semibold`, `font-bold`, and `font-mono` for codes and
  raw values. Never set `fontWeight`: Android then draws a fake bold on top of the file.
- Add `tabular-nums` to numbers that change or stand in a column.
- Never call `StyleSheet.create`, and never branch on the mode in JSX.

The ESLint guard in `tooling/eslint/theme-tokens-native.js` checks the colors and fonts. CI also
rejects `StyleSheet.create` and `isDark` ternaries.

## When a class cannot reach

Some components take a color or a font as a value: the native header and tab bar, icons, chart
lines, the page inside a `WebView`. Use the hook, which follows the current mode:

```tsx
const colors = useThemeColors();
<Stack
  screenOptions={{
    headerStyle: { backgroundColor: colors.card },
    headerTintColor: colors.foreground,
    headerTitleStyle: { fontFamily: themeFonts.semibold },
  }}
/>;
```

A logo that belongs to someone else keeps its own colors, with a lint exception that says whose logo
it is.

## Shared parts

A screen puts these together and does not style its own version of them.

| Need                             | Component                                     |
| -------------------------------- | --------------------------------------------- |
| A page of a tab, with its header | `shared/composition/tab-stack.tsx`            |
| A button                         | `shared/ui/Button.tsx`                        |
| A panel that slides up           | `shared/ui/sheet.tsx`                         |
| A question that needs an answer  | `showAlert()` in `shared/ui/AlertDialog.tsx`  |
| The fixed main action of a page  | `shared/ui/page-footer.tsx`                   |
| One step of a measurement        | `StepPage` and `StepTitle` in `step-page.tsx` |
| The device in a header           | `shared/composition/header-device-chip.tsx`   |
| The ways to a new experiment     | `shared/composition/join-card.tsx`            |

Text follows the system font size everywhere. Only the native header has a fixed height, so its text
stops at `HEADER_MAX_FONT_SCALE`, and `useNarrowHeader()` says when the device chip has to be compact.

## Pictures and motion

Home has the field and Recent has a strip of barley. Every other screen stays plain. Text on a picture
stands on `brand-chrome`, in both modes.

A measurement has no picture, because people do it with a leaf and an instrument in their hands. The
question starts right under the header and gets the space, answers and buttons are at least 56 px high,
and the main action (`size="lg"`) sits at the bottom, near the thumb. While the device measures, only
the timer and the line of the scheduled time move.

`useMotionLevel()` decides how much may move, and every effect asks it:

| Level    | When                                           | What moves                   |
| -------- | ---------------------------------------------- | ---------------------------- |
| `full`   | The default                                    | Everything                   |
| `simple` | 4 GB of memory or less                         | One layer, opacity and moves |
| `none`   | The person turned animations off in the system | Nothing, the end state shows |

An effect shows only what the app knows. The line under the timer appears only when the schedule of the
protocol is known and complete.
