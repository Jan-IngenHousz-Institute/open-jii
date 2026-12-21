import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { IssueIotCredentialsResponse } from "@repo/api/domains/iot/iot.schema";

interface IssueIotCredentialsProps {
  onSuccess?: (credentials: IssueIotCredentialsResponse) => void;
}

/** The credentials card shows a refusal in its own words, so the app-wide toast stays quiet. */
export const useIssueIotCredentials = (props: IssueIotCredentialsProps = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.issueIotCredentials.mutationOptions({
      meta: { errorToast: false },
      onSettled: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() });
      },
      onSuccess: (data) => {
        props.onSuccess?.(data);
      },
    }),
  );
};
