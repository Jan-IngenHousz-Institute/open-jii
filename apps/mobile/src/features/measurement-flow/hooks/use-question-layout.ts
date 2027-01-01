import { useWindowDimensions } from "react-native";

// A short landscape window has room for two phone-sized panes, but little
// height left for the answers below a question and its search field.
export function useQuestionLayout() {
  const { width, height } = useWindowDimensions();
  return { width, compact: width >= 600 && height < 500 };
}
