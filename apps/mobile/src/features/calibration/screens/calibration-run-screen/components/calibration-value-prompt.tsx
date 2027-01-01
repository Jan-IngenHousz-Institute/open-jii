import { useLocales } from "expo-localization";
import React, { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { Input } from "~/shared/ui/Input";
import { Text } from "~/shared/ui/text";

import { CalibrationNextReads } from "./calibration-next-reads";

interface CalibrationValuePromptProps {
  request: Extract<OperatorRequest, { kind: "readValue" }>;
}

const DECIMAL_SEPARATORS = [",", "."];

/**
 * A whole-string parse with the phone's own decimal separator, which is what its keypad types. The
 * other separator is refused rather than guessed: on a comma phone "1.234" is neither 1.234 nor 1234.
 */
function zTypedNumber(separator: string) {
  const foreign = DECIMAL_SEPARATORS.filter((candidate) => candidate !== separator);
  return z
    .string()
    .trim()
    .min(1)
    .refine((text) => !foreign.some((candidate) => text.includes(candidate)))
    .transform((text) => Number(text.replace(separator, ".")))
    .refine(Number.isFinite);
}

const zTypedText = z.string().trim().min(1);

/** A value the sensor cannot measure, such as a reference meter's reading or a printed card value. */
export function CalibrationValuePrompt({ request }: CalibrationValuePromptProps) {
  const { t } = useTranslation("calibration");
  const separator = useLocales()[0].decimalSeparator ?? ".";
  const typedNumber = useMemo(() => zTypedNumber(separator), [separator]);
  const { control, handleSubmit, watch } = useForm<{ value: string }>({
    defaultValues: { value: "" },
  });
  const isNumber = request.type === "number";
  const typed = watch("value");
  const isTyped = typed.trim().length > 0;
  const isInvalidNumber = isNumber && isTyped && !typedNumber.safeParse(typed).success;
  const canRecord = isTyped && !isInvalidNumber;

  function record({ value }: { value: string }) {
    const parsed = isNumber ? typedNumber.safeParse(value) : zTypedText.safeParse(value);
    if (parsed.success) request.resolve(parsed.data);
  }

  function submit() {
    void handleSubmit(record)();
  }

  return (
    <Card className="gap-3">
      <Text className="text-foreground text-[15px]">{request.prompt}</Text>
      <Controller
        control={control}
        name="value"
        render={({ field }) => (
          <Input
            label={t("prompt.valueLabel")}
            value={field.value}
            onChangeText={field.onChange}
            keyboardType={isNumber ? "decimal-pad" : "default"}
            error={isInvalidNumber ? t("prompt.invalidNumber", { separator }) : undefined}
            autoCorrect={false}
          />
        )}
      />
      <CalibrationNextReads next={request.next} />
      <Button
        title={t("prompt.record")}
        variant="primary"
        onPress={submit}
        isDisabled={!canRecord}
      />
    </Card>
  );
}
