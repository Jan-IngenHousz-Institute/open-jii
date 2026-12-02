"use client";

import { usePrincipalSession } from "@/components/auth/principal-context";
import { waitForCurrentSession } from "@/hooks/auth/is-current-session";
import { reloadExperimentDashboard } from "@/hooks/experiment/useExperimentDashboard/useExperimentDashboard";
import { useExperimentDashboardUpdate } from "@/hooks/experiment/useExperimentDashboardUpdate/useExperimentDashboardUpdate";
import { useAutosave } from "@/hooks/useAutosave";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useWatch } from "react-hook-form";

import type {
  ExperimentDashboard,
  ExperimentFilterWidget,
  UpdateExperimentDashboardBody,
} from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import {
  MAX_DASHBOARD_FILTERS,
  zExperimentDataChartFilters,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { classifyFilter } from "../../../data-filters/filter-operators";
import { useReportAutosaveStatus } from "../../../shared/autosave/autosave-status-context";
import type { DashboardFormValues } from "../../dashboard-form-shell";

// Module-scoped: inline arrows churn useAutosave's memo every render.
const stringifyDashboard = (v: DashboardFormValues) => JSON.stringify(v);

/** Whether every filter the dashboard holds is one a read takes, within the editors' shares. */
const hasReadableFilters = (v: DashboardFormValues) => {
  const filterWidgets = v.widgets.filter((widget) => widget.type === "filter");
  const isWithinShare = filterWidgets.length <= MAX_DASHBOARD_FILTERS;
  const areListsReadable = filterWidgets.every(({ config }) => !isListTooLong(config));
  const areTablesReadable = v.widgets.every(
    (widget) =>
      widget.type !== "table" ||
      zExperimentDataChartFilters.safeParse(widget.config.filters ?? []).success,
  );
  return isWithinShare && areListsReadable && areTablesReadable;
};

function isListTooLong({ column, operator, defaultValue }: ExperimentFilterWidget["config"]) {
  if (!column || !operator) {
    return false;
  }
  const result = classifyFilter({ column, operator, value: defaultValue });
  return result.status === "invalid" && result.reason === "tooManyValues";
}

type GetCopyLinks = (locale: string) => { id: string; name: string; href: string }[];

export interface DashboardCloseSave {
  userId: string | undefined;
  sessionId: string | undefined;
  flush: Promise<void>;
  dashboard: Promise<ExperimentDashboard>;
  getCopyLinks?: GetCopyLinks;
}

const pendingCloseSaves = new Map<string, DashboardCloseSave>();

function dashboardKey(experimentId: string, dashboardId: string) {
  return JSON.stringify([experimentId, dashboardId]);
}

export function getPendingDashboardCloseSave(experimentId: string, dashboardId: string) {
  return pendingCloseSaves.get(dashboardKey(experimentId, dashboardId));
}

interface UseDashboardAutosaveOptions {
  form: UseFormReturn<DashboardFormValues>;
  experimentId: string;
  dashboardId: string;
  /** The backend's `manage` gate; without it nothing saves and no status is reported. */
  enabled?: boolean;
  hasEditAccess?: () => boolean;
  onSaved?: (snapshot: DashboardFormValues) => void;
  onUnmountFlushed?: () => void;
  getCopyLinks?: GetCopyLinks;
}

export function useDashboardAutosave({
  form,
  experimentId,
  dashboardId,
  enabled = true,
  hasEditAccess,
  onSaved,
  onUnmountFlushed,
  getCopyLinks,
}: UseDashboardAutosaveOptions) {
  const values = useWatch({ control: form.control }) as DashboardFormValues;
  const queryClient = useQueryClient();
  const { userId, sessionId } = usePrincipalSession();
  const closing = useRef(false);
  const { mutateAsync } = useExperimentDashboardUpdate({
    experimentId,
    // A queued mutation may only start after the outgoing editor has unmounted.
    verifyBeforeDispatch: () =>
      closing.current ? waitForCurrentSession(queryClient, userId, sessionId) : undefined,
  });
  const [inFlightWidgetIds, setInFlightWidgetIds] = useState<ReadonlySet<string> | null>(null);
  const onUnmountFlushedRef = useRef(onUnmountFlushed);
  onUnmountFlushedRef.current = onUnmountFlushed;
  const getCopyLinksRef = useRef(getCopyLinks);
  getCopyLinksRef.current = getCopyLinks;

  const save = useCallback(
    async (snapshot: DashboardFormValues) => {
      const body: UpdateExperimentDashboardBody = {
        name: snapshot.name,
        description: snapshot.description,
        layout: snapshot.layout,
        widgets: snapshot.widgets,
      };
      setInFlightWidgetIds(new Set(snapshot.widgets.map((widget) => widget.id)));
      try {
        await mutateAsync({ id: experimentId, dashboardId, ...body });
        onSaved?.(snapshot);
      } finally {
        setInFlightWidgetIds(null);
      }
    },
    [mutateAsync, experimentId, dashboardId, onSaved],
  );

  const isReadable = hasReadableFilters(values);
  const isValid = useCallback(
    (snapshot: DashboardFormValues) => hasReadableFilters(snapshot) && (hasEditAccess?.() ?? true),
    [hasEditAccess],
  );
  const autosave = useAutosave<DashboardFormValues>({
    value: values,
    toKey: stringifyDashboard,
    save,
    enabled,
    isValid,
    flushOnUnmount: false,
  });
  const { flushIfPending } = autosave;
  useEffect(() => {
    closing.current = false;
    const key = dashboardKey(experimentId, dashboardId);
    return () => {
      closing.current = true;
      const flush = flushIfPending();
      void (flush ?? Promise.resolve()).then(() => onUnmountFlushedRef.current?.());
      if (!flush) return;

      const settledDashboard = flush.then(() =>
        reloadExperimentDashboard(queryClient, { dashboardId, experimentId, userId, sessionId }),
      );
      const closeSave = {
        userId,
        sessionId,
        flush,
        dashboard: settledDashboard,
        getCopyLinks: getCopyLinksRef.current,
      };
      pendingCloseSaves.set(key, closeSave);
      const clear = () => {
        if (pendingCloseSaves.get(key) === closeSave) pendingCloseSaves.delete(key);
      };
      void settledDashboard.then(clear, clear);
    };
  }, [dashboardId, experimentId, flushIfPending, queryClient, sessionId, userId]);
  useReportAutosaveStatus({
    status: enabled ? (isReadable ? autosave.status : "invalid") : null,
    error: autosave.error,
    hasUnsavedChanges: enabled && stringifyDashboard(values) !== autosave.savedKey,
  });
  return { ...autosave, inFlightWidgetIds };
}
