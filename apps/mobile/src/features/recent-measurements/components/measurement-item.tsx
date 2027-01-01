import React, { memo } from "react";
import { ReadingRow } from "~/shared/composition/reading-row";
import type { ReadingRowProps } from "~/shared/composition/reading-row";
import { useReadingPreview } from "~/shared/hooks/use-reading-preview";

export const MeasurementItem = memo(function MeasurementItem(
  props: Omit<ReadingRowProps, "preview">,
) {
  const preview = useReadingPreview(props.id);
  return <ReadingRow {...props} preview={preview} />;
});
