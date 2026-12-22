/* eslint-disable @typescript-eslint/no-require-imports */
import React from "react";
import { Image } from "react-native";

const LOGO = require("../../../../assets/openjii-logo-horizontal.png");
const GOLD_LOGO = require("../../../../assets/openjii-logo-gold.png");

// 1200x563, with clear space around the mark.
const ASPECT = 1200 / 563;
// 390x114, cut to the mark.
const GOLD_ASPECT = 390 / 114;
const GOLD_HEIGHT = 0.6;

interface OpenJiiLogoProps {
  /** Logo height in dp; width is derived from the intrinsic ratio. */
  height?: number;
  /** All gold, for use on the dark brand surface of a picture. */
  onPicture?: boolean;
}

export function OpenJiiLogo({ height = 28, onPicture }: OpenJiiLogoProps) {
  if (onPicture) {
    const markHeight = height * GOLD_HEIGHT;
    return (
      <Image
        source={GOLD_LOGO}
        style={{ height: markHeight, width: markHeight * GOLD_ASPECT }}
        resizeMode="contain"
        accessibilityLabel="openJII"
      />
    );
  }
  return <Image source={LOGO} style={{ height, width: height * ASPECT }} resizeMode="contain" />;
}
