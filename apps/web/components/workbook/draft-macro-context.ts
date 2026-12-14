"use client";

import { createContext } from "react";

import type { MacroLanguage } from "@repo/api/domains/macro/macro.schema";

export interface DraftMacro {
  macroId: string;
  language: MacroLanguage;
  code: string;
}

type RegisterDraftMacro = (cellId: string, macro: DraftMacro) => () => void;

export const DraftMacroContext = createContext<RegisterDraftMacro | null>(null);
