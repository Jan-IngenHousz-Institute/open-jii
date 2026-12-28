import type * as React from "react";

import { useTranslation } from "@repo/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";

import { AssistantChats } from "./assistant-chats";
import { AssistantMemories } from "./assistant-memories";

interface AssistantListsProps extends React.ComponentProps<typeof AssistantChats> {
  /** The list to open with. */
  first: "chats" | "memory";
}

const CONTENT = "min-h-0 overflow-y-auto";

/** What the researcher kept: earlier chats, and what the assistant remembers. */
export function AssistantLists({ first, ...chats }: AssistantListsProps) {
  const { t } = useTranslation("assistant");
  return (
    <Tabs defaultValue={first} className="flex min-h-0 flex-1 flex-col">
      <TabsList className="mx-4 mt-3">
        <TabsTrigger value="chats">{t("lists.chats")}</TabsTrigger>
        <TabsTrigger value="memory">{t("lists.memory")}</TabsTrigger>
      </TabsList>
      <TabsContent value="chats" className={CONTENT}>
        <AssistantChats {...chats} />
      </TabsContent>
      <TabsContent value="memory" className={CONTENT}>
        <AssistantMemories
          userId={chats.userId}
          canSwitch={chats.canSwitch}
          onOpenChat={chats.onOpen}
        />
      </TabsContent>
    </Tabs>
  );
}
