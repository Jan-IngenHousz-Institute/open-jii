// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { browserConfig } from "./browser/browser-config.ts";

const configuration = (accepted = true) =>
  browserConfig(
    { service: "web", environment: "prod", routeTemplate: (path) => path, events: {} },
    accepted,
    new AbortController().signal,
  );

describe("web browser configuration", () => {
  it("keeps dead-click capture off whatever the project settings say", () => {
    const config = configuration();

    expect(config.capture_dead_clicks).toBe(false);
  });

  it("masks the token query parameter in every URL it records", () => {
    const config = configuration();

    expect(config.mask_personal_data_properties).toBe(true);
    expect(config.custom_personal_data_properties).toEqual(["token"]);
  });

  describe("the session replay network mask", () => {
    const TOKEN = "eyJ2IjoxfQ.c2lnbmF0dXJl";
    const mask = (name: string) => {
      const config = configuration();
      const maskRequest = config.session_recording.maskCapturedNetworkRequestFn;
      return maskRequest({ name, method: "POST", initiatorType: "fetch" });
    };

    it("takes the token out of the unsubscribe API path", () => {
      expect(
        mask(`https://api.openjii.org/api/v1/notifications/email/unsubscribe/${TOKEN}`),
      ).toEqual({
        name: "https://api.openjii.org/api/v1/notifications/email/unsubscribe/[redacted]",
        method: "POST",
        initiatorType: "fetch",
      });
    });

    it("takes the token out of the page's query string", () => {
      expect(mask(`https://openjii.org/en-US/unsubscribe?token=${TOKEN}`).name).toBe(
        "https://openjii.org/en-US/unsubscribe",
      );
    });

    it("strips even non-token query parameters", () => {
      const name = "https://openjii.org/_next/static/chunks/main.js?v=2";

      expect(mask(name)).toEqual({
        name: name.split("?")[0],
        method: "POST",
        initiatorType: "fetch",
      });
    });
  });

  it("keeps credentials on same-origin requests", () => {
    expect(configuration().api_host).toBe("/ingest");
    expect(configuration().fetch_options.credentials).toBe("same-origin");
  });

  it("disables replay until accepted", () => {
    expect(configuration(false).disable_session_recording).toBe(true);
    expect(configuration().disable_session_recording).toBe(false);
  });
});
