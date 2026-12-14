"use client";

import { useMacroCreate } from "@/hooks/macro/useMacroCreate/useMacroCreate";
import { useMacroPicker } from "@/hooks/usePickerSearch";
import { encodeBase64 } from "@/util/base64";
import { getMacroLanguageLabel } from "@/util/macro-language";
import type { ReactNode } from "react";
import { useState } from "react";

import { zMacroLanguage } from "@repo/api/domains/macro/macro.schema";
import type { MacroLanguage } from "@repo/api/domains/macro/macro.schema";
import type { MacroCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { useSession } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import { CellPicker } from "./cell-picker";

interface MacroPickerProps {
  onSelect: (cell: MacroCell) => void;
  children: ReactNode;
}

function getDefaultCode(language: MacroLanguage, username: string): string {
  const date = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  switch (language) {
    case "python":
      return `# Macro for data evaluation on openjii.org\n# by: ${username}\n# created: ${date}\n\n# Define Output Dictionary (required)\noutput = {}\n\n# Insert your macro code here\n\n# Return Output Dictionary (required)\nreturn output\n`;
    case "r":
      return `# Macro for data evaluation on openjii.org\n# by: ${username}\n# created: ${date}\n\n# Define Output List (required)\noutput <- list()\n\n# Insert your macro code here\n\n# Return Output List (required)\noutput\n`;
    case "javascript":
      return `/**\n * Macro for data evaluation on openjii.org\n * by: ${username}\n * created: ${date}\n */\n\n// Define Output Object (required)\nvar output = {};\n\n// Insert your macro code here\n\n// Return Output Object (required)\nreturn output;\n`;
    default:
      return "# Insert your macro code here\n";
  }
}

export function MacroPicker({ onSelect, children }: MacroPickerProps) {
  const { t } = useTranslation("workbook");
  const languageLabel = t("cellPicker.macro.language");
  const { data: session } = useSession();
  const [language, setLanguage] = useState<MacroLanguage>();
  const picker = useMacroPicker({ language });
  const [newLanguage, setNewLanguage] = useState<MacroLanguage>("python");
  const createMacro = useMacroCreate();

  function select(macro: { id: string; name: string; language: MacroLanguage }) {
    onSelect({
      id: crypto.randomUUID(),
      type: "macro",
      isCollapsed: false,
      payload: { macroId: macro.id, language: macro.language, name: macro.name },
    });
  }

  const languages = zMacroLanguage.options.map((lang) => (
    <SelectItem key={lang} value={lang}>
      {getMacroLanguageLabel(lang)}
    </SelectItem>
  ));
  return (
    <CellPicker
      kind="macro"
      picker={picker}
      onSelect={select}
      onReset={() => setNewLanguage("python")}
      onCreate={async (name) => {
        const { id } = await createMacro.mutateAsync({
          name,
          language: newLanguage,
          code: encodeBase64(getDefaultCode(newLanguage, session?.user.name ?? "Unknown")),
        });
        select({ id, name, language: newLanguage });
      }}
      filter={
        <Select
          value={language ?? "all"}
          onValueChange={(v) => setLanguage(v === "all" ? undefined : zMacroLanguage.parse(v))}
        >
          <SelectTrigger aria-label={languageLabel} className="h-8 w-[90px] text-xs">
            <SelectValue placeholder={languageLabel} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("cellPicker.macro.all")}</SelectItem>
            {languages}
          </SelectContent>
        </Select>
      }
      createOptions={
        <Select value={newLanguage} onValueChange={(v) => setNewLanguage(zMacroLanguage.parse(v))}>
          <SelectTrigger aria-label={languageLabel} className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>{languages}</SelectContent>
        </Select>
      }
    >
      {children}
    </CellPicker>
  );
}
