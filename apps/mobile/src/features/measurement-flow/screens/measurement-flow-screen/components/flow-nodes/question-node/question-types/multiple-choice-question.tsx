import { FlashList } from "@shopify/flash-list";
import React, { useCallback, useMemo } from "react";
import { useWindowDimensions, View } from "react-native";
import {
  calculateGridLayout,
  GRID_CHAR_THRESHOLD,
  GRID_GAP,
} from "~/features/measurement-flow/screens/measurement-flow-screen/components/flow-nodes/question-node/question-types/utils/grid-layout";
import { useTranslation } from "~/shared/i18n";
import { FlowNode } from "~/shared/measurements/flow-node";
import { ChoiceButton } from "~/shared/ui/choice-button";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

interface MultipleChoiceQuestionProps {
  node: FlowNode;
  selectedValue: string;
  onSelect: (value: string) => void;
  disabledOptions?: string[];
  searchTerm?: string;
  /** Scrolls away with a long list. */
  listHeader?: React.ReactElement;
}

/** Up to this many options are drawn at once and share the height. More scroll by themselves. */
export const MAX_OPTIONS_AT_ONCE = 12;

const LARGE_ROWS = 4;
const isShort = (option: string) => option.length <= GRID_CHAR_THRESHOLD;

export function MultipleChoiceQuestion({
  node,
  selectedValue,
  onSelect,
  disabledOptions = [],
  searchTerm = "",
  listHeader,
}: MultipleChoiceQuestionProps) {
  const { t } = useTranslation("measurementFlow");
  const { width, height, fontScale } = useWindowDimensions();
  const content = node.content;

  const filteredOptions = useMemo(() => {
    const needle = searchTerm.trim().toLowerCase();
    if (!needle) return content.options ?? [];
    return content.options?.filter((option) => option.toLowerCase().includes(needle)) ?? [];
  }, [content.options, searchTerm]);

  const numOptions = filteredOptions.length;
  // Of all options: a search must not change the columns, which remounts the
  // list and, with large text, the search field in it.
  const { layout, columns, buttonWidth } = useMemo(
    () => calculateGridLayout(content.options ?? [], { width, height, fontScale }),
    [content.options, width, height, fontScale],
  );
  const isRows = layout === "rows";

  const handleOptionSelect = useCallback(
    (value: string) => {
      if (disabledOptions.includes(value)) return;
      // Optional questions toggle off when re-tapped; required ones stay set.
      const next = !content.required && selectedValue === value ? "" : value;
      onSelect(next);
    },
    [content.required, disabledOptions, onSelect, selectedValue],
  );

  const allAtOnce = (content.options?.length ?? 0) <= MAX_OPTIONS_AT_ONCE;

  const isLarge = allAtOnce && numOptions <= LARGE_ROWS && filteredOptions.every(isShort);

  const renderOption = (option: string, index = 0) => (
    <ChoiceButton
      key={`${index}-${option}`}
      look={isRows ? "row" : "chip"}
      isLast={index === numOptions - 1}
      label={option}
      selected={selectedValue === option}
      onPress={() => handleOptionSelect(option)}
      disabled={disabledOptions.includes(option)}
      style={{ width: buttonWidth }}
      className={cn(isRows ? allAtOnce && "grow" : "min-h-[60px] px-2")}
      textClassName={!isRows ? "text-[18px]" : isLarge ? "text-[26px]" : undefined}
    />
  );

  return (
    <View className={cn("gap-2", allAtOnce ? "grow" : "flex-1")}>
      {!allAtOnce ? (
        <View className="flex-1">
          <FlashList
            data={filteredOptions}
            renderItem={({ item, index }: { item: string; index: number }) =>
              renderOption(item, index)
            }
            keyExtractor={(item: string, index: number) => `${index}-${item}`}
            // A changed column count needs a new list.
            key={columns}
            numColumns={columns}
            ListHeaderComponent={listHeader}
            contentContainerStyle={{ paddingBottom: GRID_GAP }}
            ItemSeparatorComponent={() => <View style={{ height: isRows ? 0 : GRID_GAP }} />}
            keyboardShouldPersistTaps="handled"
            extraData={selectedValue}
          />
        </View>
      ) : isRows ? (
        <View className="grow">{filteredOptions.map(renderOption)}</View>
      ) : (
        <View className="grow" style={{ gap: GRID_GAP }}>
          {Array.from({ length: Math.ceil(numOptions / columns) }, (_, row) => (
            <View key={row} className="max-h-[96px] grow flex-row" style={{ gap: GRID_GAP }}>
              {filteredOptions
                .slice(row * columns, (row + 1) * columns)
                .map((option, i) => renderOption(option, row * columns + i))}
            </View>
          ))}
        </View>
      )}

      {disabledOptions.length > 0 && (
        <Text className="text-muted-foreground text-[15px]">
          {t("measurementFlow:questionTypes.multipleChoice.disabledHint")}
        </Text>
      )}
    </View>
  );
}
