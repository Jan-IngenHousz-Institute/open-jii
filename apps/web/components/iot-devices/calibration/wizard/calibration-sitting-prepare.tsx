"use client";

import { OrganizationPicker } from "@/components/organizations/organization-picker";
import type { ReactNode } from "react";
import type { UseFormReturn } from "react-hook-form";
import { z } from "zod";

import { useTranslation } from "@repo/i18n";
import { deviceNameIssue } from "@repo/iot";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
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

/** What a unit is named when nobody names it by hand: the tray's prefix, then its turn. */
export function turnNameOf(prefix: string, turn: number): string {
  return `${prefix.trim()} ${String(turn).padStart(2, "0")}`;
}

/**
 * What the sitting names a new unit in its turn. An empty name gives the unit its turn's. A
 * calibration that writes the name onto the unit limits it to `writtenMaxLength` characters.
 */
export function sittingPrepareFormSchema(t: Translate, turn: number, writtenMaxLength?: number) {
  function writtenNameIssue(name: string): string | null {
    const rule = writtenMaxLength === undefined ? null : deviceNameIssue(name, writtenMaxLength);
    if (rule === null) return null;
    return rule === "tooLong"
      ? t("iot.calibration.sitting.prepare.nameTooLong", { name, max: writtenMaxLength })
      : t("iot.calibration.sitting.prepare.nameUnwritable", { name });
  }

  return z.object({
    prefix: z
      .string()
      .trim()
      .min(1, t("iot.calibration.sitting.prepare.prefixRequired"))
      .max(PREFIX_MAX_LENGTH)
      .superRefine((prefix, context) => {
        const message = writtenNameIssue(turnNameOf(prefix, turn));
        if (message !== null) context.addIssue({ code: "custom", message });
      }),
    name: z
      .string()
      .trim()
      .max(255)
      .superRefine((name, context) => {
        const message = name === "" ? null : writtenNameIssue(name);
        if (message !== null) context.addIssue({ code: "custom", message });
      }),
  });
}

export type SittingPrepareValues = z.infer<ReturnType<typeof sittingPrepareFormSchema>>;

/** Where new units are registered; a `chosen` id of `undefined` is the personal workspace. */
export type SittingOrganization =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "unchosen" }
  | { status: "chosen"; id: string | undefined };

interface CalibrationSittingPrepareProps {
  form: UseFormReturn<SittingPrepareValues>;
  /** What the unit in hand is named when its own name is left empty. */
  turnName: string;
  organization: SittingOrganization;
  onOrganizationChange: (organizationId: string | undefined) => void;
  onRetryOrganizations: () => void;
  /** What this turn's unit was registered as, once it is; its name no longer changes here. */
  registeredName: string | null;
  /** The tray's group, whose organization new units follow. */
  group: ReactNode;
  /** The release each unit is flashed with before it is calibrated. */
  release: ReactNode;
}

/** Asked once at the start and editable throughout: where and as what a new unit is registered. */
export function CalibrationSittingPrepare({
  form,
  turnName,
  organization,
  onOrganizationChange,
  onRetryOrganizations,
  registeredName,
  group,
  release,
}: CalibrationSittingPrepareProps) {
  const { t } = useTranslation("iot");
  const isRegistered = registeredName !== null;

  function renderOrganization() {
    switch (organization.status) {
      case "loading":
        return null;
      case "failed":
        return (
          <Alert variant="destructive">
            <AlertDescription className="space-y-3">
              <span className="block">
                {t("iot.calibration.sitting.prepare.organizationsFailed")}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={onRetryOrganizations}>
                {t("iot.calibration.sitting.prepare.retryOrganizations")}
              </Button>
            </AlertDescription>
          </Alert>
        );
      case "unchosen":
        return (
          <div className="space-y-1.5">
            <OrganizationPicker
              id="sitting-organization"
              value={null}
              onChange={onOrganizationChange}
            />
            <p className="text-destructive text-sm">
              {t("iot.calibration.sitting.prepare.chooseOrganization")}
            </p>
          </div>
        );
      case "chosen":
        return (
          <OrganizationPicker
            id="sitting-organization"
            value={organization.id}
            onChange={onOrganizationChange}
          />
        );
    }
  }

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
                  <Input
                    {...field}
                    value={registeredName ?? field.value}
                    placeholder={turnName}
                    disabled={isRegistered}
                  />
                </FormControl>
                <FormDescription>
                  {isRegistered
                    ? t("iot.calibration.sitting.prepare.nameRegistered", { name: registeredName })
                    : t("iot.calibration.sitting.prepare.nameHint", { name: turnName })}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      </Form>
      {group}
      {renderOrganization()}
      {release}
    </section>
  );
}
