import React, { useMemo, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import Svg, { Circle, Line as SvgLine, Polyline, Text as SvgText } from "react-native-svg";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface PlotPoint {
  x: number;
  y: number;
}

interface ChartProps {
  name: string;
  /** A numeric series; nulls are gaps (a dropped sample), drawn as a break. */
  values: (number | null)[];
}

const CHART_HEIGHT = 200;
const PADDING = { top: 10, right: 6, bottom: 24, left: 42 };
const TICK_COUNT = 4;
const TICK_FONT_SIZE = 11;
const MAX_TICK_FONT_SCALE = 1.6;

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
  if (Math.abs(v) >= 100_000) return v.toExponential(1).replace("e+", "e");
  if (Number.isInteger(v)) return v.toString();
  return v.toPrecision(3);
}

export function Chart({ name, values }: ChartProps) {
  const { primary, border, mutedForeground } = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const fontScale = Math.min(useWindowDimensions().fontScale, MAX_TICK_FONT_SCALE);
  const [width, setWidth] = useState(0);

  const plot = useMemo(() => toPlot(values, width, fontScale), [values, width, fontScale]);

  return (
    <View className="gap-1.5">
      <Text className="text-foreground text-base font-semibold">{name}</Text>
      {plot ? (
        <View
          testID="chart-plot"
          style={{ height: CHART_HEIGHT }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {width > 0 ? (
            <Svg width={width} height={CHART_HEIGHT}>
              {plot.yTicks.map(({ y, label }, i) => (
                <React.Fragment key={i}>
                  <SvgLine
                    x1={plot.left}
                    y1={y}
                    x2={width - PADDING.right}
                    y2={y}
                    stroke={border}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={plot.left - 8}
                    y={y + 4 * fontScale}
                    fontSize={TICK_FONT_SIZE * fontScale}
                    fontFamily={themeFonts.sans}
                    fill={mutedForeground}
                    textAnchor="end"
                  >
                    {label}
                  </SvgText>
                </React.Fragment>
              ))}

              {plot.xTicks.map(({ x, label, anchor }) => (
                <SvgText
                  key={anchor}
                  x={x}
                  y={CHART_HEIGHT - 4}
                  fontSize={TICK_FONT_SIZE * fontScale}
                  fontFamily={themeFonts.sans}
                  fill={mutedForeground}
                  textAnchor={anchor}
                >
                  {label}
                </SvgText>
              ))}

              {plot.segments.map((segment, i) =>
                segment.length === 1 ? (
                  <Circle key={i} cx={segment[0].x} cy={segment[0].y} r={4} fill={primary} />
                ) : (
                  <Polyline
                    key={i}
                    points={segment.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="none"
                    stroke={primary}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ),
              )}
            </Svg>
          ) : null}
        </View>
      ) : (
        <Text className="text-muted-foreground text-base">
          {t("measurementFlow:result.chart.noData")}
        </Text>
      )}
    </View>
  );
}

function toPlot(values: ChartProps["values"], width: number, fontScale: number) {
  // Non-finite numbers (a macro dividing by zero) are gaps, not coordinates:
  // they would poison the axis bounds (NaN tick range, no labels).
  const series = values?.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null)) ?? [];
  const numbers = series.filter((v): v is number => v !== null);
  if (numbers.length === 0) return undefined;

  const minY = numbers.reduce((a, b) => Math.min(a, b));
  const maxY = numbers.reduce((a, b) => Math.max(a, b));
  const ticks = getTicks(minY, maxY, TICK_COUNT);
  const low = ticks[0];
  const high = ticks[ticks.length - 1];

  const left = PADDING.left * fontScale;
  const plotWidth = Math.max(0, width - left - PADDING.right);
  const plotHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom * fontScale;
  const toX = (i: number) =>
    left + (series.length === 1 ? plotWidth / 2 : (i / (series.length - 1)) * plotWidth);
  const toY = (v: number) => PADDING.top + (1 - (v - low) / (high - low)) * plotHeight;

  // Consecutive non-null runs, so a gap breaks the line instead of dipping
  // to zero. A run of one renders as a dot.
  const segments: PlotPoint[][] = [];
  let current: PlotPoint[] = [];
  series.forEach((v, i) => {
    if (v === null) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else {
      current.push({ x: toX(i), y: toY(v) });
    }
  });
  if (current.length > 0) segments.push(current);

  const last = series.length - 1;
  const middle = Math.floor(series.length / 2);
  const xTicks = [
    { index: 0, anchor: "start" as const },
    ...(middle > 0 && middle < last ? [{ index: middle, anchor: "middle" as const }] : []),
    { index: last, anchor: "end" as const },
  ];

  return {
    left,
    segments,
    yTicks: ticks.map((tick) => ({ y: toY(tick), label: formatTick(tick) })),
    xTicks:
      last > 0
        ? xTicks.map(({ index, anchor }) => ({ x: toX(index), label: `${index + 1}`, anchor }))
        : [],
  };
}
