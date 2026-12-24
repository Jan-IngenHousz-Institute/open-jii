"use client";

import { OrganizationPicker } from "@/components/organizations/organization-picker";
import type { IdentityQuestion, RigRole } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { useCreateBenchInstrumentDeclaration } from "@/hooks/iot/useCreateBenchInstrumentDeclaration/useCreateBenchInstrumentDeclaration";
import { useUpdateBenchInstrumentDeclaration } from "@/hooks/iot/useUpdateBenchInstrumentDeclaration/useUpdateBenchInstrumentDeclaration";
import { useLocale } from "@/hooks/useLocale";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { describeApiError } from "~/util/apiError";

import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { useTranslation } from "@repo/i18n";
import { handshakeMatches } from "@repo/iot";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationDeclareIdentity } from "./calibration-declare-identity";
import { CalibrationDeclareReadingRow } from "./calibration-declare-reading-row";
import { CalibrationDeclareReference } from "./calibration-declare-reference";
import { CalibrationDeclareSetpointRow } from "./calibration-declare-setpoint-row";
import {
  DECLARE_INSTRUMENT_DEFAULTS,
  EMPTY_DECLARED_READING,
  EMPTY_DECLARED_SETPOINT,
  NOT_ASKED,
  declarationFormValues,
  declareInstrumentFormSchema,
} from "./declare-instrument-form";
import type { DeclareInstrumentFormValues, IdentityAsked } from "./declare-instrument-form";

const SECTION_HEADING = "text-sm font-medium";

interface CalibrationDeclareDialogProps {
  /** The role whose port nothing recognised; the dialog is closed without one. */
  role: RigRole | undefined;
  /** The declaration to revise. Without one, saving declares another instrument. */
  saved: BenchInstrumentDeclaration | undefined;
  onOpenChange: (open: boolean) => void;
  ask: (role: string, question: IdentityQuestion) => Promise<string[]>;
  onDeclared: (role: string, declaration: BenchInstrumentDeclaration) => void;
}

/**
 * Declares the instrument on one role's port from what it answers there. Its identity command
 * goes to that port only, and only when the operator sends it.
 */
export function CalibrationDeclareDialog({
  role,
  saved,
  onOpenChange,
  ask,
  onDeclared,
}: CalibrationDeclareDialogProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const handshake = role?.handshake ?? "";
  const resolver = useMemo(
    () =>
      zodResolver(
        declareInstrumentFormSchema(
          handshake,
          t("iot.calibration.declare.identityTextMissingHandshake", { handshake }),
        ),
      ),
    [handshake, t],
  );

  const form = useForm<DeclareInstrumentFormValues>({
    resolver,
    defaultValues: saved ? declarationFormValues(saved) : DECLARE_INSTRUMENT_DEFAULTS,
  });
  const setpoints = useFieldArray({ control: form.control, name: "setpoints" });
  const readings = useFieldArray({ control: form.control, name: "readings" });
  const [baudRate, lineEnding, identityCommand, identityText] = useWatch({
    control: form.control,
    name: ["baudRate", "lineEnding", "identityCommand", "identityText"],
  });
  const [asked, setAsked] = useState<IdentityAsked>(NOT_ASKED);

  const { mutate: declare, isPending: isDeclaring } = useCreateBenchInstrumentDeclaration();
  const { mutate: revise, isPending: isRevising } = useUpdateBenchInstrumentDeclaration();

  const isPending = isDeclaring || isRevising;
  const isEditing = saved !== undefined;
  const isOpen = role !== undefined;
  const roleName = role?.role ?? "";
  const isUseRefused = form.formState.errors.isReference !== undefined;
  const listError =
    form.formState.errors.setpoints?.root?.message ?? form.formState.errors.setpoints?.message;

  // What the port answered, as long as the form still holds the settings it was asked with.
  function answeredLines(): string[] {
    if (asked.kind !== "answered") {
      return [];
    }

    const { question } = asked;
    const isAskedAsNow =
      question.baudRate === baudRate &&
      question.lineEnding === lineEnding &&
      question.command === identityCommand.trim();

    return isAskedAsNow ? asked.lines : [];
  }

  // A save stores only settings somebody tried, and an identity text their answer carried.
  const hasIdentityText = identityText.trim() !== "";
  const canSave =
    hasIdentityText && answeredLines().some((line) => handshakeMatches(line, identityText));

  function close() {
    form.reset(DECLARE_INSTRUMENT_DEFAULTS);
    setAsked(NOT_ASKED);
    onOpenChange(false);
  }

  function handleOpenChange(open: boolean) {
    if (!open) close();
  }

  function askThisPort(question: IdentityQuestion) {
    return ask(roleName, question);
  }

  function handleSaved(declaration: BenchInstrumentDeclaration) {
    onDeclared(roleName, declaration);
    close();
  }

  function handleSaveError(error: unknown) {
    toast({
      title: t("iot.calibration.declare.saveError"),
      description: describeApiError(error, t, locale).text,
      variant: "destructive",
    });
  }

  function onSubmit(values: DeclareInstrumentFormValues) {
    const callbacks = { onSuccess: handleSaved, onError: handleSaveError };

    // An update names no organization: a declaration stays with the lab that owns it.
    if (saved) {
      const { organizationId: _organizationId, ...content } = values;
      revise({ declarationId: saved.id, ...content }, callbacks);
      return;
    }

    declare(values, callbacks);
  }

  function addSetpoint() {
    setpoints.append(EMPTY_DECLARED_SETPOINT);
  }

  function addReading() {
    readings.append(EMPTY_DECLARED_READING);

    // A reference refused for having no reading has one now.
    if (isUseRefused) {
      void form.trigger("isReference");
    }
  }

  function renderSetpoint(field: { id: string }, index: number) {
    return (
      <CalibrationDeclareSetpointRow
        key={field.id}
        index={index}
        disabled={isPending}
        onRemove={setpoints.remove}
      />
    );
  }

  function renderReading(field: { id: string }, index: number) {
    return (
      <CalibrationDeclareReadingRow
        key={field.id}
        index={index}
        disabled={isPending}
        onRemove={readings.remove}
      />
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {saved
              ? t("iot.calibration.declare.titleEdit", { name: saved.latestRevision.name })
              : t("iot.calibration.declare.title")}
          </DialogTitle>
          <DialogDescription>
            {t("iot.calibration.declare.description", { role: roleName, handshake })}
          </DialogDescription>
          {saved && (
            <p className="text-sm">
              {t("iot.calibration.declare.editing", { name: saved.latestRevision.name })}
            </p>
          )}
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <CalibrationDeclareIdentity
              ask={askThisPort}
              asked={asked}
              onAsked={setAsked}
              handshake={handshake}
              disabled={isPending}
            />

            <FormField
              control={form.control}
              name="name"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("iot.calibration.declare.nameLabel")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("iot.calibration.declare.namePlaceholder")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <section className="space-y-2">
              <h3 className={SECTION_HEADING}>{t("iot.calibration.declare.setpointsHeading")}</h3>
              <ul className="space-y-2">{setpoints.fields.map(renderSetpoint)}</ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={addSetpoint}
              >
                <Plus className="mr-2 size-4" aria-hidden />
                {t("iot.calibration.declare.addSetpoint")}
              </Button>
            </section>

            <section className="space-y-2">
              <h3 className={SECTION_HEADING}>{t("iot.calibration.declare.readingsHeading")}</h3>
              <ul className="space-y-2">{readings.fields.map(renderReading)}</ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={addReading}
              >
                <Plus className="mr-2 size-4" aria-hidden />
                {t("iot.calibration.declare.addReading")}
              </Button>
              {listError !== undefined && (
                <p className="text-destructive text-sm font-medium">{listError}</p>
              )}
            </section>

            <FormField
              control={form.control}
              name="isReference"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <CalibrationDeclareReference
                    isReference={field.value}
                    disabled={isPending}
                    onChange={field.onChange}
                  />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="safeCommand"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("iot.calibration.declare.safeCommandLabel")}</FormLabel>
                  <FormControl>
                    <Input className="font-mono" {...field} />
                  </FormControl>
                  <FormDescription>{t("iot.calibration.declare.safeCommandHint")}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="organizationId"
              disabled={isPending || isEditing}
              render={({ field }) => (
                <FormItem>
                  <OrganizationPicker
                    id="declare-instrument-organization"
                    value={field.value}
                    onChange={field.onChange}
                    disabled={isPending || isEditing}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            {!canSave && (
              <p className="text-muted-foreground text-sm">
                {t("iot.calibration.declare.saveNeedsAnswer")}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={isPending}>
                {tCommon("common.cancel")}
              </Button>
              <Button type="submit" disabled={isPending || !canSave}>
                {isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
                {isEditing
                  ? t("iot.calibration.declare.submitEdit")
                  : t("iot.calibration.declare.submit")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
