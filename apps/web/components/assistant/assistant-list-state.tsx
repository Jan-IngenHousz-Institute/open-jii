import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";

import { AssistantNotice } from "./assistant-notice";

interface AssistantListStateProps {
  isPending: boolean;
  /** What is being read. */
  loading: string;
  /** What did not load. */
  failed: string;
  onRetry: () => void;
}

/** Says that a list is being read or did not load. */
export function AssistantListState({
  isPending,
  loading,
  failed,
  onRetry,
}: AssistantListStateProps) {
  const { t } = useTranslation("assistant");
  if (isPending) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner className="text-muted-foreground size-5" aria-label={loading} />
      </div>
    );
  }
  return (
    <div className="p-4">
      <AssistantNotice
        title={failed}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("failed.retry")}
          </Button>
        }
      />
    </div>
  );
}
