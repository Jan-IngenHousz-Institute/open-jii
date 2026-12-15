"use client";

import { CodeTesterLayout } from "@/components/shared/code-tester-layout";
import type { ComponentType } from "react";

import type { JsonValue, SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { zCreateProtocolRequestBody } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { FormField } from "@repo/ui/components/form";
import { WizardStepButtons } from "@repo/ui/components/wizard-form";
import type { WizardStepProps } from "@repo/ui/components/wizard-form";

import type { NewProtocolFormValues } from "../new-protocol-form-values";

// Validation schema for step 2 — code only
export const codeSchema = zCreateProtocolRequestBody.pick({ code: true });

interface CodeTestStepProps extends WizardStepProps<NewProtocolFormValues> {
  browserSupport: { bluetooth: boolean; serial: boolean; any: boolean };
  raw?: React.RefObject<string | undefined>;
  setIsCodeValid: (v: boolean) => void;
  ProtocolCodeEditor: ComponentType<{
    family?: string;
    raw?: React.RefObject<string | undefined>;
    value: unknown;
    onChange: (v: JsonValue | undefined) => void;
    onValidationChange: (v: boolean) => void;
    label: string;
    placeholder: string;
    error?: string;
    height: string;
    borderless: boolean;
  }>;
  IotProtocolRunner: ComponentType<{
    protocolCode: unknown;
    sensorFamily: SensorFamily;
    layout: "horizontal" | "vertical";
  }>;
}

export function CodeTestStep({
  form,
  onPrevious,
  onNext,
  stepIndex,
  totalSteps,
  isSubmitting = false,
  browserSupport,
  raw,
  setIsCodeValid,
  ProtocolCodeEditor,
  IotProtocolRunner,
}: CodeTestStepProps) {
  const { t } = useTranslation();

  const watchedCode = form.watch("code");

  const codeEditorContent = (
    <FormField
      control={form.control}
      name="code"
      render={({ field }) => (
        <ProtocolCodeEditor
          raw={raw}
          family={form.watch("family")}
          value={field.value}
          onChange={(val) => {
            field.onChange(val);
          }}
          onValidationChange={setIsCodeValid}
          label=""
          placeholder={t("newProtocol.codePlaceholder")}
          height="100%"
          borderless
        />
      )}
    />
  );

  return (
    <div className="flex h-[calc(100vh-18rem)] min-h-[400px] flex-col gap-4">
      <CodeTesterLayout
        codePanel={codeEditorContent}
        testerPanel={
          <IotProtocolRunner
            protocolCode={watchedCode}
            sensorFamily={form.watch("family")}
            layout="vertical"
          />
        }
        testerTitle={t("newProtocol.testerTitle")}
        browserSupport={browserSupport}
        testerDefaultSize={40}
      />

      <WizardStepButtons
        onPrevious={onPrevious}
        onNext={() => {
          if (form.getValues("code") !== undefined) onNext();
        }}
        stepIndex={stepIndex}
        totalSteps={totalSteps}
        isSubmitting={isSubmitting}
        nextDisabled={watchedCode === undefined}
        nextLabel={t("experiments.next")}
        previousLabel={t("experiments.back")}
        submitLabel={t("experiments.next")}
      />
    </div>
  );
}
