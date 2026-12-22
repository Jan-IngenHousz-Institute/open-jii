import React, { memo } from "react";
import { useMeasurementCounts } from "~/features/recent-measurements/hooks/use-all-measurements";
import type { MeasurementStatus } from "~/shared/db/measurement-status";
import { useTranslation } from "~/shared/i18n";
import { SectionHeading } from "~/shared/ui/section-heading";

interface Props {
  status: MeasurementStatus;
}

// Reads the counts itself: they change with every upload, and the list around
// it must not re-render for that. See OJD-1470.
export const MeasurementsGroupHeader = memo(function MeasurementsGroupHeader({ status }: Props) {
  const { counts } = useMeasurementCounts();
  const { t } = useTranslation(["recentMeasurements", "experiments"]);

  return (
    <SectionHeading
      className="px-[22px] pb-2 pt-4"
      title={
        counts
          ? t(`recentMeasurements:group.${status}.title`, { count: counts[status] })
          : t(`experiments:readings.state.${status}`)
      }
      hint={t(`recentMeasurements:group.${status}.hint`)}
    />
  );
});
