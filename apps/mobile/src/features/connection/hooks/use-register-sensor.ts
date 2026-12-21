import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner-native";
import { z } from "zod";
import { orpc } from "~/shared/api/orpc";
import { useTranslation } from "~/shared/i18n";

import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";
import {
  zSerialAlreadyRegisteredDetails,
  zSerialInOtherOrganizationDetails,
} from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

type Translate = ReturnType<typeof useTranslation>["t"];

// The reason codes registering a sensor can meet, each with its own values.
const zRegisterRefusal = z.discriminatedUnion("code", [
  z.object({
    code: z.literal("SERIAL_IN_OTHER_ORGANIZATION"),
    details: zSerialInOtherOrganizationDetails,
  }),
  z.object({
    code: z.literal("SERIAL_ALREADY_REGISTERED"),
    details: zSerialAlreadyRegisteredDetails,
  }),
]);

/**
 * A refusal reads as the phone's own sentence for its code, and one without a code as the form's
 * own, since the server could only say it in English. No answer at all means offline.
 */
function refusalSentence(error: unknown, t: Translate): string {
  const apiError = getOpenAPIError(error);
  if (apiError === undefined) {
    return t("connection:registerSensor.unreachable");
  }

  const refusal = zRegisterRefusal.safeParse(
    apiError instanceof ORPCError ? apiError.data : undefined,
  );
  if (refusal.success) {
    return t(`connection:registerSensor.refusal.${refusal.data.code}`, refusal.data.details);
  }

  return t("connection:registerSensor.failed");
}

/**
 * Registers a connected sensor. It never waits for a connection: offline it fails at once and
 * says so, rather than registering later by itself.
 */
export function useRegisterSensor() {
  const queryClient = useQueryClient();
  const { t } = useTranslation(["common", "connection"]);
  const [refusal, setRefusal] = useState<string | null>(null);

  const mutation = useMutation(
    orpc.iot.registerIotDevice.mutationOptions({
      networkMode: "always",
      onMutate: () => setRefusal(null),
      onSuccess: (device) => {
        toast.success(
          t("connection:registerSensor.registered", { name: device.name ?? device.serialNumber }),
        );
      },
      onError: (error) => setRefusal(refusalSentence(error, t)),
      onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.iot.lookupIotDevice.key() }),
    }),
  );

  function register(body: RegisterIotDeviceBody, onRegistered: () => void) {
    mutation.mutate(body, { onSuccess: onRegistered });
  }

  return {
    register,
    isPending: mutation.isPending,
    refusal,
  };
}
