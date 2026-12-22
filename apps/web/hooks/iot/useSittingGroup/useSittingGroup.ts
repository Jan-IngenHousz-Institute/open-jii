"use client";

import { useAddIotDeviceGroupMembers } from "@/hooks/iot/useAddIotDeviceGroupMembers/useAddIotDeviceGroupMembers";
import { useCreateIotDeviceGroup } from "@/hooks/iot/useCreateIotDeviceGroup/useCreateIotDeviceGroup";
import { iotDeviceGroupsQuery } from "@/hooks/iot/useIotDeviceGroups/iot-device-groups-query";
import { useLocale } from "@/hooks/useLocale";
import { orpc } from "@/lib/orpc";
import type { ApiErrorText } from "@/util/apiError";
import { describeApiError } from "@/util/apiError";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import type { IotDeviceGroup } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";

/** Whether a unit joined the tray's group, and why not when it did not. */
export type GroupJoin = { status: "joined" } | { status: "refused"; error: ApiErrorText };

/**
 * The group a sitting puts its tray in: one the operator can see or one created by name. Each
 * device is asked to join once, so a unit met again in the sitting is not added twice.
 */
export function useSittingGroup(options: { enabled: boolean }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const groups = useQuery({ ...iotDeviceGroupsQuery(orpc), enabled: options.enabled });
  const create = useCreateIotDeviceGroup({ errorToast: false });
  const addMembers = useAddIotDeviceGroupMembers({ errorToast: false });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [createError, setCreateError] = useState<ApiErrorText | null>(null);
  const askedRef = useRef(new Set<string>());
  const picked = groups.data?.find((group) => group.id === pickedId) ?? null;

  const pick = useCallback((groupId: string | null) => {
    setPickedId(groupId);
  }, []);

  /** Creates the group in the organization new units go to, and resolves to it once it exists. */
  const createGroup = useCallback(
    async (name: string, organizationId: string | undefined): Promise<IotDeviceGroup | null> => {
      setCreateError(null);
      try {
        const group = await create.mutateAsync({ name, organizationId });
        setPickedId(group.id);
        return group;
      } catch (error) {
        setCreateError(describeApiError(error, t, locale));
        return null;
      }
    },
    [create, locale, t],
  );

  /** Null when no group is picked or the device was asked before. */
  const join = useCallback(
    async (deviceId: string): Promise<GroupJoin | null> => {
      const asked = `${pickedId}:${deviceId}`;
      if (pickedId === null || askedRef.current.has(asked)) {
        return null;
      }
      askedRef.current.add(asked);

      try {
        await addMembers.mutateAsync({ groupId: pickedId, deviceIds: [deviceId] });
        return { status: "joined" };
      } catch (error) {
        return { status: "refused", error: describeApiError(error, t, locale) };
      }
    },
    [addMembers, locale, pickedId, t],
  );

  return {
    groups: groups.data,
    isGroupsError: groups.isError,
    retryGroups: () => void groups.refetch(),
    pickedId,
    picked,
    pick,
    createGroup,
    isCreating: create.isPending,
    createError,
    join,
  };
}
