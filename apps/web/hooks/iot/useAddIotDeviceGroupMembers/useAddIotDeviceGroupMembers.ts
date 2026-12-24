import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export interface UseAddIotDeviceGroupMembersOptions {
  errorToast?: boolean;
}

export const useAddIotDeviceGroupMembers = ({
  errorToast = true,
}: UseAddIotDeviceGroupMembersOptions = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.addIotDeviceGroupMembers.mutationOptions({
      meta: { errorToast },
      // Membership touches the roster and its latest actions, the group's member count, and the list.
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.iot.listIotDeviceGroupMembers.key(),
        });
        await queryClient.invalidateQueries({
          queryKey: orpc.iot.listIotDeviceGroupLatestActions.key(),
        });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDeviceGroup.key() });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDeviceGroups.key() });
      },
    }),
  );
};
