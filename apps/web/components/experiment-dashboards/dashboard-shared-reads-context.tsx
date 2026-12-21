"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import type { ExperimentDashboardWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import type {
  ExperimentDataAggregation,
  ExperimentDataFilter,
  ExperimentDataJoin,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentChartDataConfig,
  ExperimentVisualization,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import {
  DashboardVisualizationIds,
  useLinkedVisualizations,
} from "../../hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useTableRowCounts } from "../../hooks/experiment/useTableRowCounts/useTableRowCounts";
import { drawsFromBuckets } from "../experiment-visualizations/charts/cartesian/zoom-read-plan";
import { readColumnsOf } from "../experiment-visualizations/charts/data/data-sources";
import { readFiltersOf, useDashboardFilterResolver } from "./dashboard-filters-context";

/** One request serving every visualization on a table with the same filters. */
export interface SharedRead {
  tableName: string;
  columns: string[];
  filters: ExperimentDataFilter[] | undefined;
  orderBy: string | undefined;
}

/** What one chart would read on its own. */
export interface OwnRead {
  join?: ExperimentDataJoin;
  tableName: string;
  columns: string[];
  filters: ExperimentDataFilter[] | undefined;
  aggregation: ExperimentDataAggregation | undefined;
}

/** A group waiting on its table's size, since one of its charts may leave it to read buckets. */
export const SHARED_READ_PENDING = "pending";

type SharedReadPlan = SharedRead | typeof SHARED_READ_PENDING;

type FilterResolver = (tableName: string) => ExperimentDataFilter[];
type RowCounter = ((tableName: string) => number) | undefined;

interface GroupMember {
  id: string;
  columns: string[];
  x: string | undefined;
}

interface ReadGroup {
  tableName: string;
  filters: ExperimentDataFilter[] | undefined;
  members: GroupMember[];
  isPending: boolean;
}

const DashboardSharedReadsContext = createContext<Map<string, SharedReadPlan> | null>(null);
const NO_PLANS = new Map<string, SharedReadPlan>();

interface DashboardSharedReadsProviderProps {
  experimentId: string;
  widgets: ExperimentDashboardWidget[];
  children: ReactNode;
}

/**
 * Plans one read per (table, filters) group across the dashboard's
 * visualization widgets, from the visualization index the widgets already
 * load. Charts then share a query key instead of each fetching their own
 * projection of the same rows.
 */
export function DashboardSharedReadsProvider({
  experimentId,
  widgets,
  children,
}: DashboardSharedReadsProviderProps) {
  // Subscribe only: the first widget to come into view fetches the index, and
  // a dashboard nobody scrolls issues no request at all.
  const visualizationIds = useVisualizationIds(widgets);
  const { charts, isPlaceholderData } = useLinkedVisualizations(
    experimentId,
    visualizationIds,
    "plan",
  );
  const filtersFor = useDashboardFilterResolver();
  const rowCountOf = useTableRowCounts(experimentId, charts !== undefined);

  const last = useRef<{ experimentId: string; plans: Map<string, SharedReadPlan> } | null>(null);
  const plans = useMemo(() => {
    if (!charts) return NO_PLANS;
    const previous =
      isPlaceholderData && last.current?.experimentId === experimentId
        ? last.current.plans
        : undefined;
    return planSharedReads(charts, visualizationIds, filtersFor, rowCountOf, previous);
  }, [charts, visualizationIds, filtersFor, rowCountOf, experimentId, isPlaceholderData]);
  useLayoutEffect(() => {
    last.current = { experimentId, plans };
  }, [experimentId, plans]);

  return (
    <DashboardSharedReadsContext.Provider value={plans}>
      <DashboardVisualizationIds.Provider value={visualizationIds}>
        {children}
      </DashboardVisualizationIds.Provider>
    </DashboardSharedReadsContext.Provider>
  );
}

/**
 * The shared read covering a chart's own read, pending while its group waits on a table's size,
 * or undefined when the chart is outside a dashboard, alone on its table, or would read something
 * the plan does not carry. Any mismatch means the chart fetches alone.
 */
export function useDashboardSharedRead(
  visualizationId: string,
  own: OwnRead,
): SharedReadPlan | undefined {
  const plans = useContext(DashboardSharedReadsContext);
  const plan = own.join ? undefined : plans?.get(visualizationId);
  if (plan === undefined || plan === SHARED_READ_PENDING) {
    return plan;
  }
  return covers(plan, own) ? plan : undefined;
}

/** True when the aggregation would change the row set, the data hook's own rule. */
export function isAggregationActive(aggregation: ExperimentDataAggregation | undefined): boolean {
  const groupBy = (aggregation?.groupBy ?? []).filter((item) => item.column.length > 0);
  const functions = (aggregation?.functions ?? []).filter((item) => item.column.length > 0);
  return groupBy.length > 0 || functions.length > 0;
}

export function dashboardVisualizationIds(widgets: ExperimentDashboardWidget[]) {
  return Array.from(
    new Set(
      widgets.flatMap((widget) =>
        widget.type === "visualization" && widget.config.visualizationId
          ? [widget.config.visualizationId]
          : [],
      ),
    ),
  ).sort();
}

/**
 * Keyed on widget CONTENT, not array identity: the editor form emits a fresh
 * widgets array on every keystroke in any widget.
 */
function useVisualizationIds(widgets: ExperimentDashboardWidget[]): string[] {
  const ids = dashboardVisualizationIds(widgets);
  const signature = ids.join("|");

  const ref = useRef<{ signature: string; ids: string[] } | null>(null);
  if (ref.current?.signature !== signature) {
    ref.current = { signature, ids };
  }
  return ref.current.ids;
}

function planSharedReads(
  index: ExperimentVisualization[],
  visualizationIds: string[],
  filtersFor: FilterResolver,
  rowCountOf: RowCounter,
  previous?: Map<string, SharedReadPlan>,
): Map<string, SharedReadPlan> {
  const byId = new Map(index.map((visualization) => [visualization.id, visualization]));
  const groups = new Map<string, ReadGroup>();
  const plans = new Map<string, SharedReadPlan>();

  for (const id of visualizationIds) {
    const visualization = byId.get(id);
    // Trace arrays can use up the read's byte limit before scalar charts get their rows.
    if (!visualization || visualization.chartType === "trace") {
      continue;
    }
    // A chart drawn from buckets reads its own, so its columns stay out of the group's read.
    const bucketed = drawsFromBuckets(
      visualization,
      rowCountOf?.(visualization.dataConfig.tableName),
    );
    if (bucketed === true) {
      continue;
    }
    const member = memberOf(id, visualization.dataConfig, filtersFor);
    if (!member) {
      continue;
    }
    // Dropping a sibling's columns would start another read and unmount
    // the chart, even when the incoming link needs exactly those columns.
    const prior = previous?.get(id);
    if (
      bucketed === false &&
      prior &&
      prior !== SHARED_READ_PENDING &&
      covers(prior, { ...member, aggregation: visualization.dataConfig.aggregation })
    ) {
      plans.set(id, prior);
      continue;
    }
    const key = `${member.tableName}\n${JSON.stringify(member.filters ?? [])}`;
    const group = groups.get(key) ?? {
      tableName: member.tableName,
      filters: member.filters,
      members: [],
      isPending: false,
    };
    group.members.push(member);
    group.isPending ||= bucketed === undefined;
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    // A group of one gains nothing and would only change that chart's key.
    if (group.members.length < 2) {
      continue;
    }
    if (group.isPending) {
      for (const member of group.members) {
        plans.set(member.id, SHARED_READ_PENDING);
      }
      continue;
    }
    const plan: SharedRead = {
      tableName: group.tableName,
      columns: Array.from(new Set(group.members.flatMap((member) => member.columns))).sort(),
      filters: group.filters,
      orderBy: commonestX(group.members),
    };
    for (const member of group.members) {
      plans.set(member.id, plan);
    }
  }
  return plans;
}

function memberOf(
  id: string,
  dataConfig: ExperimentChartDataConfig,
  filtersFor: FilterResolver,
): (GroupMember & Pick<ReadGroup, "tableName" | "filters">) | undefined {
  const canJoinGroup =
    Boolean(dataConfig.tableName) &&
    !dataConfig.join &&
    !isAggregationActive(dataConfig.aggregation);
  if (!canJoinGroup) {
    return undefined;
  }
  const columns = readColumnsOf(dataConfig.dataSources);
  if (columns.length === 0) {
    return undefined;
  }
  const { filters } = readFiltersOf(dataConfig.filters, filtersFor(dataConfig.tableName));
  const x = dataConfig.dataSources.find(
    (source) => source.role === "x" && source.columnName.length > 0,
  )?.columnName;
  return { id, tableName: dataConfig.tableName, filters, columns, x };
}

function commonestX(members: GroupMember[]): string | undefined {
  const counts = new Map<string, number>();
  for (const member of members) {
    if (member.x !== undefined) {
      counts.set(member.x, (counts.get(member.x) ?? 0) + 1);
    }
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [column, count] of counts) {
    if (count > bestCount) {
      best = column;
      bestCount = count;
    }
  }
  return best;
}

function covers(plan: SharedRead, own: OwnRead): boolean {
  const sameTable = plan.tableName === own.tableName;
  if (!sameTable || own.join || isAggregationActive(own.aggregation)) {
    return false;
  }
  if (JSON.stringify(plan.filters ?? []) !== JSON.stringify(own.filters ?? [])) {
    return false;
  }
  const available = new Set(plan.columns);
  return own.columns.every((column) => available.has(column));
}
