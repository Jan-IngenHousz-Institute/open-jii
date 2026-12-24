import React from "react";
import { useTranslation } from "~/shared/i18n";
import { HtmlViewer } from "~/shared/ui/HtmlViewer";
import { Text } from "~/shared/ui/text";

import { StepPage } from "../step-page";

interface InstructionNodeProps {
  content: {
    text: string;
  };
}

export function InstructionNode({ content }: InstructionNodeProps) {
  const { t } = useTranslation("measurementFlow");

  const isEmpty = !content?.text || content.text === "<p><br></p>";

  if (isEmpty) {
    return (
      <StepPage>
        <Text className="text-muted-foreground text-[18px]">
          {t("measurementFlow:instructionNode.empty")}
        </Text>
      </StepPage>
    );
  }

  return (
    <StepPage fill>
      <HtmlViewer htmlContent={content.text} />
    </StepPage>
  );
}
