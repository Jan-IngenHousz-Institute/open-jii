import React, { useState } from "react";
import { Image, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { cropOpacity, cropPair } from "~/features/home/day";

import { CROP_TOP, crops } from "../../../../assets/day/day-pictures";
import type { DaySun } from "./day-picture";

const stages = crops.map(({ stage }) => stage);

interface CropProps {
  index: number;
  sun: SharedValue<DaySun>;
  /** The decoded pictures. */
  ready: number[];
  opening: boolean;
  onLoad: (index: number) => void;
}

function Crop({ index, sun, ready, opening, onLoad }: CropProps) {
  const style = useAnimatedStyle(() => {
    const { stage, done } = sun.value;
    const own = cropOpacity(index, cropPair(stages, stage), ready);
    if (!opening) return { opacity: own };
    // The dawn field stays below until the real one has come up over it.
    return { opacity: index === 0 ? 1 : own * done };
  });
  return (
    <Animated.View className="absolute inset-0" style={style}>
      <Image
        source={crops[index].source}
        onLoad={() => onLoad(index)}
        accessible={false}
        style={{ width: "100%", height: "100%" }}
        resizeMode="stretch"
        fadeDuration={0}
      />
    </Animated.View>
  );
}

interface DayCropsProps {
  sun: SharedValue<DaySun>;
  /** The stage React knows about: the picture to load. */
  stage: number;
  /** Also loads the neighbours, for a sun that is being dragged. */
  ahead: boolean;
  opening: boolean;
}

/** Two pictures at rest, four while dragging, and the last one shown until the next is decoded. */
export function DayCrops({ sun, stage, ahead, opening }: DayCropsProps) {
  const { first } = cropPair(stages, stage);
  const [ready, setReady] = useState<number[]>([]);
  const [held, setHeld] = useState(first);
  if (held !== first && ready.includes(first)) setHeld(first);

  const wanted = new Set([held, first, first + 1]);
  if (opening) wanted.add(0);
  if (ahead) wanted.add(first - 1).add(first + 2);
  const shown = crops.map((_, index) => index).filter((index) => wanted.has(index));
  const stillReady = ready.filter((index) => wanted.has(index));
  if (stillReady.length !== ready.length) setReady(stillReady);

  const onLoad = (index: number) =>
    setReady((old) => (old.includes(index) ? old : [...old, index]));
  return (
    <>
      {/* A sky without a field ends in a hard line, so the first field brings the picture. */}
      {ready.length === 0 && <View className="bg-brand-chrome absolute inset-0" />}
      <View className="absolute inset-x-0 bottom-0" style={{ height: `${100 * (1 - CROP_TOP)}%` }}>
        {shown.map((index) => (
          <Crop key={index} {...{ index, sun, ready, opening, onLoad }} />
        ))}
      </View>
    </>
  );
}
