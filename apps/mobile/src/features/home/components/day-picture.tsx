import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Image, StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { withAlpha } from "~/shared/theme/with-alpha";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import {
  SKY_END,
  clouds,
  nightShade,
  sky,
  sun as sunColors,
} from "../../../../assets/day/day-pictures";
import { DayBottomEdge } from "./day-bottom-edge";
import { DayCrops } from "./day-crops";

/** Everything the picture needs for one frame. */
export interface DaySun {
  x: number;
  y: number;
  /** Where the sun is between the left and the right edge, 0 to 1. */
  at: number;
  /** The highest point of the curve. */
  peak: number;
  low: number;
  day: number;
  light: number;
  warmth: number;
  stage: number;
  /** 1 when the move to the real sun is over. */
  done: number;
}

const GLOW = 90;

function SunDisc({ tint }: { tint: keyof typeof sunColors }) {
  const { disc, core, glow } = sunColors[tint];
  return (
    <Svg width={2 * GLOW} height={2 * GLOW}>
      <Defs>
        <RadialGradient id="glow">
          <Stop offset="0.08" stopColor={core} />
          <Stop offset="0.16" stopColor={glow} />
          <Stop offset="0.68" stopColor={glow} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={GLOW} cy={GLOW} r={GLOW} fill="url(#glow)" opacity={0.75} />
      <Circle cx={GLOW} cy={GLOW} r={15} fill={disc} />
    </Svg>
  );
}

interface DayPictureProps {
  height: number;
  sun: SharedValue<DaySun>;
  /** The dashed line of the sun, behind the plants. */
  curve: React.ReactNode;
  stage: number;
  ahead: boolean;
  opening: boolean;
  /** Clouds that shift a little with the sun. */
  drift: boolean;
}

/**
 * Sky, sun and field, from back to front. Only opacity and position change while the sun moves, and
 * nothing is drawn where the plants hide it: filling the screen is the slow part on a phone.
 */
export function DayPicture({ height, sun, curve, stage, ahead, opening, drift }: DayPictureProps) {
  const { scheme, brandChrome: ink } = useThemeColors();
  // A sky that lies under a closed one is not drawn at all.
  const dark = useAnimatedStyle(() => ({
    opacity: sun.value.day < 1 && sun.value.low < 1 ? 1 : 0,
  }));
  const low = useAnimatedStyle(() => ({ opacity: sun.value.day < 1 ? sun.value.low : 0 }));
  const day = useAnimatedStyle(() => ({ opacity: sun.value.day }));
  const cloudy = useAnimatedStyle(() => ({
    opacity: 0.1 + 0.42 * sun.value.light,
    transform: [{ translateX: drift ? (sun.value.at - 0.5) * 36 : 0 }],
  }));
  const disc = useAnimatedStyle(() => ({
    transform: [{ translateX: sun.value.x - GLOW }, { translateY: sun.value.y - GLOW }],
  }));
  const high = useAnimatedStyle(() => ({ opacity: 1 - sun.value.warmth }));
  const warm = useAnimatedStyle(() => ({ opacity: sun.value.warmth }));
  const night = useAnimatedStyle(() => ({ opacity: 0.66 * (1 - sun.value.light) }));
  const fill = StyleSheet.absoluteFill;
  const sheet = { height };
  return (
    <View pointerEvents="none" style={fill}>
      <View className="overflow-hidden" style={{ height: height * SKY_END }}>
        <Animated.View className="absolute inset-x-0 top-0" style={[sheet, dark]}>
          <LinearGradient style={sheet} {...sky.night} />
        </Animated.View>
        <Animated.View className="absolute inset-x-0 top-0" style={[sheet, low]}>
          <LinearGradient style={sheet} {...sky.low} />
        </Animated.View>
        <Animated.View className="absolute inset-x-0 top-0" style={[sheet, day]}>
          <LinearGradient style={sheet} {...sky.day[scheme]} />
        </Animated.View>
        <Animated.View className="absolute inset-y-0 -left-[18px] -right-[18px]" style={cloudy}>
          <Image
            source={clouds}
            accessible={false}
            style={{ width: "100%", height: "100%" }}
            resizeMode="stretch"
            fadeDuration={0}
          />
        </Animated.View>
        <LinearGradient
          style={{ position: "absolute", left: 0, right: 0, height: height * 0.44 }}
          colors={[ink, withAlpha(ink, 0.12), withAlpha(ink, 0)]}
          locations={[0, 0.5, 1]}
        />
        {curve}
        <Animated.View className="absolute" style={disc}>
          <Animated.View style={high}>
            <SunDisc tint="high" />
          </Animated.View>
          <Animated.View className="absolute" style={warm}>
            <SunDisc tint="low" />
          </Animated.View>
        </Animated.View>
      </View>
      <DayCrops {...{ sun, stage, ahead, opening }} />
      <Animated.View style={[fill, night]}>
        <LinearGradient style={fill} {...nightShade} />
      </Animated.View>
      <LinearGradient
        style={{ position: "absolute", left: 0, right: 0, height: 44 }}
        colors={[ink, withAlpha(ink, 0)]}
      />
      <DayBottomEdge height={height} />
    </View>
  );
}
