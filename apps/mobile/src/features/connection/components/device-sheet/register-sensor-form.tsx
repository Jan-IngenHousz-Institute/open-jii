import React from "react";
import { Controller, useForm } from "react-hook-form";
import type { ControllerRenderProps } from "react-hook-form";
import { View } from "react-native";
import { typedAddress } from "~/features/connection/domain/sensor-registration";
import type { SensorKey } from "~/features/connection/domain/sensor-registration";
import { useRegisterSensor } from "~/features/connection/hooks/use-register-sensor";
import { useMyOrganizations } from "~/features/organizations/hooks/use-my-organizations";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Dropdown } from "~/shared/ui/Dropdown";
import { Input } from "~/shared/ui/Input";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { Text } from "~/shared/ui/text";

import { zDeviceSerialNumber } from "@repo/api/domains/iot/iot.schema";
import type { MyOrganization } from "@repo/api/domains/organization/organization.schema";

interface RegisterSensorFormValues {
  name: string;
  organizationId: string;
  address: string;
}

interface RegisterSensorFormProps {
  sensorKey: SensorKey;
  reportedName: string;
  onDone: () => void;
}

export function RegisterSensorForm({ sensorKey, reportedName, onDone }: RegisterSensorFormProps) {
  const { t } = useTranslation(["connection", "common"]);
  const { data: organizations = [] } = useMyOrganizations();
  const { register, isPending, refusal } = useRegisterSensor();
  const { data: online } = useIsOnline();
  const { control, handleSubmit, watch } = useForm<RegisterSensorFormValues>({
    defaultValues: { name: reportedName, organizationId: "", address: "" },
  });

  const addressPart = sensorKey.kind === "addressPart" ? sensorKey.addressPart : undefined;
  const addressState =
    addressPart === undefined ? "holds" : typedAddress(watch("address"), addressPart);
  const isOtherUnit = addressState === "otherUnit";
  const isAddressAccepted = isAcceptedAddress(watch("address"));
  // A lab the operator belongs to is the likelier home for a sensor than their own workspace.
  const organization =
    organizations.find((candidate) => candidate.id === watch("organizationId")) ??
    organizations.find((candidate) => !candidate.isPersonal) ??
    organizations.find((candidate) => candidate.isPersonal);
  const isOffline = online === false;
  const isNamed = isTypedName(watch("name"));
  const canRegister =
    online === true && isNamed && isAddressAccepted && organization !== undefined && !isPending;

  function isTypedName(value: string) {
    return value.trim().length > 0;
  }

  // The contract's serial rule as well, so the form never sends a serial the contract refuses.
  function isAcceptedAddress(value: string) {
    return (
      addressPart === undefined ||
      (typedAddress(value, addressPart) === "holds" &&
        zDeviceSerialNumber.safeParse(value.trim()).success)
    );
  }

  function organizationOption(candidate: MyOrganization) {
    return {
      value: candidate.id,
      label: candidate.isPersonal ? t("registerSensor.personalWorkspace") : candidate.name,
    };
  }

  function submit(values: RegisterSensorFormValues) {
    // Connectivity can drop after the lookup; registering then would be queued for later.
    if (online !== true || organization === undefined) return;

    const serialNumber = sensorKey.kind === "serial" ? sensorKey.serial : values.address.trim();
    register(
      {
        deviceType: sensorKey.family,
        serialNumber,
        name: values.name.trim(),
        // As on the web, the personal workspace is the default the backend applies unasked.
        ...(organization.isPersonal ? {} : { organizationId: organization.id }),
      },
      onDone,
    );
  }

  function pressRegister() {
    void handleSubmit(submit)();
  }

  function renderName({
    field,
  }: {
    field: ControllerRenderProps<RegisterSensorFormValues, "name">;
  }) {
    return (
      <Input
        asBottomSheet
        label={t("registerSensor.nameLabel")}
        placeholder={t("registerSensor.namePlaceholder")}
        value={field.value}
        onChangeText={field.onChange}
        onBlur={field.onBlur}
        maxLength={255}
        editable={!isPending}
      />
    );
  }

  function renderOrganization({
    field,
  }: {
    field: ControllerRenderProps<RegisterSensorFormValues, "organizationId">;
  }) {
    return (
      <Dropdown
        label={t("registerSensor.organizationLabel")}
        placeholder={t("registerSensor.organizationPlaceholder")}
        options={organizations.map(organizationOption)}
        selectedValue={organization?.id}
        onSelect={field.onChange}
      />
    );
  }

  function renderAddress({
    field,
  }: {
    field: ControllerRenderProps<RegisterSensorFormValues, "address">;
  }) {
    return (
      <Input
        asBottomSheet
        label={t("registerSensor.addressLabel")}
        placeholder={t("registerSensor.addressPlaceholder")}
        helper={t("registerSensor.addressHint", { reported: addressPart })}
        error={
          isOtherUnit ? t("registerSensor.addressOtherUnit", { reported: addressPart }) : undefined
        }
        value={field.value}
        onChangeText={field.onChange}
        onBlur={field.onBlur}
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!isPending}
      />
    );
  }

  return (
    <View className="mt-3">
      <Controller
        control={control}
        name="name"
        rules={{ validate: isTypedName }}
        render={renderName}
      />
      <Controller control={control} name="organizationId" render={renderOrganization} />
      {addressPart !== undefined ? (
        <Controller
          control={control}
          name="address"
          rules={{ validate: isAcceptedAddress }}
          render={renderAddress}
        />
      ) : null}
      {refusal !== null ? (
        <Text className="text-destructive mb-2 text-[13px]">{refusal}</Text>
      ) : null}
      <View className="gap-2">
        <Button
          title={isPending ? t("registerSensor.submitting") : t("registerSensor.submit")}
          onPress={pressRegister}
          isLoading={isPending}
          isDisabled={!canRegister}
          size="lg"
        />
        {isOffline ? (
          <Text className="text-muted-foreground text-center text-[12px]">
            {t("registerSensor.offlineHint")}
          </Text>
        ) : null}
        <Button
          title={t("common:cancel")}
          onPress={onDone}
          variant="light"
          isDisabled={isPending}
        />
      </View>
    </View>
  );
}
