"use client";

import { MessageCircle } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { useAssistant } from "./assistant-context";

export function AssistantButton() {
  const { t } = useTranslation("assistant");
  const assistant = useAssistant();
  if (!assistant) return null;

  const { isOpen, open, close, buttonRef } = assistant;
  return (
    <Button
      ref={buttonRef}
      variant={isOpen ? "secondary" : "ghost"}
      size="sm"
      aria-expanded={isOpen}
      aria-label={t("title")}
      title={t("title")}
      onClick={isOpen ? close : open}
    >
      <MessageCircle className="size-4" aria-hidden />
      <span className="hidden lg:inline">{t("title")}</span>
    </Button>
  );
}
