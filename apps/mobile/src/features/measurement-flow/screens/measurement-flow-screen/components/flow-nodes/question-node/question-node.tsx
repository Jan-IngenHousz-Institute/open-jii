import { Bookmark, CircleAlert, Repeat2, ScanQrCode, Search, X } from "lucide-react-native";
import React, { useState } from "react";
import { Keyboard, useWindowDimensions, View } from "react-native";
import {
  StepPage,
  StepTitle,
} from "~/features/measurement-flow/screens/measurement-flow-screen/components/step-page";
import { advanceFromQuestion } from "~/features/measurement-flow/services/flow-actions";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { FlowNode } from "~/shared/measurements/flow-node";
import { Checkbox } from "~/shared/ui/Checkbox";
import { Input } from "~/shared/ui/Input";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { QRScannerModal } from "~/shared/ui/qr-scanner/qr-scanner-modal";
import { Text } from "~/shared/ui/text";

import { AutoProceededSummary } from "./auto-proceeded-summary";
import {
  MAX_OPTIONS_AT_ONCE,
  MultipleChoiceQuestion,
} from "./question-types/multiple-choice-question";
import { NumberQuestion } from "./question-types/number-question";
import { OpenEndedQuestion } from "./question-types/open-ended-question";
import { SingleChoiceQuestion } from "./question-types/single-choice-question";
import { TextQuestion } from "./question-types/text-question";
import { FieldButton } from "./question-types/utils/field-button";
import { YesNoQuestion } from "./question-types/yes-no-question";

/** Up to this many options are read faster than they are searched. */
const MAX_WITHOUT_SEARCH = 8;
/** In a lower window, or with larger text, a fixed question leaves no room for a long list. */
const FIXED_HEADER_MIN_HEIGHT = 640;

interface QuestionNodeProps {
  node: FlowNode;
}

export function QuestionNode({ node }: QuestionNodeProps) {
  const { iterationCount } = useMeasurementFlowStore();
  const themeColors = useThemeColors();
  const { height, fontScale } = useWindowDimensions();
  const { t } = useTranslation("measurementFlow");
  const {
    setAnswer,
    getAnswer,
    isAutoincrementEnabled,
    setRememberAnswer,
    isRememberAnswerEnabled,
    setAutoincrement,
  } = useFlowAnswersStore();

  const content = node.content;
  const [searchTerm, setSearchTerm] = useState("");
  const [qrScannerVisible, setQrScannerVisible] = useState(false);
  const [qrMismatch, setQrMismatch] = useState<string | null>(null);

  const openQrScanner = () => {
    setQrMismatch(null);
    setQrScannerVisible(true);
  };

  const answerValue = getAnswer(iterationCount, node.id) ?? "";

  const handleAnswerChange = (value: string) => {
    setAnswer(iterationCount, node.id, value);
  };

  const handleAnswerChangeAndAdvance = (value: string) => {
    Keyboard.dismiss();
    setAnswer(iterationCount, node.id, value);
    advanceFromQuestion();
  };

  const handleQRScanned = (data: string) => {
    switch (content.kind) {
      case "multi_choice": {
        const match = content.options?.find(
          (opt) => opt.trim().toLowerCase() === data.trim().toLowerCase(),
        );
        if (!match) {
          setQrMismatch(data);
          return;
        }
        setQrMismatch(null);
        handleAnswerChangeAndAdvance(match);
        break;
      }
      case "open_ended":
        handleAnswerChange(data);
        break;
      default:
        handleAnswerChange(data);
    }
  };

  const renderQuestionType = (listHeader?: React.ReactElement) => {
    switch (content.kind) {
      case "text":
        return <TextQuestion content={content} value={answerValue} onChange={handleAnswerChange} />;
      case "number":
        // One instance per answer: the commas typed into one must not reach the next.
        return (
          <NumberQuestion
            key={`${iterationCount}:${node.id}`}
            content={content}
            value={answerValue}
            onChange={handleAnswerChange}
          />
        );
      case "single_choice":
        return (
          <SingleChoiceQuestion
            content={content}
            selectedValue={answerValue}
            onSelect={handleAnswerChange}
          />
        );
      case "multi_choice":
        return (
          <MultipleChoiceQuestion
            node={node}
            selectedValue={answerValue}
            onSelect={handleAnswerChangeAndAdvance}
            searchTerm={searchTerm}
            listHeader={listHeader}
          />
        );
      case "yes_no":
        return (
          <YesNoQuestion
            content={content}
            selectedValue={answerValue}
            onSelect={handleAnswerChangeAndAdvance}
          />
        );
      case "open_ended":
        return (
          <OpenEndedQuestion
            content={content}
            value={answerValue}
            onChange={handleAnswerChange}
            onQRPress={openQrScanner}
          />
        );
      default:
        return (
          <View className="py-4">
            <Text className="text-muted-foreground text-base">
              {t("measurementFlow:questionNode.unsupportedKind", { kind: content.kind })}
            </Text>
          </View>
        );
    }
  };

  const isMultiChoice = content.kind === "multi_choice";
  const optionCount = isMultiChoice ? (content.options?.length ?? 0) : 0;
  const hasSearch = optionCount > MAX_WITHOUT_SEARCH;
  const isLongList = optionCount > MAX_OPTIONS_AT_ONCE;
  const scanButton = (
    <FieldButton
      icon={<ScanQrCode size={24} color={themeColors.primary} />}
      onPress={openQrScanner}
      accessibilityLabel={t("measurementFlow:questionNode.scanCode")}
    />
  );

  const settings = (
    <View className="flex-row items-center pt-2">
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-5">
        <Checkbox
          value={isRememberAnswerEnabled(node.id)}
          text={t("measurementFlow:questionNode.rememberAnswer")}
          icon={Bookmark}
          onChange={(enabled) => {
            setRememberAnswer(node.id, enabled);
            if (isMultiChoice && enabled) setAutoincrement(node.id, false);
          }}
        />
        {isMultiChoice && (
          <Checkbox
            value={isAutoincrementEnabled(node.id)}
            text={t("measurementFlow:questionNode.autoProceed")}
            icon={Repeat2}
            onChange={(enabled) => {
              setAutoincrement(node.id, enabled);
              if (enabled) setRememberAnswer(node.id, false);
            }}
          />
        )}
      </View>
      {/* A few options need no search, but a code can still pick one. */}
      {isMultiChoice && !hasSearch && scanButton}
    </View>
  );

  const search = hasSearch && (
    <Input
      value={searchTerm}
      onChangeText={setSearchTerm}
      placeholder={t("measurementFlow:questionNode.searchPlaceholder")}
      leftIcon={<Search size={18} color={themeColors.mutedForeground} />}
      rightElement={
        searchTerm.length > 0 ? (
          <FieldButton
            icon={<X size={22} color={themeColors.foreground} />}
            onPress={() => setSearchTerm("")}
            accessibilityLabel={t("measurementFlow:questionTypes.openEnded.clear")}
          />
        ) : (
          scanButton
        )
      }
      autoCapitalize="none"
      autoCorrect={false}
      containerStyle={{ marginBottom: 0 }}
    />
  );

  const mismatch = isMultiChoice && qrMismatch !== null && (
    <View
      className="bg-destructive/10 flex-row items-center gap-2 rounded-lg pl-3"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <CircleAlert size={18} color={themeColors.destructive} />
      <Text className="text-foreground flex-1 py-2 text-[16px]">
        {t("measurementFlow:questionNode.qrNotMatch", { data: qrMismatch })}
      </Text>
      <FieldButton
        icon={<X size={18} color={themeColors.foreground} />}
        onPress={() => setQrMismatch(null)}
        accessibilityLabel={t("measurementFlow:questionNode.qrDismissLabel")}
      />
    </View>
  );

  const header = (
    <View className="gap-3 pb-3">
      <AutoProceededSummary currentNodeId={node.id} iterationCount={iterationCount} />
      <StepTitle>{content.text}</StepTitle>
      {search}
      {mismatch}
    </View>
  );

  // A long list keeps the question in view and lets the settings scroll away.
  const isHeaderInList = isLongList && height / fontScale < FIXED_HEADER_MIN_HEIGHT;
  const listHeader = (
    <>
      {isHeaderInList && header}
      {settings}
    </>
  );

  return (
    <StepPage fill={isLongList}>
      {!isHeaderInList && header}
      <View className={isLongList ? "flex-1" : "grow"}>
        {renderQuestionType(isLongList ? listHeader : undefined)}
      </View>
      {!isLongList && settings}
      <QRScannerModal
        visible={qrScannerVisible}
        onClose={() => setQrScannerVisible(false)}
        onScanned={handleQRScanned}
        showMatchNote={isMultiChoice}
      />
    </StepPage>
  );
}
