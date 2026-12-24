import React, { useState } from "react";
import { View } from "react-native";
import type { SensorKey } from "~/features/connection/domain/sensor-registration";
import { useSensorRegistration } from "~/features/connection/hooks/use-sensor-registration";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";
import { Tag } from "~/shared/ui/Tag";

import type { DeviceIdentity } from "@repo/iot";

import { RegisterSensorSheet } from "./register-sensor-sheet";
import { SensorChoice } from "./sensor-choice";
import { SensorLookupFailed } from "./sensor-lookup-failed";

interface SensorRegistrationActionProps {
  device: Device;
  identity?: DeviceIdentity;
  /** What the row calls the sensor, for the sheet's title. */
  title: string;
  /** The name the sensor reported, which the operator may keep. */
  reportedName: string;
}

export function SensorRegistrationAction({
  device,
  identity,
  title,
  reportedName,
}: SensorRegistrationActionProps) {
  const { t } = useTranslation("connection");
  const { registration, isRetrying, retryLookup } = useSensorRegistration(device, identity);
  // The sheet holds the sensor it opened for, so it stays up and says so when the phone goes offline.
  const [registering, setRegistering] = useState<SensorKey | null>(null);
  const isUnregistered = registration.kind === "unregistered";

  function openRegister() {
    if (registration.kind === "unregistered" || registration.kind === "mayBeRegistered") {
      setRegistering(registration.key);
    }
  }

  function closeRegister() {
    setRegistering(null);
  }

  function renderStatus() {
    if (registration.kind === "mayBeRegistered") {
      return <SensorChoice registration={registration} title={title} onRegister={openRegister} />;
    }
    if (registration.kind === "lookupFailed") {
      return <SensorLookupFailed isRetrying={isRetrying} onRetry={retryLookup} />;
    }
    if (!isUnregistered) {
      return null;
    }
    return (
      <View className="mt-2.5 flex-row items-center justify-between">
        <Tag variant="queued">{t("registerSensor.notRegistered")}</Tag>
        <Button
          title={t("registerSensor.register")}
          variant="primary"
          size="sm"
          onPress={openRegister}
        />
      </View>
    );
  }

  return (
    <>
      {renderStatus()}
      <RegisterSensorSheet
        sensorKey={registering}
        title={title}
        reportedName={reportedName}
        onClose={closeRegister}
      />
    </>
  );
}
