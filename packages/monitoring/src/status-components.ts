import type { StatusComponentId } from "./status-document.ts";

export type StatusRegion = "eu-central-1" | "us-east-1";

/** The identifiers that differ per environment; everything else a query names is fixed. */
export interface StatusConfig {
  environment: string;
  albArnSuffix: string;
  webDistributionId: string;
  kinesisStreamName: string;
}

/** The parts of the AWS SDK's `MetricDataQuery` the status queries use, so the package needs no SDK. */
export interface MetricDataQuery {
  Id: string;
  MetricStat?: {
    Metric: {
      Namespace: string;
      MetricName: string;
      Dimensions: { Name: string; Value: string }[];
    };
    Period: number;
    Stat: string;
  };
  Expression?: string;
  ReturnData?: boolean;
}

export const STATUS_SIGNAL_IDS = [
  "websiteRequests",
  "websiteFailedRequests",
  "databaseUp",
  "databricksUp",
  "albElb5xx",
  "albTarget5xx",
  "albRequests",
  "emailUp",
  "signInEmailsFailed",
  "ingestForwardingFailures",
  "streamForwardFailures",
  "streamForwards",
  "ingestRefusedPublishes",
  "ingestThrottled",
  "iotUp",
  "deliveryLatencyP95",
  "ingestIdle",
  "devicePublishesBeforeIdle",
  "collectorHeartbeat",
  "ingestIteratorAge",
  "ingestIteratorAgeFloor",
  "macroPlatformFailures",
  "macroLatencyP95",
  "macroBacklog",
  "exportsFailed",
] as const;

/** Also the `Id` of the signal's query, which CloudWatch requires to start with a lowercase letter. */
type StatusSignalId = (typeof STATUS_SIGNAL_IDS)[number];

/** Absent means CloudWatch had no datapoint in the signal's lookback. */
export type StatusReadings = Partial<Record<StatusSignalId, number>>;

/**
 * How a signal's datapoints inside its lookback become one reading. A count is summed. A
 * dependency check is the highest, so it reads down only when every check in its window failed. A
 * level is its newest point, so a recovered value stops counting as soon as the next one lands and
 * a one-minute spike lasts one minute. A floor is its lowest, which tells a jump from a climb.
 */
type SignalReduction = "sum" | "max" | "min" | "latest";

/** CloudFront publishes its metrics in us-east-1 whatever region serves the site. */
const CLOUDFRONT_REGION: StatusRegion = "us-east-1";

const HOME_REGION: StatusRegion = "eu-central-1";

/** One-minute points, the finest CloudWatch keeps for the AWS service metrics read here. */
const AWS_PERIOD_SECONDS = 60;

/** The backend checks every five minutes and the heartbeat export every half hour, so finer buckets would be mostly empty. */
const OPENJII_PERIOD_SECONDS = 300;

/** Every count rule reads this long a window, so one bad minute neither flaps the page nor lingers. */
export const RULE_WINDOW_MINUTES = 15;

/** The macro failures rule counts the last hour, since the heartbeat export reports them per half hour. */
export const MACRO_FAILURE_WINDOW_MINUTES = 60;

/**
 * The backend checks its dependencies every five minutes with a ten-second timeout, so ten minutes
 * holds two or three checks, and one slow answer between good ones does not show the platform down.
 */
export const DEPENDENCY_WINDOW_MINUTES = 10;

/** Iterator age lands every minute the pipeline reads, so a few minutes cover one CloudWatch has not filled yet. */
export const LAG_WINDOW_MINUTES = 5;

/** Reaches back past the pause a resuming reader takes, about ten minutes when a cluster restarts. */
export const ITERATOR_AGE_FLOOR_MINUTES = 20;

/**
 * The heartbeat export publishes every half hour. Latencies are stamped at the start of the bucket
 * they measure, so the newest is 30 to 60 minutes old, and 75 minutes tolerates delivery lag but
 * not a missed run, which reads as no latency. The collector heartbeat, stamped at the run, is what
 * shows a dead export.
 */
export const PIPELINE_WINDOW_MINUTES = 75;

/**
 * Device publishes from an hour to 45 minutes ago stand beside bronze's idle reading, as Ingest
 * Stalled (catalogue 89) reads them: the reading can be 35 minutes old, and a publish at least
 * five minutes before it had time to reach bronze, so a burst after a quiet spell is no stall.
 */
export const STALL_PUBLISHES_START_MINUTES = 60;
export const STALL_PUBLISHES_END_MINUTES = 45;

export interface StatusSignal {
  id: StatusSignalId;
  region: StatusRegion;
  periodSeconds: number;
  lookbackMinutes: number;
  /** Where the window ends, when it is not now: a reading of an earlier quarter of an hour, say. */
  endMinutesAgo?: number;
  reduce: SignalReduction;
  /** The query whose result is the reading. */
  query: MetricDataQuery;
  /** Queries the expression reads, fetched with ReturnData off. */
  inputs: MetricDataQuery[];
}

interface StatusComponentDefinition {
  id: StatusComponentId;
  /** Components not yet live are omitted from the document and cost no CloudWatch reads. */
  live: boolean;
  signals: StatusSignalId[];
}

export const STATUS_COMPONENTS: StatusComponentDefinition[] = [
  {
    id: "platform",
    live: true,
    signals: [
      "websiteRequests",
      "websiteFailedRequests",
      "databaseUp",
      "databricksUp",
      "albElb5xx",
      "albTarget5xx",
      "albRequests",
      "emailUp",
      "signInEmailsFailed",
      "exportsFailed",
    ],
  },
  {
    id: "data-intake",
    live: true,
    signals: [
      "ingestForwardingFailures",
      "streamForwardFailures",
      "streamForwards",
      "ingestRefusedPublishes",
      "ingestThrottled",
      "iotUp",
    ],
  },
  {
    id: "data-delivery",
    live: true,
    signals: [
      "deliveryLatencyP95",
      "ingestIdle",
      "devicePublishesBeforeIdle",
      "collectorHeartbeat",
      "ingestIteratorAge",
      "ingestIteratorAgeFloor",
      "databricksUp",
    ],
  },
  {
    id: "macro-processing",
    live: true,
    signals: ["macroPlatformFailures", "macroLatencyP95", "macroBacklog"],
  },
];

type QueryBuilder = (id: string, periodSeconds: number) => MetricDataQuery;

function metricRead(
  namespace: string,
  metric: string,
  stat: string,
  dimensions: [string, string][],
): QueryBuilder {
  return (id, periodSeconds) => ({
    Id: id,
    MetricStat: {
      Metric: {
        Namespace: namespace,
        MetricName: metric,
        Dimensions: dimensions.map(([Name, Value]) => ({ Name, Value })),
      },
      Period: periodSeconds,
      Stat: stat,
    },
  });
}

/** A SEARCH returns one series per match, so SUM folds them into the single series a reading needs. */
function searchSum(schema: string, filter: string): QueryBuilder {
  return (id, periodSeconds) => ({
    Id: id,
    Expression: `SUM(SEARCH('${schema} ${filter}', 'Sum', ${periodSeconds}))`,
  });
}

interface SignalTiming {
  region: StatusRegion;
  periodSeconds: number;
  lookbackMinutes: number;
  endMinutesAgo?: number;
  reduce: SignalReduction;
}

interface SignalDefinition extends SignalTiming {
  id: StatusSignalId;
  read: QueryBuilder;
  inputs?: MetricDataQuery[];
}

function define(definition: SignalDefinition): StatusSignal {
  const { id, region, periodSeconds, lookbackMinutes, endMinutesAgo, reduce, read, inputs } =
    definition;
  return {
    id,
    region,
    periodSeconds,
    lookbackMinutes,
    ...(endMinutesAgo === undefined ? {} : { endMinutesAgo }),
    reduce,
    query: read(id, periodSeconds),
    inputs: inputs ?? [],
  };
}

/** Every signal, live or not, with the queries it takes to read it in this environment. */
export function statusSignals(config: StatusConfig): StatusSignal[] {
  const environment: [string, string] = ["Environment", config.environment];
  const dependencyUp = (dependency: string) =>
    metricRead("OpenJII/Backend", "DependencyUp", "Minimum", [
      environment,
      ["Dependency", dependency],
    ]);
  const loadBalancer = (metric: string) =>
    metricRead("AWS/ApplicationELB", metric, "Sum", [["LoadBalancer", config.albArnSuffix]]);
  const distribution = (metric: string, stat: string) =>
    metricRead("AWS/CloudFront", metric, stat, [
      ["DistributionId", config.webDistributionId],
      ["Region", "Global"],
    ]);
  const stream = (metric: string, stat: string) =>
    metricRead("AWS/Kinesis", metric, stat, [["StreamName", config.kinesisStreamName]]);
  const heartbeat = (metric: string, stat: string, extra: [string, string][] = []) =>
    metricRead("OpenJII/Data", metric, stat, [environment, ...extra]);

  const dependencyCheck: SignalTiming = {
    region: HOME_REGION,
    periodSeconds: OPENJII_PERIOD_SECONDS,
    lookbackMinutes: DEPENDENCY_WINDOW_MINUTES,
    reduce: "max",
  };
  const awsCount: SignalTiming = {
    region: HOME_REGION,
    periodSeconds: AWS_PERIOD_SECONDS,
    lookbackMinutes: RULE_WINDOW_MINUTES,
    reduce: "sum",
  };
  const pipelineGauge: SignalTiming = {
    region: HOME_REGION,
    periodSeconds: OPENJII_PERIOD_SECONDS,
    lookbackMinutes: PIPELINE_WINDOW_MINUTES,
    reduce: "latest",
  };
  const cloudFrontCount = { ...awsCount, region: CLOUDFRONT_REGION };

  return [
    define({ ...cloudFrontCount, id: "websiteRequests", read: distribution("Requests", "Sum") }),
    define({
      ...cloudFrontCount,
      id: "websiteFailedRequests",
      // The error rate is a per-minute average, so averaging it again would let two failed requests
      // in a quiet minute outweigh a busy healthy one. Weighting by requests gives the window's rate.
      read: (id) => ({ Id: id, Expression: "websiteErrorRate * websiteRequests / 100" }),
      inputs: [
        {
          ...distribution("5xxErrorRate", "Average")("websiteErrorRate", AWS_PERIOD_SECONDS),
          ReturnData: false,
        },
      ],
    }),

    define({ ...dependencyCheck, id: "databaseUp", read: dependencyUp("database") }),
    define({ ...dependencyCheck, id: "databricksUp", read: dependencyUp("databricks") }),
    define({ ...awsCount, id: "albElb5xx", read: loadBalancer("HTTPCode_ELB_5XX_Count") }),
    define({ ...awsCount, id: "albTarget5xx", read: loadBalancer("HTTPCode_Target_5XX_Count") }),
    define({ ...awsCount, id: "albRequests", read: loadBalancer("RequestCount") }),

    define({ ...dependencyCheck, id: "emailUp", read: dependencyUp("email") }),
    // A log metric filter counts these, and a filtered count carries no dimension to default to 0.
    define({
      ...awsCount,
      id: "signInEmailsFailed",
      read: metricRead("OpenJII/Backend", "SignInEmailsFailed", "Sum", []),
    }),

    define({
      ...awsCount,
      id: "ingestForwardingFailures",
      read: searchSum("{AWS/IoT,ActionType,RuleName}", 'MetricName="Failure"'),
    }),
    // Only the measurement rules forward to the ingest stream, so the Kinesis action alone weighs
    // lost measurements against stored ones, without the lifecycle or sampling rules.
    define({
      ...awsCount,
      id: "streamForwardFailures",
      read: searchSum(
        "{AWS/IoT,ActionType,RuleName}",
        'MetricName="Failure" AND ActionType="Kinesis"',
      ),
    }),
    define({
      ...awsCount,
      id: "streamForwards",
      read: searchSum(
        "{AWS/IoT,ActionType,RuleName}",
        'MetricName="Success" AND ActionType="Kinesis"',
      ),
    }),
    define({
      ...awsCount,
      id: "ingestRefusedPublishes",
      // The broker's own failures only. A throttle is one client sending faster than its own limit,
      // which says nothing about the platform and would let any one device colour the public row.
      read: searchSum("{AWS/IoT,Protocol}", 'MetricName="PublishIn.ServerError"'),
    }),
    define({
      ...awsCount,
      id: "ingestThrottled",
      read: stream("WriteProvisionedThroughputExceeded", "Sum"),
    }),
    define({ ...dependencyCheck, id: "iotUp", read: dependencyUp("iot") }),

    define({
      ...pipelineGauge,
      id: "deliveryLatencyP95",
      // The whole trip, from the broker to the experiment table the API reads.
      read: heartbeat("BrokerToApiP95Seconds", "Maximum"),
    }),
    define({ ...pipelineGauge, id: "ingestIdle", read: heartbeat("IngestIdleMinutes", "Maximum") }),
    define({
      ...awsCount,
      id: "devicePublishesBeforeIdle",
      lookbackMinutes: STALL_PUBLISHES_START_MINUTES,
      endMinutesAgo: STALL_PUBLISHES_END_MINUTES,
      read: searchSum("{AWS/IoT,Protocol}", 'MetricName="PublishIn.Success" AND Protocol="MQTT"'),
    }),
    define({
      ...pipelineGauge,
      id: "collectorHeartbeat",
      reduce: "max",
      read: heartbeat("CollectorHeartbeat", "Maximum"),
    }),
    define({
      ...awsCount,
      id: "ingestIteratorAge",
      lookbackMinutes: LAG_WINDOW_MINUTES,
      // A reader that resumes after a pause can report a high age for the one minute it catches up in.
      reduce: "latest",
      read: stream("GetRecords.IteratorAgeMilliseconds", "Maximum"),
    }),
    define({
      ...awsCount,
      id: "ingestIteratorAgeFloor",
      lookbackMinutes: ITERATOR_AGE_FLOOR_MINUTES,
      reduce: "min",
      read: stream("GetRecords.IteratorAgeMilliseconds", "Maximum"),
    }),

    define({
      ...awsCount,
      id: "macroPlatformFailures",
      periodSeconds: OPENJII_PERIOD_SECONDS,
      lookbackMinutes: MACRO_FAILURE_WINDOW_MINUTES,
      read: heartbeat("MacroFailedRows", "Sum", [["Cause", "platform"]]),
    }),
    define({
      ...pipelineGauge,
      id: "macroLatencyP95",
      read: heartbeat("MacroLatencyP95Seconds", "Maximum"),
    }),
    define({
      ...pipelineGauge,
      id: "macroBacklog",
      read: heartbeat("MacroBacklogRows", "Maximum"),
    }),

    define({
      ...awsCount,
      id: "exportsFailed",
      periodSeconds: OPENJII_PERIOD_SECONDS,
      lookbackMinutes: MACRO_FAILURE_WINDOW_MINUTES,
      read: metricRead("OpenJII/Backend", "ExportsFailed", "Sum", [
        environment,
        ["Cause", "platform"],
      ]),
    }),
  ];
}

export interface RegionQueries {
  region: StatusRegion;
  /** The `MetricDataQueries` of one GetMetricData call, helper queries included. */
  queries: MetricDataQuery[];
  /** The longest lookback of the signals in this region, which sets the call's start time. */
  lookbackMinutes: number;
  /** How to turn each returned query into a reading, over its own lookback. */
  readings: Pick<
    StatusSignal,
    "id" | "periodSeconds" | "lookbackMinutes" | "endMinutesAgo" | "reduce"
  >[];
}

/**
 * The reads a run needs, one GetMetricData call per region, for the live components only. A signal
 * two components share, such as the Databricks check, is read once.
 */
export function statusQueries(config: StatusConfig): RegionQueries[] {
  const wanted = new Set(
    STATUS_COMPONENTS.filter((component) => component.live).flatMap(
      (component) => component.signals,
    ),
  );
  const signals = statusSignals(config).filter((signal) => wanted.has(signal.id));
  const regions = [...new Set(signals.map((signal) => signal.region))];

  return regions.map((region) => {
    const inRegion = signals.filter((signal) => signal.region === region);
    return {
      region,
      queries: inRegion.flatMap((signal) => [...signal.inputs, signal.query]),
      lookbackMinutes: Math.max(...inRegion.map((signal) => signal.lookbackMinutes)),
      readings: inRegion.map(({ id, periodSeconds, lookbackMinutes, endMinutesAgo, reduce }) => ({
        id,
        periodSeconds,
        lookbackMinutes,
        ...(endMinutesAgo === undefined ? {} : { endMinutesAgo }),
        reduce,
      })),
    };
  });
}
