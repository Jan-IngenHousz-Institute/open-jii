"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import type { ApiErrorText } from "@/util/apiError";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import type { IotDeviceGroupListItem } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import { Form, FormControl, FormField, FormItem, FormMessage } from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Skeleton } from "@repo/ui/components/skeleton";

type Translate = ReturnType<typeof useTranslation>["t"];

function newGroupFormSchema(t: Translate) {
  return z.object({
    name: z.string().trim().min(1, t("iot.calibration.sitting.prepare.newGroupRequired")).max(255),
  });
}

type NewGroupValues = z.infer<ReturnType<typeof newGroupFormSchema>>;

interface CalibrationSittingGroupProps {
  /** The groups the operator can see; undefined while they load. */
  groups: IotDeviceGroupListItem[] | undefined;
  isError: boolean;
  onRetry: () => void;
  picked: string | null;
  onPick: (groupId: string | null) => void;
  isCreating: boolean;
  /** A new group goes to the sitting's organization, so it waits until one is chosen. */
  canCreate: boolean;
  createError: ApiErrorText | null;
  /** Resolves true once the group exists, which the sitting then picks. */
  onCreate: (name: string) => Promise<boolean>;
}

const NONE = "none";

/** The group each unit of the tray joins in its turn: one the operator can see, or a new one. */
export function CalibrationSittingGroup({
  groups,
  isError,
  onRetry,
  picked,
  onPick,
  isCreating,
  canCreate,
  createError,
  onCreate,
}: CalibrationSittingGroupProps) {
  const { t } = useTranslation("iot");
  const form = useForm<NewGroupValues>({
    resolver: zodResolver(newGroupFormSchema(t)),
    defaultValues: { name: "" },
  });

  function handleChange(value: string) {
    onPick(value === NONE ? null : value);
  }

  async function handleCreate({ name }: NewGroupValues) {
    const isCreated = await onCreate(name);
    if (isCreated) {
      form.reset();
    }
  }

  function renderOption(group: IotDeviceGroupListItem) {
    return (
      <SelectItem key={group.id} value={group.id}>
        {group.name}
      </SelectItem>
    );
  }

  function renderPicker() {
    if (isError) {
      return (
        <Alert variant="destructive">
          <AlertDescription className="space-y-3">
            <span className="block">{t("iot.calibration.sitting.prepare.groupsFailed")}</span>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {t("iot.calibration.sitting.prepare.retryGroups")}
            </Button>
          </AlertDescription>
        </Alert>
      );
    }

    if (groups === undefined) {
      return <Skeleton className="h-9 w-full rounded-md" />;
    }

    return (
      <Select value={picked ?? NONE} onValueChange={handleChange}>
        <SelectTrigger id="sitting-group" className="w-full sm:w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("iot.calibration.sitting.prepare.groupNone")}</SelectItem>
          {groups.map(renderOption)}
        </SelectContent>
      </Select>
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="sitting-group">{t("iot.calibration.sitting.prepare.groupLabel")}</Label>
        {renderPicker()}
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.sitting.prepare.groupHint")}
        </p>
      </div>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(handleCreate)}
          className="flex flex-wrap items-start gap-2"
          aria-label={t("iot.calibration.sitting.prepare.newGroupLabel")}
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem className="min-w-48 flex-1">
                <FormControl>
                  <Input
                    {...field}
                    aria-label={t("iot.calibration.sitting.prepare.newGroupLabel")}
                    placeholder={t("iot.calibration.sitting.prepare.newGroupPlaceholder")}
                    disabled={isCreating}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" variant="outline" disabled={isCreating || !canCreate}>
            {isCreating && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
            {t("iot.calibration.sitting.prepare.createGroup")}
          </Button>
        </form>
      </Form>
      {!canCreate && (
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.sitting.prepare.createGroupWaits")}
        </p>
      )}
      {createError !== null && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("iot.calibration.sitting.prepare.createGroupFailed")}
            <ApiErrorDetail error={createError} />
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
