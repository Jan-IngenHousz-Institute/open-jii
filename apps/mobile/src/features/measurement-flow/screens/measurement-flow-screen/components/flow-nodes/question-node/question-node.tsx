import { CircleAlert, Repeat2, Search, X, Bookmark, ScanQrCode } from "lucide-react-native";
import React, { useState } from "react";
import { View, ScrollView, TouchableOpacity, Keyboard } from "react-native";
import { useQuestionLayout } from "~/features/measurement-flow/hooks/use-question-layout";
import { advanceWithAnswer } from "~/features/measurement-flow/services/flow-actions";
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
import { MultipleChoiceQuestion } from "./question-types/multiple-choice-question";
import { NumberQuestion } from "./question-types/number-question";
import { OpenEndedQuestion } from "./question-types/open-ended-question";
import { SingleChoiceQuestion } from "./question-types/single-choice-question";
import { TextQuestion } from "./question-types/text-question";
import { YesNoQuestion } from "./question-types/yes-no-question";

interface QuestionNodeProps {
  node: FlowNode;
}

export function QuestionNode({ node }: QuestionNodeProps) {
  const iterationCount = useMeasurementFlowStore((s) => s.iterationCount);
  // A new answer starts with a fresh search, scanner and numeric input.
  return (
    <Question key={`${iterationCount}:${node.id}`} node={node} iterationCount={iterationCount} />
  );
}

function Question({ node, iterationCount }: QuestionNodeProps & { iterationCount: number }) {
  const themeColors = useThemeColors();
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
  const { compact, typing } = useQuestionLayout();
  const split = compact && content.kind === "multi_choice";
  const [searchTerm, setSearchTerm] = useState("");
  const [qrScannerVisible, setQrScannerVisible] = useState(false);
  const [qrMismatch, setQrMismatch] = useState<string | null>(null);

  const openQrScanner = () => {
    Keyboard.dismiss();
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
    advanceWithAnswer(node, value);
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

  const renderQuestionType = () => {
    switch (content.kind) {
      case "text":
        return <TextQuestion content={content} value={answerValue} onChange={handleAnswerChange} />;
      case "number":
        return (
          <NumberQuestion content={content} value={answerValue} onChange={handleAnswerChange} />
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
          <View className="p-4">
            <Text className="text-muted-foreground text-center">
              {t("measurementFlow:questionNode.unsupportedKind", { kind: content.kind })}
            </Text>
          </View>
        );
    }
  };

  const prompt = (
    <>
      <AutoProceededSummary currentNodeId={node.id} iterationCount={iterationCount} />
      <Text className={`text-foreground font-bold ${split ? "text-base" : "text-lg"}`}>
        {content.text}
      </Text>
      <View
        className={
          split
            ? "flex-row flex-wrap items-center gap-x-4 gap-y-2"
            : "flex-row flex-wrap items-center gap-4"
        }
      >
        {content.kind === "multi_choice" ? (
          <>
            <Checkbox
              value={isRememberAnswerEnabled(node.id)}
              text={t("measurementFlow:questionNode.rememberAnswer")}
              textSize="sm"
              icon={<Bookmark size={16} color={themeColors.foreground} />}
              onChange={(enabled) => {
                setRememberAnswer(node.id, enabled);
                if (enabled) {
                  setAutoincrement(node.id, false);
                }
              }}
            />
            <Checkbox
              value={isAutoincrementEnabled(node.id)}
              text={t("measurementFlow:questionNode.autoProceed")}
              textSize="sm"
              icon={<Repeat2 size={16} color={themeColors.foreground} />}
              onChange={(enabled) => {
                setAutoincrement(node.id, enabled);
                if (enabled) {
                  setRememberAnswer(node.id, false);
                }
              }}
            />
          </>
        ) : (
          <Checkbox
            value={isRememberAnswerEnabled(node.id)}
            text={t("measurementFlow:questionNode.rememberAnswer")}
            textSize="sm"
            icon={<Bookmark size={16} color={themeColors.foreground} />}
            onChange={(enabled) => setRememberAnswer(node.id, enabled)}
          />
        )}
      </View>
    </>
  );

  const controls = (
    <>
      {!(split && typing) && prompt}
      <QRScannerModal
        visible={qrScannerVisible}
        onClose={() => setQrScannerVisible(false)}
        onScanned={handleQRScanned}
        showMatchNote={content.kind === "multi_choice"}
      />

      {content.kind === "multi_choice" && (
        <Input
          disableFullscreenUI={split}
          value={searchTerm}
          onChangeText={setSearchTerm}
          placeholder={t("measurementFlow:questionNode.searchPlaceholder")}
          leftIcon={<Search size={18} color={themeColors.mutedForeground} />}
          rightElement={
            searchTerm.length > 0 ? (
              <TouchableOpacity
                className="bg-muted mr-2 rounded-md p-1"
                onPress={() => setSearchTerm("")}
              >
                <X size={20} color={themeColors.foreground} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity className="bg-muted mr-2 rounded-md p-1" onPress={openQrScanner}>
                <ScanQrCode size={20} color={themeColors.foreground} />
              </TouchableOpacity>
            )
          }
          autoCapitalize="none"
          autoCorrect={false}
          containerStyle={{ marginBottom: 0 }}
        />
      )}

      {content.kind === "multi_choice" && qrMismatch !== null && (
        <View
          className="border-destructive/40 bg-destructive/10 flex-row items-start gap-2 rounded-xl border px-3 py-2"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <CircleAlert size={16} color={themeColors.destructive} style={{ marginTop: 1 }} />
          <Text className="text-foreground flex-1 text-sm">
            {t("measurementFlow:questionNode.qrNotMatch", { data: qrMismatch })}
          </Text>
          <TouchableOpacity
            onPress={() => setQrMismatch(null)}
            hitSlop={8}
            accessibilityLabel={t("measurementFlow:questionNode.qrDismissLabel")}
          >
            <X size={16} color={themeColors.mutedForeground} />
          </TouchableOpacity>
        </View>
      )}
    </>
  );

  if (split) {
    // Let long prompts scroll independently of the virtualized answer list.
    return (
      <View className="flex-1 flex-row gap-5 px-5 pt-1">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-2 pb-2"
          keyboardShouldPersistTaps="handled"
        >
          {controls}
        </ScrollView>
        {renderQuestionType()}
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="grow gap-4 px-4 pt-4"
      keyboardShouldPersistTaps="handled"
    >
      {controls}
      {content.kind === "multi_choice" ? (
        // FlashList in MultipleChoiceQuestion handles scrolling + virtualization.
        // Absolute, so that its height never follows its content: that would mount
        // every option eagerly and tank perf on flows with thousands of options.
        <View className="min-h-40 flex-1">
          <View className="absolute inset-0">{renderQuestionType()}</View>
        </View>
      ) : (
        <View className="flex-1">{renderQuestionType()}</View>
      )}
    </ScrollView>
  );
}
