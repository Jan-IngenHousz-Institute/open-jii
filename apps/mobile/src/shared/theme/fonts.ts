/* eslint-disable @typescript-eslint/no-require-imports */
import type { themeFonts } from "~/shared/theme/tokens.generated";

type FontFace = (typeof themeFonts)[keyof typeof themeFonts];

/** One static file per face that a `font-*` class can name. Loaded in src/app/_layout.tsx. */
export const fontFiles: Record<FontFace, number> = {
  "Inter-Regular": require("../../../assets/fonts/Inter-Regular.ttf"),
  "Inter-Medium": require("../../../assets/fonts/Inter-Medium.ttf"),
  "Inter-SemiBold": require("../../../assets/fonts/Inter-SemiBold.ttf"),
  "Inter-Bold": require("../../../assets/fonts/Inter-Bold.ttf"),
  "JetBrainsMono-Regular": require("../../../assets/fonts/JetBrainsMono-Regular.ttf"),
};
