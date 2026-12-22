import React, { memo, useMemo } from "react";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

// At most 64 samples, including gaps. Each run has its own baseline so
// neither the stroke nor its shading bridges a missing observation.
export function tracePaths(values: readonly (number | null)[]) {
  const valid = values.filter((x): x is number => x !== null && Number.isFinite(x));
  const low = Math.min(...valid);
  const high = Math.max(...valid);
  let stroke = "";
  let area = "";
  let segment = "";
  let start = "";
  let end = "";
  function close() {
    if (!segment) return;
    stroke += start === end ? segment + "h0.1" : segment;
    area += segment + "V44H" + start + "Z";
    segment = "";
  }
  values.forEach((value, i) => {
    if (value === null || !Number.isFinite(value)) {
      close();
      return;
    }
    const x = (1 + (134 * i) / Math.max(1, values.length - 1)).toFixed(1);
    const y = high === low ? 22 : 40 - (37 * (value - low)) / (high - low);
    if (!segment) start = x;
    end = x;
    segment += (segment ? "L" : "M") + x + " " + y.toFixed(1);
  });
  close();
  return { stroke, area };
}

export const ReadingCurve = memo(function ReadingCurve({ values }: { values: (number | null)[] }) {
  const { primary } = useThemeColors();
  const { stroke, area } = useMemo(() => tracePaths(values), [values]);
  return (
    <Svg
      width="100%"
      height={44}
      viewBox="0 0 136 44"
      preserveAspectRatio="none"
      accessible={false}
    >
      <Defs>
        <LinearGradient id="wash" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor={primary} stopOpacity={0.29} />
          <Stop offset="100%" stopColor={primary} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Path d={area} fill="url(#wash)" />
      <Path
        d={stroke}
        stroke={primary}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
});
