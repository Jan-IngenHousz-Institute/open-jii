import { useAssistantMode } from "@/hooks/assistant/useAssistantMode/useAssistantMode";
import { ChevronDown } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { InputGroupButton } from "@repo/ui/components/input-group";

const MODES = ["ask", "auto"] as const;

/** Whether the assistant asks before each change, as it is saved. */
export function AssistantMode({ userId }: { userId: string }) {
  const { t } = useTranslation("assistant");
  const { allowChanges, hasFailed, isSaving, refetch, setAllowChanges } = useAssistantMode(userId);
  if (hasFailed) {
    return (
      <InputGroupButton
        size="sm"
        className="text-foreground h-auto min-h-8 shrink whitespace-normal py-1 text-left"
        onClick={() => void refetch()}
      >
        {t("mode.failed")}
      </InputGroupButton>
    );
  }
  if (allowChanges === undefined) return null;

  const mode = allowChanges ? "auto" : "ask";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <InputGroupButton
            size="sm"
            className="text-foreground"
            aria-label={t("mode.label", { mode: t(`mode.${mode}.name`) })}
          >
            {t(`mode.${mode}.name`)}
            <ChevronDown aria-hidden />
          </InputGroupButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-80 max-w-[calc(100vw-2rem)]">
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(next) => setAllowChanges(next === "auto")}
          >
            {MODES.map((name) => (
              <DropdownMenuRadioItem key={name} value={name} className="items-start">
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{t(`mode.${name}.name`)}</span>
                  <span className="text-muted-foreground text-xs">{t(`mode.${name}.about`)}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span role="status" className="text-xs font-normal">
        {isSaving && t("mode.saving")}
      </span>
    </>
  );
}
