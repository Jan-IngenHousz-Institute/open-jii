import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

/** Cursor and selection colours. Android draws its own teal for any that is not set. */
export function useInputAccent() {
  const { primary } = useThemeColors();
  return { cursorColor: primary, selectionHandleColor: primary, selectionColor: `${primary}55` };
}
