"use client";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface GroupBenchMemberReasonProps {
  text: string;
  /** Set when asking again may change the reason. */
  onRetry?: () => void;
}

/** Why an action leaves a member out, on a line of its own under the member. */
export function GroupBenchMemberReason({ text, onRetry }: GroupBenchMemberReasonProps) {
  const { t } = useTranslation("iot");

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-2.5">
      <p className="text-muted-foreground text-xs">{text}</p>
      {onRetry !== undefined && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t("iot.onboarding.retry")}
        </Button>
      )}
    </div>
  );
}
