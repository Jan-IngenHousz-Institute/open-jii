import { acceptanceTime, consentCookie, readConsent, identityScope } from "./consent.ts";
import { shapeEvent, templateUrl, storeAttribution } from "./shape-event.ts";
import type { BrowserOptions, CapturedEvent } from "./shape-event.ts";

const layoutAttributes = new Set([
  "class",
  "style",
  "_cssText",
  "rel",
  "role",
  "type",
  "width",
  "height",
  "data-state",
  "data-slot",
]);

export function browserConfig(
  options: BrowserOptions,
  accepted: boolean,
  controller: AbortController,
  acceptedAt?: string,
) {
  const { environment, routeTemplate, service } = options;
  const identity = identityScope(options);
  const cookie = consentCookie(environment);
  const { signal } = controller;
  const current = () =>
    readConsent(document.cookie, cookie.name) === "accepted" &&
    acceptanceTime(cookie) === acceptedAt;
  let store: Parameters<typeof storeAttribution>[0] | undefined;
  const shape = shapeEvent(options, accepted, () => store?.sessionPersistence);
  return {
    api_host: "/ingest",
    debug: false,
    ui_host: "https://eu.posthog.com",
    person_profiles: "identified_only" as const,
    persistence: accepted ? ("localStorage+cookie" as const) : ("memory" as const),
    persistence_save_debounce_ms: 0,
    cross_subdomain_cookie: identity.shared,
    ...(identity.name ? { persistence_name: identity.name } : {}),
    consent_persistence_name: cookie.name,
    opt_out_capturing_persistence_type: "cookie" as const,
    opt_out_capturing_by_default: true,
    cookieless_mode: "on_reject" as const,
    cookie_expiration: 365,
    capture_pageview: true,
    capture_pageleave: true,
    autocapture: {
      element_attribute_ignorelist: [
        "href",
        "title",
        "aria-label",
        "placeholder",
        "alt",
        "src",
        "value",
      ],
    },
    mask_all_text: true,
    mask_all_element_attributes: service === "lab",
    capture_exceptions: {
      capture_unhandled_errors: true,
      capture_unhandled_rejections: true,
      capture_console_errors: false,
    },
    capture_dead_clicks: false,
    disable_capture_url_hashes: true,
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["token"],
    // The SDK also sends its raw initial URL in flags, outside before_send. Add safe attribution in shapeEvent.
    loaded: (sdk: Parameters<typeof storeAttribution>[0]) => {
      if (accepted) {
        store = sdk;
        storeAttribution(sdk, routeTemplate);
      }
    },
    save_referrer: false,
    save_campaign_params: false,
    disable_session_recording: !accepted || environment === "local",
    session_recording: {
      // Each local masking option takes precedence over the web project's setting.
      ...(service === "lab"
        ? {
            maskAllInputs: true,
            maskTextSelector: "*",
            blockSelector:
              "dialog,[role=dialog],[role=alertdialog],[role=listbox],[role=menu],[role=tooltip],[data-radix-popper-content-wrapper],[data-sonner-toast]",
            maskAllElementAttributes: false,
            maskAttributeFn: (name: string, value: string) =>
              layoutAttributes.has(name) ? value : "***",
          }
        : {}),
      captureCanvas: { recordCanvas: false },
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: <T extends { name: string }>(request: T) => ({
        ...request,
        name: templateUrl(request.name, routeTemplate),
      }),
    },
    enable_recording_console_log: false,
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    disable_web_experiments: true,
    capture_webmcp: false,
    disable_external_dependency_loading: false,
    strict_script_versioning: true,
    ...(!accepted ? { __extensionClasses: { toolbar: undefined } } : {}),
    fetch_options: {
      cache: "no-store" as const,
      credentials: "same-origin" as const,
      // PostHog copies these options at dispatch, after asynchronous compression.
      // Abort the whole instance so retries cannot revive an earlier acceptance.
      get signal() {
        if (accepted && !signal.aborted && !current()) controller.abort();
        return signal;
      },
    },
    before_send: <T extends CapturedEvent>(event: T | null): T | null =>
      signal.aborted ||
      (accepted ? !current() : readConsent(document.cookie, cookie.name) === "accepted")
        ? null
        : shape(event),
  };
}
