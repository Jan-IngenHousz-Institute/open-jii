import type { Options } from "@contentful/rich-text-react-renderer";
import { documentToReactComponents } from "@contentful/rich-text-react-renderer";
import type { Block, Document, Node } from "@contentful/rich-text-types";
import { BLOCKS, INLINES, MARKS } from "@contentful/rich-text-types";
import React from "react";
import { Linking, View } from "react-native";
import { getEnvVar } from "~/shared/stores/environment-store";
import { Text } from "~/shared/ui/text";

export interface CtfRichTextProps {
  json: Document;
  textClass?: string;
  inline?: boolean;
}

// Contentful hyperlinks can be relative (e.g. "/about"). Passing those straight
// to Linking.openURL throws on Android ("No Activity found to handle Intent"),
// so resolve site-relative paths against the web base URL and swallow failures.
function openHyperlink(uri: string): void {
  let target = uri;
  if (uri.startsWith("/")) {
    // Defensive path: getEnvVar throws when the var is unset or storage hasn't
    // rehydrated yet, so treat the base as optional and never let resolving a
    // relative link crash the tap. Drop the link if we can't build a full URL.
    let base: string | undefined;
    try {
      base = getEnvVar("NEXT_AUTH_URI", false);
    } catch {
      base = undefined;
    }
    if (!base) return;
    target = `${base.replace(/\/$/, "")}${uri}`;
  }
  void Linking.openURL(target).catch((e) => console.warn("[ctf] failed to open url", e));
}

const makeInlineOptions = (textClass: string): Options => ({
  renderMark: {
    [MARKS.BOLD]: (text) => <Text className="font-semibold">{text}</Text>,
    [MARKS.ITALIC]: (text) => <Text className="italic">{text}</Text>,
    [MARKS.UNDERLINE]: (text) => <Text className="underline">{text}</Text>,
    [MARKS.CODE]: (text) => <Text className="font-mono">{text}</Text>,
  },
  renderNode: {
    [BLOCKS.PARAGRAPH]: (_node: Node, children: React.ReactNode) => (
      <Text className={textClass}>{children}</Text>
    ),
    [BLOCKS.HEADING_1]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.HEADING_2]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.HEADING_3]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.HEADING_4]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.HEADING_5]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.HEADING_6]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} font-semibold`}>{children}</Text>
    ),
    [BLOCKS.UL_LIST]: (_node: Node, children: React.ReactNode) => (
      <Text className={textClass}>{children}</Text>
    ),
    [BLOCKS.OL_LIST]: (_node: Node, children: React.ReactNode) => (
      <Text className={textClass}>{children}</Text>
    ),
    [BLOCKS.LIST_ITEM]: (_node: Node, children: React.ReactNode) => (
      <Text className={textClass}>
        {" • "}
        {children}
      </Text>
    ),
    [BLOCKS.QUOTE]: (_node: Node, children: React.ReactNode) => (
      <Text className={`${textClass} italic`}>{children}</Text>
    ),
    [BLOCKS.HR]: () => <Text className={textClass}>{" — "}</Text>,
    [INLINES.HYPERLINK]: (node: Node, children: React.ReactNode) => {
      const uri = (node.data as { uri?: string }).uri;
      if (!uri) return null;
      return (
        <Text className={`${textClass} underline`} onPress={() => openHyperlink(uri)}>
          {children}
        </Text>
      );
    },
  },
});

const makeOptions = (textClass: string): Options => ({
  renderMark: {
    [MARKS.BOLD]: (text) => <Text className="text-sm font-semibold leading-5">{text}</Text>,
    [MARKS.ITALIC]: (text) => <Text className="text-sm italic leading-5">{text}</Text>,
    [MARKS.UNDERLINE]: (text) => <Text className="text-sm leading-5 underline">{text}</Text>,
    [MARKS.CODE]: (text) => (
      <Text className="bg-muted rounded-sm px-1 font-mono text-sm leading-5">{text}</Text>
    ),
  },
  renderNode: {
    [BLOCKS.PARAGRAPH]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-1 text-sm leading-5 ${textClass}`}>{children}</Text>
    ),
    [BLOCKS.HEADING_1]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-2 text-[28px] font-semibold leading-[34px] ${textClass}`}>
        {children}
      </Text>
    ),
    [BLOCKS.HEADING_2]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-1.5 text-2xl font-semibold leading-[30px] ${textClass}`}>
        {children}
      </Text>
    ),
    [BLOCKS.HEADING_3]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-1 text-xl font-semibold leading-[26px] ${textClass}`}>{children}</Text>
    ),
    [BLOCKS.HEADING_4]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-1 text-lg font-semibold leading-6 ${textClass}`}>{children}</Text>
    ),
    [BLOCKS.HEADING_5]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-0.5 text-base font-semibold leading-[22px] ${textClass}`}>
        {children}
      </Text>
    ),
    [BLOCKS.HEADING_6]: (_node: Node, children: React.ReactNode) => (
      <Text className={`mb-0.5 text-sm font-semibold leading-5 ${textClass}`}>{children}</Text>
    ),
    [BLOCKS.UL_LIST]: (_node: Node, children: React.ReactNode) => (
      <View className="my-1 gap-0.5 pl-2">{children}</View>
    ),
    [BLOCKS.OL_LIST]: (node: Node) => (
      <View className="my-1 gap-0.5 pl-2">
        {(node as Block).content.map((item, i) => (
          <View key={i} className="flex-row items-start">
            <Text className={`mr-1.5 text-sm leading-5 ${textClass}`}>{`${i + 1}.`}</Text>
            <View className="flex-1">
              {documentToReactComponents(
                {
                  nodeType: BLOCKS.DOCUMENT,
                  data: {},
                  content: (item as Block).content,
                } as Document,
                makeOptions(textClass),
              )}
            </View>
          </View>
        ))}
      </View>
    ),
    [BLOCKS.LIST_ITEM]: (_node: Node, children: React.ReactNode) => (
      <View className="flex-row items-start">
        <Text className={`mr-1.5 text-sm leading-5 ${textClass}`}>{"•"}</Text>
        <View className="flex-1">{children}</View>
      </View>
    ),
    [BLOCKS.QUOTE]: (_node: Node, children: React.ReactNode) => (
      <View className="border-l-border my-1 border-l-[3px] pl-3 opacity-80">{children}</View>
    ),
    [BLOCKS.HR]: () => <View className="bg-border my-2 h-px" />,
    [BLOCKS.TABLE]: (_node: Node, children: React.ReactNode) => (
      <View className="border-border my-1 border">{children}</View>
    ),
    [BLOCKS.TABLE_ROW]: (_node: Node, children: React.ReactNode) => (
      <View className="border-b-border flex-row border-b">{children}</View>
    ),
    [BLOCKS.TABLE_HEADER_CELL]: (_node: Node, children: React.ReactNode) => (
      <View className="border-r-border bg-muted flex-1 border-r p-2">
        <Text className={`text-sm font-semibold leading-5 ${textClass}`}>{children}</Text>
      </View>
    ),
    [BLOCKS.TABLE_CELL]: (_node: Node, children: React.ReactNode) => (
      <View className="border-r-border flex-1 border-r p-2">
        <Text className={`text-sm leading-5 ${textClass}`}>{children}</Text>
      </View>
    ),
    [INLINES.HYPERLINK]: (node: Node, children: React.ReactNode) => {
      const uri = (node.data as { uri?: string }).uri;
      if (!uri) return null;
      return (
        <Text
          className="text-primary text-sm font-medium leading-5"
          onPress={() => openHyperlink(uri)}
        >
          {children}
        </Text>
      );
    },
  },
});

export function CtfRichText({
  json,
  textClass = "text-foreground",
  inline = false,
}: CtfRichTextProps) {
  const options = inline ? makeInlineOptions(textClass) : makeOptions(textClass);
  return <>{documentToReactComponents(json, options)}</>;
}
