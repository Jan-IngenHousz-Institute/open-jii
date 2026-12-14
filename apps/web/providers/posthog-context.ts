"use client";

import { createContext, useContext } from "react";

import { useFeatureFlag } from "@repo/analytics/react";

import type { createWebAnalytics } from "../lib/web-analytics";

export const PostHogContext = createContext<ReturnType<typeof createWebAnalytics> | null>(null);

export function usePostHog() {
  return useContext(PostHogContext);
}

export function useFeatureFlagEnabled(flag: string) {
  return useFeatureFlag(usePostHog(), flag);
}
