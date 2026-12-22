import { useWindowDimensions } from "react-native";
import { HEADER_MAX_FONT_SCALE } from "~/shared/ui/header-font-scale";

/** True when a header title and a full device chip do not fit next to each other. */
export function useNarrowHeader(): boolean {
  const { fontScale, width } = useWindowDimensions();
  return fontScale > HEADER_MAX_FONT_SCALE || width < 360;
}
