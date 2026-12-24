import { ChevronDown, ChevronLeft, SquarePen } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface AssistantHeaderProps {
  /** The chat's title. */
  title: string;
  /** Whether the chats and the memory are shown in place of the chat. */
  isListing: boolean;
  onListingChange: (isListing: boolean) => void;
  canStartChat: boolean;
  onNewChat: () => void;
}

export function AssistantHeader({
  title,
  isListing,
  onListingChange,
  canStartChat,
  onNewChat,
}: AssistantHeaderProps) {
  const { t } = useTranslation("assistant");
  return (
    <>
      {isListing && (
        <Button
          variant="ghost"
          size="icon-sm"
          autoFocus
          aria-label={t("lists.back")}
          title={t("lists.back")}
          onClick={() => onListingChange(false)}
        >
          <ChevronLeft aria-hidden />
        </Button>
      )}
      <h2 className="min-w-0 flex-1 text-sm font-medium">
        {isListing ? (
          t("title")
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 max-w-full"
            aria-label={t("lists.open", { title })}
            title={title}
            onClick={() => onListingChange(true)}
          >
            <span className="truncate">{title}</span>
            <ChevronDown aria-hidden />
          </Button>
        )}
      </h2>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("newChat")}
        title={t("newChat")}
        disabled={!canStartChat}
        onClick={onNewChat}
      >
        <SquarePen aria-hidden />
      </Button>
    </>
  );
}
