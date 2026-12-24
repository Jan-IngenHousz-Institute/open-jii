"use client";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface CalibrationDeclarationChoiceProps {
  /** The saved instrument that did not answer as declared. */
  name: string;
  disabled: boolean;
  onEdit: () => void;
  onDeclareAnother: () => void;
}

/** The port cannot say which of the two it is, so the operator does, told what each does to the saved one. */
export function CalibrationDeclarationChoice({
  name,
  disabled,
  onEdit,
  onDeclareAnother,
}: CalibrationDeclarationChoiceProps) {
  const { t } = useTranslation("iot");

  return (
    <ul className="space-y-3">
      <li className="space-y-2">
        <p>{t("iot.calibration.connect.roleDeclarationSame", { name })}</p>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onEdit}>
          {t("iot.calibration.connect.roleDeclarationEdit", { name })}
        </Button>
      </li>
      <li className="space-y-2">
        <p>{t("iot.calibration.connect.roleDeclarationOther", { name })}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onDeclareAnother}
        >
          {t("iot.calibration.connect.roleDeclareAnother")}
        </Button>
      </li>
    </ul>
  );
}
