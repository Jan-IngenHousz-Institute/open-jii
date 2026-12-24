"use client";

import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface CalibrationDeclarationChoiceProps {
  /** The saved instruments that did not answer as declared. */
  declarations: BenchInstrumentDeclaration[];
  disabled: boolean;
  onEdit: (declaration: BenchInstrumentDeclaration) => void;
  onDeclareAnother: () => void;
}

/** The port cannot say which instrument it is, so the operator does, told what each choice does to a saved one. */
export function CalibrationDeclarationChoice({
  declarations,
  disabled,
  onEdit,
  onDeclareAnother,
}: CalibrationDeclarationChoiceProps) {
  const { t } = useTranslation("iot");
  const isSeveral = declarations.length > 1;
  const firstName = declarations[0].latestRevision.name;

  // Two units of one model may carry one name, and then only the identity text tells them apart.
  function renderEdit(declaration: BenchInstrumentDeclaration) {
    const { name, identityText } = declaration.latestRevision;
    return (
      <div key={declaration.id} className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onEdit(declaration)}
        >
          {t("iot.calibration.connect.roleDeclarationEdit", { name })}
        </Button>
        {isSeveral && <span className="break-all font-mono text-xs">{identityText}</span>}
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      <li className="space-y-2">
        <p>
          {isSeveral
            ? t("iot.calibration.connect.roleDeclarationsSame")
            : t("iot.calibration.connect.roleDeclarationSame", { name: firstName })}
        </p>
        <div className="space-y-2">{declarations.map(renderEdit)}</div>
      </li>
      <li className="space-y-2">
        <p>
          {isSeveral
            ? t("iot.calibration.connect.roleDeclarationsOther")
            : t("iot.calibration.connect.roleDeclarationOther", { name: firstName })}
        </p>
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
