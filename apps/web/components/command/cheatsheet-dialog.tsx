"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { Kbd, KbdSequence } from "@/components/command/kbd";
import { shortcutsFor } from "@/components/shortcuts/shortcut-catalogue";
import { CHEATSHEET_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { useShortcutHint } from "@/components/shortcuts/use-shortcut-hint";
import { useLocale } from "@/hooks/useLocale";
import { modifierLabel } from "@/lib/platform";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import { buildSections } from "./cheatsheet-sections";

export function CheatsheetDialog() {
  const [open, setOpen] = React.useState(false);
  const [mod, setMod] = React.useState("⌘");
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const locale = useLocale();
  const { t } = useTranslation("navigation");
  React.useEffect(() => setMod(modifierLabel()), []);
  const sections = React.useMemo(
    () =>
      buildSections(shortcutsFor({ locale, flags: { calibrations: isCalibrationEnabled } }), mod),
    [locale, mod, isCalibrationEnabled],
  );

  React.useEffect(() => {
    const onToggle = () => setOpen((prev) => !prev);
    window.addEventListener(CHEATSHEET_OPEN_EVENT, onToggle);
    return () => window.removeEventListener(CHEATSHEET_OPEN_EVENT, onToggle);
  }, []);

  const hint = useShortcutHint();
  const latestHint = React.useRef(hint);
  latestHint.current = hint;
  const baselineHintId = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (open) baselineHintId.current = latestHint.current?.id ?? null;
  }, [open]);
  React.useEffect(() => {
    if (open && hint && !hint.prefix && hint.id !== baselineHintId.current) setOpen(false);
  }, [open, hint]);

  return (
    <Dialog open={open} onOpenChange={setOpen} modal={false}>
      <DialogContent
        data-shortcuts-pass-through=""
        className="max-h-[70vh] max-w-3xl overflow-y-auto"
        overlayClassName="bg-transparent pointer-events-none"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
          {sections.map((section) => (
            <section key={section.titleKey}>
              <h3 className="text-muted-foreground mb-3 text-xs font-medium uppercase tracking-wider">
                {t(section.titleKey)}
              </h3>
              <ul className="space-y-2">
                {section.rows.map((row) => (
                  <li
                    key={row.labelKey}
                    className="flex items-center justify-between gap-4 text-sm"
                  >
                    <span>{t(row.labelKey)}</span>
                    {row.keys.length === 1 ? (
                      <Kbd>{row.keys[0]}</Kbd>
                    ) : (
                      <KbdSequence keys={row.keys} />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
