import { use } from "react";
import type { ComponentProps } from "react";
import {
  Text as NativeText,
  TextInput as NativeTextInput,
  unstable_TextAncestorContext as TextAncestorContext,
} from "react-native";
import { useInputAccent } from "~/shared/ui/hooks/use-input-accent";

const NAMES_A_FONT = /(?:^|\s)font-/;

// React Native has no inherited default font. The class is only added when no
// other `font-*` is present, because the stylesheet order decides a conflict.
function withDefaultFont(className: string | undefined): string {
  if (!className) return "font-sans";
  return NAMES_A_FONT.test(className) ? className : `font-sans ${className}`;
}

/** Text in the platform font. Nested text keeps the font of the text around it. */
export function Text({ className, ...props }: ComponentProps<typeof NativeText>) {
  const isNested = use(TextAncestorContext);
  return <NativeText {...props} className={isNested ? className : withDefaultFont(className)} />;
}

export function TextInput({ className, ...props }: ComponentProps<typeof NativeTextInput>) {
  return (
    <NativeTextInput {...useInputAccent()} {...props} className={withDefaultFont(className)} />
  );
}
