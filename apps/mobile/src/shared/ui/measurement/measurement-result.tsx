import { ChevronRight, MessageCircleMore } from "lucide-react-native";
import React, { useMemo } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import type { MacroMessageGroup, MacroOutput } from "~/shared/measurements/macro-output";
import { partitionMacroOutput } from "~/shared/measurements/partition-macro-output";
import { PythonRuntimeUnavailableError } from "~/shared/measurements/python-runtime-unavailable-error";
import { toReadingPreview } from "~/shared/measurements/reading-preview";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Chart } from "~/shared/ui/measurement/chart";
import { MacroFieldDisclosure, MacroFieldGrid } from "~/shared/ui/measurement/macro-field-grid";
import { MacroMessages } from "~/shared/ui/measurement/macro-messages";
import { Text } from "~/shared/ui/text";

interface MeasurementResultProps {
  /** The measurement the macro ran against; shown verbatim under Raw data. */
  rawMeasurement: any;
  /** Macro output, already computed by the caller (see useMacroOutputs). */
  outputs: MacroOutput[] | undefined;
  isLoading?: boolean;
  error?: Error | null;
  /** When set, shows a Comment row that calls this on press */
  onCommentPress?: () => void;
  /** `page` fills the result step, `sheet` fits a list of details. */
  size?: "page" | "sheet";
}

/**
 * Renders one macro run: its messages, then its first number and first curve,
 * which are the ones the lists show, then everything else it returned, with the
 * raw input folded away. Purely presentational, so the live flow and a stored
 * measurement's re-run show the same thing.
 */
export function MeasurementResult({
  rawMeasurement,
  outputs,
  isLoading = false,
  error,
  onCommentPress,
  size = "sheet",
}: MeasurementResultProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  const messageGroups: MacroMessageGroup[] =
    outputs
      ?.map((output) => output.messages)
      .filter((msg): msg is MacroMessageGroup => msg !== undefined) ?? [];

  return (
    <View className="gap-5">
      {messageGroups.length > 0 && <MacroMessages messages={messageGroups} />}

      <ProcessedResult outputs={outputs} isLoading={isLoading} error={error} size={size} />

      <View>
        {onCommentPress && (
          <Pressable
            accessibilityRole="button"
            className="border-border min-h-12 flex-row items-center gap-2 border-t py-2.5 active:opacity-70"
            onPress={onCommentPress}
          >
            <MessageCircleMore size={18} color={colors.primary} />
            <Text className="text-foreground flex-1 text-base font-medium">
              {t("measurementFlow:result.comment")}
            </Text>
            <ChevronRight size={18} color={colors.primary} />
          </Pressable>
        )}
        <MacroFieldDisclosure label={t("measurementFlow:result.tabRaw")}>
          <RawJson value={rawMeasurement} />
        </MacroFieldDisclosure>
      </View>
    </View>
  );
}

/** Mounted only while open: pretty-printing up to 150 KB would delay the page. */
function RawJson({ value }: { value: unknown }) {
  const json = useMemo(() => JSON.stringify(value, null, 2), [value]);
  return <Text className="text-foreground font-mono text-sm leading-5">{json}</Text>;
}

type ProcessedResultProps = Required<Pick<MeasurementResultProps, "size" | "isLoading">> &
  Pick<MeasurementResultProps, "outputs" | "error">;

function ProcessedResult({ outputs, isLoading, error, size }: ProcessedResultProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const fields = useMemo(() => partitionMacroOutput(outputs), [outputs]);
  const lead = useMemo(() => toReadingPreview(outputs), [outputs]);

  if (error instanceof PythonRuntimeUnavailableError) {
    return (
      <Text className="text-muted-foreground py-4 text-base leading-6">
        {t("measurementFlow:result.pythonRuntimeUnavailable")}
      </Text>
    );
  }

  if (error) {
    return (
      <View className="bg-destructive/10 rounded-lg p-4">
        <Text className="text-foreground text-base">
          {t("measurementFlow:result.processingError", { message: error.message })}
        </Text>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View className="items-start py-6">
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (!outputs?.length || fields.isEmpty) {
    return (
      <Text className="text-muted-foreground py-4 text-lg">
        {t("measurementFlow:result.noDataAvailable")}
      </Text>
    );
  }

  const leadIndex = fields.values.findIndex(({ name }) => name === lead?.value?.name);
  const values = fields.values.filter((_, index) => index !== leadIndex);
  const firstCurve = Math.max(
    0,
    fields.charts.findIndex(({ name }) => name === lead?.trace?.name),
  );
  const charts = [
    ...fields.charts.slice(firstCurve, firstCurve + 1),
    ...fields.charts.filter((_, index) => index !== firstCurve),
  ];

  return (
    <View className="gap-5">
      {lead?.value ? <LeadValue {...lead.value} size={size} /> : null}

      {charts.map((field, index) => (
        <Chart key={`${index}-${field.name}`} name={field.name} values={field.values} />
      ))}

      {values.length > 0 && <MacroFieldGrid fields={values} />}

      {fields.values.length === 0 && fields.charts.length === 0 && (
        <Text className="text-muted-foreground text-base">
          {t("measurementFlow:result.allFieldsEmpty")}
        </Text>
      )}

      {(fields.empties.length > 0 || fields.others.length > 0) && (
        <View>
          {fields.empties.length > 0 && (
            <MacroFieldDisclosure
              label={t("measurementFlow:result.emptyFields", { count: fields.empties.length })}
            >
              <MacroFieldGrid fields={fields.empties} muted />
            </MacroFieldDisclosure>
          )}
          {fields.others.length > 0 && (
            <MacroFieldDisclosure
              label={t("measurementFlow:result.structuredFields", { count: fields.others.length })}
            >
              <View className="gap-3">
                {fields.others.map((field, index) => (
                  <View key={`${index}-${field.name}`} className="gap-1">
                    <Text className="text-muted-foreground text-[13px] font-semibold">
                      {field.name}
                    </Text>
                    <Text className="text-foreground font-mono text-xs leading-5">
                      {field.json}
                    </Text>
                  </View>
                ))}
              </View>
            </MacroFieldDisclosure>
          )}
        </View>
      )}
    </View>
  );
}

const LEAD_SIZE = {
  page: "text-[84px] leading-[92px] tracking-[-3px]",
  sheet: "text-[44px] leading-[52px] tracking-[-1px]",
} as const;

/** The macro's own first number, under the name the macro gave it. */
function LeadValue({
  name,
  value,
  size,
}: {
  name: string;
  value: string;
  size: keyof typeof LEAD_SIZE;
}) {
  return (
    <View accessible accessibilityLabel={`${name}: ${value}`}>
      <Text
        className={cn("text-foreground font-bold tabular-nums", LEAD_SIZE[size])}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.3}
        maxFontSizeMultiplier={1.3}
      >
        {value}
      </Text>
      <Text className="text-foreground text-[17px] font-semibold">{name}</Text>
    </View>
  );
}
