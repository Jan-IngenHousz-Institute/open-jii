import React, { ReactNode } from "react";
import { View } from "react-native";

/** Holds the main action of a page in one place, under whatever scrolls. */
export function PageFooter({ children }: { children: ReactNode }) {
  return <View className="bg-background gap-2 px-[22px] py-3">{children}</View>;
}
