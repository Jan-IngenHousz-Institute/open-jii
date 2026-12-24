"use client";

import type { IdentityQuestion } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { Loader2, Send } from "lucide-react";
import { useState } from "react";
import type { KeyboardEvent } from "react";
import { useFormContext, useWatch } from "react-hook-form";

import type {
  BenchInstrumentBaudRate,
  BenchInstrumentLineEnding,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import {
  BENCH_INSTRUMENT_BAUD_RATES,
  zBenchInstrumentLineEnding,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { useTranslation } from "@repo/i18n";
import { suggestedIdentityText } from "@repo/iot";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import { CalibrationIdentityMatch } from "./calibration-identity-match";
import type { DeclareInstrumentFormValues, IdentityAsked } from "./declare-instrument-form";

const IDENTITY_TEXT_MAX = 64;

interface CalibrationDeclareIdentityProps {
  ask: (question: IdentityQuestion) => Promise<string[]>;
  asked: IdentityAsked;
  onAsked: (asked: IdentityAsked) => void;
  /** What the role connects by, which the identity text has to keep. */
  handshake: string;
  disabled: boolean;
}

/** The port's settings, the one command that makes it name itself, and the text picked from its answer. */
export function CalibrationDeclareIdentity({
  ask,
  asked,
  onAsked,
  handshake,
  disabled,
}: CalibrationDeclareIdentityProps) {
  const { t } = useTranslation("iot");
  const form = useFormContext<DeclareInstrumentFormValues>();
  const identityText = useWatch({ control: form.control, name: "identityText" });
  const [isAsking, setIsAsking] = useState(false);

  const canSend = !disabled && !isAsking;

  // Only Send, or Enter in the command field, reaches the port: typing a command sends nothing.
  async function handleSend() {
    const isCommandValid = await form.trigger("identityCommand");
    if (!isCommandValid) {
      return;
    }

    const { identityCommand, baudRate, lineEnding } = form.getValues();
    const question: IdentityQuestion = { command: identityCommand.trim(), baudRate, lineEnding };
    setIsAsking(true);
    try {
      const lines = await ask(question);
      onAsked({ kind: "answered", question, lines });
    } catch (error) {
      onAsked({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setIsAsking(false);
    }
  }

  function handleSendClick() {
    void handleSend();
  }

  // Enter here would otherwise submit the form, saving settings nobody has sent yet.
  function handleCommandKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();
    if (canSend) {
      void handleSend();
    }
  }

  function pickLine(line: string) {
    const suggested = suggestedIdentityText(line, handshake);
    form.setValue("identityText", suggested.slice(0, IDENTITY_TEXT_MAX), {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  // A select speaks in strings; the form keeps the contract's own values.
  function toBaudRate(onChange: (rate: BenchInstrumentBaudRate) => void) {
    return (value: string) => {
      const rate = BENCH_INSTRUMENT_BAUD_RATES.find((candidate) => String(candidate) === value);
      if (rate !== undefined) onChange(rate);
    };
  }

  function toLineEnding(onChange: (ending: BenchInstrumentLineEnding) => void) {
    return (value: string) => {
      const ending = zBenchInstrumentLineEnding.safeParse(value);
      if (ending.success) onChange(ending.data);
    };
  }

  function renderBaudRateOption(rate: number) {
    return (
      <SelectItem key={rate} value={String(rate)}>
        {rate}
      </SelectItem>
    );
  }

  function renderLineEndingOption(ending: BenchInstrumentLineEnding) {
    return (
      <SelectItem key={ending} value={ending}>
        {t(`iot.calibration.declare.lineEndings.${ending}`)}
      </SelectItem>
    );
  }

  function renderLine(line: string) {
    return (
      <li key={line}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto w-full justify-start whitespace-normal break-all px-2 py-1 text-left font-mono text-xs"
          aria-label={t("iot.calibration.declare.pickLine", { line })}
          disabled={disabled}
          onClick={() => pickLine(line)}
        >
          {line}
        </Button>
      </li>
    );
  }

  function renderAnswer() {
    switch (asked.kind) {
      case "idle":
        return null;
      case "failed":
        return (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.declare.askFailed", { message: asked.message })}
            </AlertDescription>
          </Alert>
        );
      case "answered":
        return asked.lines.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("iot.calibration.declare.noReply")}</p>
        ) : (
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs">
              {t("iot.calibration.declare.replyHint", { handshake })}
            </p>
            <ul
              aria-label={t("iot.calibration.declare.replyHeading")}
              className="rounded-md border"
            >
              {asked.lines.map(renderLine)}
            </ul>
          </div>
        );
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="baudRate"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.calibration.declare.baudRateLabel")}</FormLabel>
              <Select
                value={String(field.value)}
                disabled={disabled}
                onValueChange={toBaudRate(field.onChange)}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {BENCH_INSTRUMENT_BAUD_RATES.map(renderBaudRateOption)}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="lineEnding"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.calibration.declare.lineEndingLabel")}</FormLabel>
              <Select
                value={field.value}
                disabled={disabled}
                onValueChange={toLineEnding(field.onChange)}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {zBenchInstrumentLineEnding.options.map(renderLineEndingOption)}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <p className="text-muted-foreground text-xs">{t("iot.calibration.declare.frameHint")}</p>

      <FormField
        control={form.control}
        name="identityCommand"
        disabled={disabled}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("iot.calibration.declare.identityCommandLabel")}</FormLabel>
            <div className="flex gap-2">
              <FormControl>
                <Input
                  className="font-mono"
                  placeholder={t("iot.calibration.declare.identityCommandPlaceholder")}
                  onKeyDown={handleCommandKeyDown}
                  {...field}
                />
              </FormControl>
              <Button type="button" variant="outline" disabled={!canSend} onClick={handleSendClick}>
                {isAsking ? (
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="mr-2 size-4" aria-hidden />
                )}
                {t("iot.calibration.declare.send")}
              </Button>
            </div>
            <FormMessage />
          </FormItem>
        )}
      />

      {renderAnswer()}

      <FormField
        control={form.control}
        name="identityText"
        disabled={disabled}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("iot.calibration.declare.identityTextLabel")}</FormLabel>
            <FormControl>
              <Input className="font-mono" {...field} />
            </FormControl>
            <FormDescription>{t("iot.calibration.declare.identityTextHint")}</FormDescription>
            {asked.kind === "answered" && (
              <CalibrationIdentityMatch lines={asked.lines} identityText={identityText} />
            )}
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  );
}
