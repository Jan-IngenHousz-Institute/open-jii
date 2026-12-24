import FontAwesome from "@expo/vector-icons/FontAwesome";
import { useFonts } from "expo-font";
import { useEffect } from "react";
import { createLogger } from "~/shared/observability/logger";
import { fontFiles } from "~/shared/theme/fonts";

const log = createLogger("app-fonts");

/** True once the fonts are settled. A font that fails to load leaves the system font, not a locked app. */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts({ ...FontAwesome.font, ...fontFiles });

  useEffect(() => {
    if (error) {
      log.error("font load error", { err: error.message });
    }
  }, [error]);

  return loaded || error !== null;
}
