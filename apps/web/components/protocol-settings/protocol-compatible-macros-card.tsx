"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { SettingsCard } from "@/components/shared/settings-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { useLocale } from "@/hooks/useLocale";
import { getMacroLanguageBadgeTone, getMacroLanguageLabel } from "@/util/macro-language";
import { ExternalLink, FileCode2, X } from "lucide-react";
import { useMemo } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card } from "@repo/ui/components/card";

import { useAddCompatibleMacro } from "../../hooks/protocol/useAddCompatibleMacro/useAddCompatibleMacro";
import { useProtocolCompatibleMacros } from "../../hooks/protocol/useProtocolCompatibleMacros/useProtocolCompatibleMacros";
import { useRemoveCompatibleMacro } from "../../hooks/protocol/useRemoveCompatibleMacro/useRemoveCompatibleMacro";
import { MacroSearchDropdown } from "../resource-search-dropdown";

interface ProtocolCompatibleMacrosCardProps {
  protocolId: string;
  embedded?: boolean;
}

export function ProtocolCompatibleMacrosCard({
  protocolId,
  embedded,
}: ProtocolCompatibleMacrosCardProps) {
  const { t } = useTranslation();
  const locale = useLocale();

  const { data: compatibleData, isLoading } = useProtocolCompatibleMacros(protocolId);
  const compatibleMacros = useMemo(() => compatibleData ?? [], [compatibleData]);

  const { mutateAsync: addMacros, isPending: isAdding } = useAddCompatibleMacro(protocolId);
  const { mutateAsync: removeMacro, isPending: isRemoving } = useRemoveCompatibleMacro(protocolId);

  const handleRemoveMacro = async (macroId: string) => {
    await removeMacro({
      id: protocolId,
      macroId,
    });
  };

  const content = (
    <>
      {/* Add macro dropdown */}
      <MacroSearchDropdown
        excludeIds={compatibleMacros.map(({ macro }) => macro.id)}
        placeholder={t("protocolSettings.addCompatibleMacro")}
        onSelect={async ({ id }) => {
          await addMacros({ id: protocolId, macroIds: [id] });
        }}
        isAdding={isAdding}
      />

      {/* List of currently linked macros */}
      {isLoading ? (
        <div className="text-muted-foreground text-sm">{t("common.loading")}</div>
      ) : compatibleMacros.length > 0 ? (
        <div className="space-y-3">
          {compatibleMacros.map((entry) => (
            <Card key={entry.macro.id} className="group gap-0 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-center gap-2">
                    <FileCode2 className="text-muted-foreground h-4 w-4 shrink-0" />
                    <IntentLink
                      href={`/${locale}/platform/macros/${entry.macro.id}`}
                      className="line-clamp-2 text-sm font-semibold hover:underline"
                    >
                      {entry.macro.name}
                    </IntentLink>
                    <IntentLink
                      href={`/${locale}/platform/macros/${entry.macro.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("protocolSettings.openCompatibleMacro", {
                        name: entry.macro.name,
                      })}
                      aria-label={t("protocolSettings.openCompatibleMacro", {
                        name: entry.macro.name,
                      })}
                      className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring/50 inline-flex size-8 shrink-0 items-center justify-center rounded-md outline-none transition-[color,box-shadow] focus-visible:ring-[3px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ExternalLink className="h-4 w-4" />
                    </IntentLink>
                  </div>
                  <StatusBadge tone={getMacroLanguageBadgeTone(entry.macro.language)}>
                    {getMacroLanguageLabel(entry.macro.language)}
                  </StatusBadge>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-destructive shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                  aria-label={t("protocolSettings.removeCompatibleMacro", {
                    name: entry.macro.name,
                  })}
                  onClick={() => handleRemoveMacro(entry.macro.id)}
                  disabled={isRemoving}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">{t("protocolSettings.noCompatibleMacros")}</p>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t("protocolSettings.compatibleMacros")}</h4>
          <p className="text-muted-foreground text-sm">
            {t("protocolSettings.compatibleMacrosDescription")}
          </p>
        </div>
        {content}
      </div>
    );
  }

  return (
    <SettingsCard
      title={t("protocolSettings.compatibleMacros")}
      description={t("protocolSettings.compatibleMacrosDescription")}
      contentClassName="space-y-4"
    >
      {content}
    </SettingsCard>
  );
}
