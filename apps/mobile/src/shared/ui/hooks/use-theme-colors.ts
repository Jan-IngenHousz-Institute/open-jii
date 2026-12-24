import { useColorScheme } from "nativewind";
import { themeColors } from "~/shared/theme/tokens.generated";

export type ThemeColorScheme = "light" | "dark";

/**
 * The theme colors of the active scheme, as values. Use this only where
 * `className` cannot reach: icon props, navigator options and native views.
 * Everywhere else, use the color classes, which follow the scheme by themselves.
 */
export function useThemeColors() {
  const { colorScheme } = useColorScheme();
  const scheme: ThemeColorScheme = colorScheme === "dark" ? "dark" : "light";
  return { scheme, ...themeColors[scheme] };
}
