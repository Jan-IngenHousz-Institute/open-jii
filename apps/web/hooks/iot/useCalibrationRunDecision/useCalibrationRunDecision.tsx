import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useApproveCalibrationRun } from "@/hooks/iot/useApproveCalibrationRun/useApproveCalibrationRun";
import { useRejectCalibrationRun } from "@/hooks/iot/useRejectCalibrationRun/useRejectCalibrationRun";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError, describeOutputSchemaChecks } from "@/util/apiError";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

/** Approving or rejecting a run. A refusal is told to the operator here, and answers null. */
export function useCalibrationRunDecision() {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const approveRun = useApproveCalibrationRun();
  const rejectRun = useRejectCalibrationRun();

  async function approve(runId: string): Promise<DeviceCalibration | null> {
    try {
      return await approveRun.mutateAsync({ runId });
    } catch (error) {
      // A refusal by the output schema names each check it failed; anything else says its reason.
      const checks = describeOutputSchemaChecks(error, t, locale);
      const isSchemaRefusal = checks.length > 0;
      const refusal = describeApiError(error, t, locale);
      toast({
        title: isSchemaRefusal ? refusal.text : t("iot.calibration.review.approveFailed"),
        description: isSchemaRefusal ? checks.join(" ") : <ApiErrorDetail error={refusal} />,
        variant: "destructive",
      });
      return null;
    }
  }

  async function reject(runId: string): Promise<CalibrationRun | null> {
    try {
      return await rejectRun.mutateAsync({ runId });
    } catch (error) {
      toast({
        title: t("iot.calibration.review.rejectFailed"),
        description: <ApiErrorDetail error={describeApiError(error, t, locale)} />,
        variant: "destructive",
      });
      return null;
    }
  }

  return {
    approve,
    reject,
    isApproving: approveRun.isPending,
    isRejecting: rejectRun.isPending,
    isDeciding: approveRun.isPending || rejectRun.isPending,
  };
}
