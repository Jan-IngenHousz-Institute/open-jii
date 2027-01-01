import { ChevronDown } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Input } from "~/shared/ui/Input";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

export interface DropdownOption {
  label: string;
  value: string;
  description?: string;
}

interface DropdownProps {
  label?: string;
  options: DropdownOption[];
  selectedValue?: string;
  onSelect: (value: string) => void;
  placeholder?: string;
}

export function Dropdown({
  label,
  options,
  selectedValue,
  onSelect,
  placeholder = "Select an option",
}: DropdownProps) {
  const themeColors = useThemeColors();

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const selectedOption = options.find((option) => option.value === selectedValue);

  const filteredOptions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return options.filter((option) =>
      [option.label, option.description ?? ""].some((text) => text.toLowerCase().includes(query)),
    );
  }, [options, searchQuery]);

  const close = () => {
    setIsOpen(false);
    setSearchQuery("");
  };

  return (
    <View className="mb-4">
      {label && <Text className="text-foreground mb-1.5 text-sm">{label}</Text>}

      <Pressable
        accessibilityRole="button"
        className="border-border min-h-12 flex-row items-center justify-between rounded-lg border px-3 py-2.5 active:opacity-70"
        onPress={() => setIsOpen(true)}
      >
        <Text
          className={cn("text-base", selectedOption ? "text-foreground" : "text-muted-foreground")}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </Text>
        <ChevronDown size={24} color={themeColors.foreground} />
      </Pressable>

      <Sheet visible={isOpen} onClose={close} title={label ?? placeholder}>
        <Input
          asBottomSheet
          placeholder={placeholder}
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCorrect={false}
          containerStyle={{ marginBottom: 0 }}
        />
        <View>
          {filteredOptions.map((option) => {
            const isSelected = selectedValue === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                className={cn(
                  "min-h-12 justify-center rounded-lg px-4 py-3 active:opacity-70",
                  isSelected && "bg-primary/10",
                )}
                onPress={() => {
                  onSelect(option.value);
                  close();
                }}
              >
                <Text
                  className={cn(
                    "text-base",
                    isSelected ? "text-primary font-semibold" : "text-foreground",
                  )}
                >
                  {option.label}
                </Text>
                {option.description ? (
                  <Text
                    className={cn(
                      "mt-1 text-sm",
                      isSelected ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {option.description}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}
