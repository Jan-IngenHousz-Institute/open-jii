"use client";

import { OrganizationPicker } from "@/components/organizations/organization-picker";
import type { UseFormReturn } from "react-hook-form";
import { z } from "zod";

import { useTranslation } from "@repo/i18n";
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

type Translate = ReturnType<typeof useTranslation>["t"];

// Leaves room for the turn the name ends on, within the contract's 255 characters.
const PREFIX_MAX_LENGTH = 240;

/** What the sitting names a new unit. An empty name gives the unit its turn's. */
export function sittingPrepareFormSchema(t: Translate) {
  return z.object({
    prefix: z
      .string()
      .trim()
      .min(1, t("iot.calibration.sitting.prepare.prefixRequired"))
      .max(PREFIX_MAX_LENGTH),
    name: z.string().trim().max(255),
  });
}

export type SittingPrepareValues = z.infer<ReturnType<typeof sittingPrepareFormSchema>>;

interface CalibrationSittingPrepareProps {
  form: UseFormReturn<SittingPrepareValues>;
  /** What the unit in hand is named when its own name is left empty. */
  turnName: string;
  /** Where new units are registered; `undefined` is the operator's personal workspace. */
  organizationId: string | undefined;
  onOrganizationChange: (organizationId: string | undefined) => void;
}

/** Asked once at the start and editable throughout: where and as what a new unit is registered. */
export function CalibrationSittingPrepare({
  form,
  turnName,
  organizationId,
  onOrganizationChange,
}: CalibrationSittingPrepareProps) {
  const { t } = useTranslation("iot");

  return (
    <section className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">{t("iot.calibration.sitting.prepare.title")}</p>
        <p className="text-muted-foreground text-sm">
          {t("iot.calibration.sitting.prepare.description")}
        </p>
      </div>
      <Form {...form}>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="prefix"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("iot.calibration.sitting.prepare.prefixLabel")}</FormLabel>
                <FormControl>
                  <Input {...field} />
                </FormControl>
                <FormDescription>
                  {t("iot.calibration.sitting.prepare.prefixHint", { example: turnName })}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("iot.calibration.sitting.prepare.nameLabel")}</FormLabel>
                <FormControl>
                  <Input {...field} placeholder={turnName} />
                </FormControl>
                <FormDescription>
                  {t("iot.calibration.sitting.prepare.nameHint", { name: turnName })}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      </Form>
      <OrganizationPicker
        id="sitting-organization"
        value={organizationId}
        onChange={onOrganizationChange}
      />
    </section>
  );
}
