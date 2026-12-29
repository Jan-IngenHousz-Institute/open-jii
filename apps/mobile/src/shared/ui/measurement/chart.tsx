import React from "react";
import { View } from "react-native";
import Svg, { Circle, Line as SvgLine, Polyline, Text as SvgText } from "react-native-svg";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface ChartProps {
  name: string;
  /** A numeric series; nulls are gaps (a dropped sample), drawn as a break. */
  values: (number | null)[];
}

const CHART_WIDTH = 280;
const CHART_HEIGHT = 240;
const PADDING = { top: 12, right: 12, bottom: 28, left: 44 };
const TICK_COUNT = 5;

function niceNum(range: number, round: boolean): number {
  const exp = Math.floor(Math.log10(range));
  const frac = range / Math.pow(10, exp);
  let nice: number;
  if (round) {
    nice = frac < 1.5 ? 1 : frac < 3 ? 2 : frac < 7 ? 5 : 10;
  } else {
    nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  }
  return nice * Math.pow(10, exp);
}

function getTicks(min: number, max: number, count: number): number[] {
  if (min === max) {
    return [min - 1, min, min + 1];
  }
  const range = niceNum(max - min, false);
  const step = niceNum(range / (count - 1), true);
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step * 0.5; v += step) {
    ticks.push(parseFloat(v.toPrecision(10)));
  }
  return ticks;
}

function formatTick(v: number): string {
  if (Math.abs(v) >= 1000) return v.toExponential(1);
  if (Number.isInteger(v)) return v.toString();
  return v.toPrecision(3);
}

export function Chart({ name, values }: ChartProps) {
  const { primary, border, foreground } = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  // Non-finite numbers (a macro dividing by zero) are gaps, not coordinates:
  // they would poison the axis bounds (NaN tick range, no labels).
  const safeValues = values?.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
  const numbers = safeValues?.filter((v): v is number => v !== null) ?? [];
  if (!safeValues || numbers.length === 0) {
    return (
      <View className="border-border my-5 rounded-xl border px-5 py-5">
        <Text className="text-foreground mb-5 text-center text-xl font-bold">{name}</Text>
        <Text className="text-foreground mt-5 text-center text-base">
          {t("measurementFlow:result.chart.noData")}
        </Text>
      </View>
    );
  }

  const minY = Math.min(...numbers);
  const maxY = Math.max(...numbers);
  const yTicks = getTicks(minY, maxY, TICK_COUNT);
  const yMin = yTicks[0];
  const yMax = yTicks[yTicks.length - 1];

  const plotW = CHART_WIDTH - PADDING.left - PADDING.right;
  const plotH = CHART_HEIGHT - PADDING.top - PADDING.bottom;

  const toX = (i: number) =>
    PADDING.left + (safeValues.length === 1 ? plotW / 2 : (i / (safeValues.length - 1)) * plotW);
  const toY = (v: number) =>
    PADDING.top + (yMax === yMin ? plotH / 2 : (1 - (v - yMin) / (yMax - yMin)) * plotH);

  // Consecutive non-null runs, so a gap breaks the line instead of dipping
  // to zero. A run of one renders as a dot.
  const segments: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  safeValues.forEach((v, i) => {
    if (v === null) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else {
      current.push({ x: toX(i), y: toY(v) });
    }
  });
  if (current.length > 0) segments.push(current);

  const xLabelIndices = [0, Math.floor(safeValues.length / 2), safeValues.length - 1].filter(
    (v, i, a) => a.indexOf(v) === i,
  );

  return (
    <View className="border-border bg-card my-5 rounded-xl border px-5 py-5">
      <Text className="text-foreground mb-5 text-center text-xl font-bold">{name}</Text>

      <View className="bg-background h-[280px] items-center justify-center rounded-xl p-4">
        <Svg width={CHART_WIDTH} height={CHART_HEIGHT}>
          {yTicks.map((tick) => {
            const y = toY(tick);
            return (
              <React.Fragment key={`y-${tick}`}>
                <SvgLine
                  x1={PADDING.left}
                  y1={y}
                  x2={PADDING.left + plotW}
                  y2={y}
                  stroke={border}
                  strokeWidth={0.5}
                />
                <SvgText
                  x={PADDING.left - 6}
                  y={y + 3}
                  fontSize={9}
                  fill={foreground}
                  textAnchor="end"
                >
                  {formatTick(tick)}
                </SvgText>
              </React.Fragment>
            );
          })}

          {safeValues.length > 1 &&
            xLabelIndices.map((i) => (
              <SvgText
                key={`x-${i}`}
                x={toX(i)}
                y={CHART_HEIGHT - 4}
                fontSize={9}
                fill={foreground}
                textAnchor="middle"
              >
                {i + 1}
              </SvgText>
            ))}

          {segments.map((segment, i) =>
            segment.length === 1 ? (
              <Circle key={`seg-${i}`} cx={segment[0].x} cy={segment[0].y} r={4} fill={primary} />
            ) : (
              <Polyline
                key={`seg-${i}`}
                points={segment.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="none"
                stroke={primary}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ),
          )}
        </Svg>
      </View>
    </View>
  );
}
