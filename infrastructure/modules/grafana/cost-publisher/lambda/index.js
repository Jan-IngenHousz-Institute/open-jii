// Handler only: AWS I/O. Which windows to ask Cost Explorer for, and how its answers become
// datapoints, live in @repo/monitoring, whose compiled output is copied to ./lib at build time.
import { CloudWatchClient, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import {
  CostExplorerClient,
  GetCostAndUsageCommand,
  GetCostForecastCommand,
} from "@aws-sdk/client-cost-explorer";

import services from "./cost-services.json" with { type: "json" };
// Imported directly rather than through a barrel, which would pull in the catalog module and
// its js-yaml dependency, which this function does not ship
import { costDatums, costRequests } from "./lib/cost.js";
import { batchByNamespace } from "./lib/forwarder.js";

// Cost Explorer answers from us-east-1 only, whichever region calls it.
const costExplorer = new CostExplorerClient({ region: "us-east-1" });
const cloudwatch = new CloudWatchClient({});

// PutMetricData accepts 1000 datapoints per call; stay well under the 1MB request cap
const BATCH_SIZE = 100;

async function allResults(request) {
  const results = [];
  let token;

  do {
    const page = await costExplorer.send(
      new GetCostAndUsageCommand({ ...request, NextPageToken: token }),
    );
    results.push(...(page.ResultsByTime ?? []));
    token = page.NextPageToken;
  } while (token);

  return results;
}

// A forecast that fails costs that one datapoint, not the day's and week's figures beside it;
// the run's log line names the error.
async function monthForecast(request) {
  if (request === null) {
    return { value: null, error: null };
  }

  try {
    const response = await costExplorer.send(new GetCostForecastCommand(request));
    const value = Number(response.Total?.Amount);
    return { value: Number.isFinite(value) ? value : null, error: null };
  } catch (error) {
    return { value: null, error: `${error.name}: ${error.message}` };
  }
}

export const handler = async () => {
  // A defaulted environment would label every datapoint with the wrong one.
  const environment = process.env.ENVIRONMENT;
  if (!environment) {
    throw new Error("ENVIRONMENT is required");
  }

  const now = new Date();
  const requests = costRequests(now);
  const forecast = await monthForecast(requests.forecast);

  const datums = costDatums({
    now,
    environment,
    services,
    usageByService: await allResults(requests.usageByService),
    totals: await allResults(requests.totals),
    forecast: forecast.value,
  });

  for (const batch of batchByNamespace(datums, BATCH_SIZE)) {
    await cloudwatch.send(
      new PutMetricDataCommand({ Namespace: batch.namespace, MetricData: batch.data }),
    );
  }

  console.log(JSON.stringify({ published: datums.length, forecastError: forecast.error }));
};
