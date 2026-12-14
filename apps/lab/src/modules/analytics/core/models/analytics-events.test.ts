// @vitest-environment happy-dom
import { expect, it } from "vitest";

import { shapeEvent } from "@repo/analytics/browser/shape-event";

import { analyticsEvents, analyticsPage } from "./analytics-events.ts";

it.each(["%2F", "%252f", "%20", "%26", "%3F", "%23", "+"])(
  "keeps an escaped Lab tag private with %s",
  (separator) => {
    const path = "/assets/Fixture" + separator + "Tail?q=secret%20suffix";
    const shape = shapeEvent(
      {
        service: "lab",
        environment: "prod",
        events: analyticsEvents,
        routeTemplate: analyticsPage,
      },
      true,
    );
    const url = "https://lab.openjii.org" + path;
    const event = shape({
      event: "$exception",
      properties: {
        $current_url: url,
        $pathname: path,
        $exception_list: [
          {
            value: "GET " + path + " failed",
            stacktrace: { frames: [{ filename: url, abs_path: path }] },
          },
        ],
      },
    });
    expect(event?.properties.$current_url).toBe("https://lab.openjii.org/assets/:tag");
    expect(event?.properties.$pathname).toBe("/assets/:tag");
    expect(JSON.stringify(event)).not.toMatch(/Fixture|Tail|secret|suffix/);
  },
);
