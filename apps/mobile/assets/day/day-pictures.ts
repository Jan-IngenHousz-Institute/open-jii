/* eslint-disable @typescript-eslint/no-require-imports */
import type { ImageSourcePropType } from "react-native";

/** The part of the whole picture that the crops cover: from the highest awn down. */
export const CROP_TOP = 320 / 928;
/** From here down the plants hide everything behind them. */
export const SKY_END = 0.52;

/** The same field from morning to evening, with a see-through sky. `stage` is `dayStage` in `@repo/sun`. */
export const crops: { stage: number; source: ImageSourcePropType }[] = [
  { stage: 0.04, source: require("./crop-0800.webp") },
  { stage: 0.17, source: require("./crop-0930.webp") },
  { stage: 0.29, source: require("./crop-1100.webp") },
  { stage: 0.42, source: require("./crop-1230.webp") },
  { stage: 0.5, source: require("./crop-1330.webp") },
  { stage: 0.58, source: require("./crop-1430.webp") },
  { stage: 0.71, source: require("./crop-1600.webp") },
  { stage: 0.84, source: require("./crop-1730.webp") },
  { stage: 0.95, source: require("./crop-1830.webp") },
];

export const clouds: ImageSourcePropType = require("./clouds.webp");

/** Colours of the picture, not of the interface. Each sky ends at the horizon. */
export const sky = {
  night: { colors: ["#04110d", "#0a1c17", "#1a2b25"], locations: [0, 0.34, 0.54] },
  low: { colors: ["#12323a", "#4d6568", "#b99672", "#e0a873"], locations: [0, 0.24, 0.43, 0.54] },
  day: {
    light: {
      colors: ["#3f8ea3", "#83bccb", "#c6dfdf", "#eaf0e0"],
      locations: [0, 0.26, 0.46, 0.56],
    },
    dark: {
      colors: ["#2b6473", "#5f94a0", "#a9c4c0", "#d5dccb"],
      locations: [0, 0.26, 0.46, 0.56],
    },
  },
} as const;

export const nightShade = { colors: ["#030d0900", "#030d09"], locations: [0, 0.32] } as const;

export const sun = {
  high: { disc: "#fffef4", core: "#fffdf0", glow: "#fff3a6" },
  low: { disc: "#ffd9a0", core: "#fffdf0", glow: "#ffb566" },
} as const;
