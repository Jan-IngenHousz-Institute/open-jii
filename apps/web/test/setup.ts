import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { Fragment, createElement } from "react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import { server } from "./msw/server";

// `useDebounce` puts a fixed 300ms in front of every search result, so a
// `waitFor` on one spends a third of the 1000ms default before the query can
// even start. That holds locally and blows the budget on a loaded CI runner.
// Only failing assertions wait the full timeout; passing ones return at once.
configure({ asyncUtilTimeout: 5000 });

beforeAll(() => {
  server.listen({ onUnhandledRequest: "warn" });
});

afterEach(() => {
  server.resetHandlers();
  cleanup();
  vi.clearAllMocks();
  // `isolate: false` shares one jsdom, so stored preferences (the JSON format
  // style, the sidebar) survive into later files and silently change what they
  // render. Whoever runs first would otherwise decide the rest of the suite.
  try {
    window.localStorage.clear();
    document.cookie = "sidebar_state=; Path=/; Max-Age=0";
  } catch {
    // Storage can be unavailable; nothing to reset then.
  }
});

afterAll(() => {
  server.close();
  // `isolate: false` shares the module cache across files in a worker.
  // Flushing it between files stops one file's `vi.mock` from poisoning
  // the next. See apps/web/TESTING.md for the full rationale.
  vi.resetModules();
});

// jsdom is missing these; Radix / cmdk / charts all touch them.
global.ResizeObserver = class ResizeObserver {
  observe() {
    // noop
  }
  unobserve() {
    // noop
  }
  disconnect() {
    // noop
  }
};
Element.prototype.scrollIntoView = vi.fn();
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();

// Quill measures the selection whenever it takes focus.
Range.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  toJSON: () => ({}),
});

// jsdom lacks canvas + SVGPathElement.getTotalLength; Plotly probes both.
if (typeof SVGPathElement !== "undefined") {
  Object.defineProperty(SVGPathElement.prototype, "getTotalLength", {
    configurable: true,
    value: vi.fn(() => 0),
  });
}
Object.defineProperty(HTMLCanvasElement.prototype, "toDataURL", {
  configurable: true,
  value: vi.fn(() => "data:,"),
});
Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
  configurable: true,
  value: vi.fn((cb: (blob: Blob | null) => void) => cb(new Blob())),
});
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value: vi.fn(() => ({
    fillStyle: "",
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray() })),
    createImageData: vi.fn(() => ({ data: new Uint8ClampedArray() })),
    putImageData: vi.fn(),
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    measureText: vi.fn(() => ({ width: 0 })),
    transform: vi.fn(),
    setTransform: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
  })),
});
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Hoisted so `next/navigation`'s factory and the `beforeEach` below
// share the same reference.
const { mockRouter } = vi.hoisted(() => ({
  mockRouter: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
    bfcacheId: "test-bfcache",
  },
}));

vi.mock("@repo/i18n", () => ({
  useTranslation: (namespace = "common") => ({
    t: (key: string, options?: Record<string, unknown>) =>
      (key === "signInMethods.passkeysCount" ||
        key === "sharing.collaboratorCount" ||
        key === "workbooks.publishVersionUsedBy" ||
        key === "iot.calibration.detail.releaseHint" ||
        key === "iot.calibration.sitting.review" ||
        key === "organizations.transfer.deviceExperimentsWarning") &&
      typeof options?.count === "number"
        ? `${key}:${options.count}`
        : (key === "workbooks.publishVersionConfirmTitle" ||
              key === "workbooks.versionPublished") &&
            typeof options?.version === "number"
          ? `${key}:${options.version}`
          : namespace === "navigation" &&
              key === "commandPalette.result.inParent" &&
              typeof options?.title === "string"
            ? `in ${options.title}`
            : namespace !== "common" && key === "organizations.types.research_institute"
              ? `${namespace}:${key}`
              : key === "joinCode.redeemed" && typeof options?.joined === "number"
                ? `${key}:${options.joined}`
                : key === "common.filterChip" &&
                    typeof options?.filter === "string" &&
                    typeof options.value === "string"
                  ? `${key}:${options.filter}:${options.value}`
                  : key === "workbooks.duplicateName" && typeof options?.name === "string"
                    ? `Fork of ${options.name}`
                    : (key === "unsubscribe.done.body" || key === "unsubscribe.undone.body") &&
                        typeof options?.category === "string"
                      ? `${key}:${options.category}`
                      : key.startsWith("signInMethods.") && options
                        ? [
                            key,
                            ...["email", "login", "orcidId", "provider"].flatMap((name) =>
                              typeof options[name] === "string" ? [options[name]] : [],
                            ),
                          ].join(":")
                        : key === "editor.inspector.openChartCopyNamed"
                          ? `${key}:${String(options?.name)}`
                          : key === "errors.missingColumn"
                            ? `${key}:${String(options?.column)}`
                            : key.startsWith("settings.ProfileInformationCard.") && options
                              ? [
                                  key,
                                  ...["interest", "label", "number", "max", "count"].flatMap(
                                    (name) => {
                                      const value = options[name];
                                      return typeof value === "string" || typeof value === "number"
                                        ? [String(value)]
                                        : [];
                                    },
                                  ),
                                ].join(":")
                              : (key.startsWith("settings.OrcidImport.") ||
                                    key.startsWith("settings.OrcidIdCard.")) &&
                                  options
                                ? [
                                    key,
                                    ...[
                                      "count",
                                      "field",
                                      "max",
                                      "country",
                                      "labels",
                                      "items",
                                      "date",
                                      "name",
                                    ].flatMap((name) => {
                                      const value = options[name];
                                      return typeof value === "string" || typeof value === "number"
                                        ? [String(value)]
                                        : [];
                                    }),
                                  ].join(":")
                                : key.startsWith("organizations.ror.") && options
                                  ? [
                                      key,
                                      ...["count", "name", "organization", "field"].flatMap(
                                        (name) => {
                                          const value = options[name];
                                          return typeof value === "string" ||
                                            typeof value === "number"
                                            ? [String(value)]
                                            : [];
                                        },
                                      ),
                                    ].join(":")
                                  : (key.startsWith("errors.reason.") ||
                                        key.startsWith("errors.reasonNotComputed.") ||
                                        key.startsWith("iot.devices.firmware.flashes.") ||
                                        key.startsWith("iot.groups.bench.flash.") ||
                                        key.startsWith("iot.groups.bench.credentials.") ||
                                        key.startsWith("iot.devices.firmware.flash.") ||
                                        key.startsWith("iot.calibration.sitting.flash.") ||
                                        key.startsWith("iot.calibration.sitting.notJoined.") ||
                                        key.startsWith("iot.calibration.sitting.boot.") ||
                                        key.startsWith("iot.devices.unitLookup.mayBe") ||
                                        key === "iot.devices.flashUnit.goOnAs" ||
                                        key === "iot.devices.flashUnit.identified" ||
                                        key === "iot.devices.flashUnit.loseImage" ||
                                        key === "iot.devices.flashUnit.matched" ||
                                        key === "iot.devices.flashUnit.mayNotFlash" ||
                                        key.startsWith("iot.devices.flashUnit.otherFamily") ||
                                        key === "iot.devices.flashUnit.unregistered" ||
                                        key === "iot.calibration.run.reviewedBy" ||
                                        key === "iot.calibration.run.reportedBy" ||
                                        key.startsWith("iot.calibration.versions.") ||
                                        key.startsWith("iot.calibration.recalibration.") ||
                                        key === "iot.calibration.detail.released" ||
                                        key === "iot.calibration.runs.definition" ||
                                        key === "iot.calibration.runsTab.chartNewest" ||
                                        key === "iot.calibration.detail.draftNext" ||
                                        key === "iot.calibration.detail.newVersionSuccess" ||
                                        key === "iot.calibration.trial.chooseHint" ||
                                        key === "iot.calibration.trial.draftOption" ||
                                        key === "iot.calibration.trial.releasedOptionHint" ||
                                        key === "iot.calibration.connect.runsVersion" ||
                                        key === "iot.calibration.write.replacedSince" ||
                                        key === "iot.calibration.sitting.prepare.nameTooLong" ||
                                        key === "iot.calibration.sitting.prepare.nameUnwritable" ||
                                        key ===
                                          "iot.calibration.sitting.whichDeviceUncomparableHint" ||
                                        key === "iot.calibration.connect.outsideVersion" ||
                                        key === "iot.calibration.connect.outsideDraft" ||
                                        key === "iot.calibration.connect.outsideDraftUnreported" ||
                                        key === "iot.calibration.connect.roleOtherName") &&
                                      options
                                    ? [key, ...Object.values(options).map(String)].join(":")
                                    : key === "iot.devices.benchReference.setBy" && options
                                      ? [key, String(options.name), String(options.date)].join(":")
                                      : key.startsWith("iot.calibration.connect.roleNamed") &&
                                          options
                                        ? [key, options.name, options.revision]
                                            .filter((part) => part !== undefined)
                                            .map(String)
                                            .join(":")
                                        : key,
    i18n: { language: "en-US", changeLanguage: vi.fn() },
  }),
  useCurrentLocale: () => "en-US",
  defaultLocale: "en-US",
  locales: ["en-US"],
  isKnownLocale: (locale: string) => ["en-US", "de-DE"].includes(locale),
  namespaces: ["common", "questionCard", "registration", "settings", "experiments"],
  createInstance: vi.fn(() => ({
    use: vi.fn().mockReturnThis(),
    init: vi.fn().mockResolvedValue(undefined),
    t: (key: string) => key,
  })),
  initTranslations: vi.fn().mockResolvedValue({
    i18n: { t: (key: string) => key },
    resources: {},
  }),
}));

vi.mock("@repo/i18n/client", () => ({
  useTranslation: (_ns?: string) => ({
    t: (key: string) => key,
    i18n: { language: "en-US", changeLanguage: vi.fn() },
  }),
  // The key stands in for the sentence, and the slots are rendered after it: a sentence
  // whose values are interactive is only reachable in a test if they actually mount.
  Trans: ({
    i18nKey,
    children,
    components,
  }: {
    i18nKey?: string;
    children?: ReactNode;
    components?: Record<string, ReactNode>;
  }) =>
    children ??
    createElement(
      Fragment,
      null,
      i18nKey ?? null,
      ...Object.entries(components ?? {}).map(([slot, node]) =>
        createElement(Fragment, { key: slot }, node),
      ),
    ),
}));

vi.mock("@repo/i18n/server", () => {
  const initTranslations = vi.fn().mockResolvedValue({
    t: (key: string) => key,
    i18n: { t: (key: string) => key },
    resources: {},
  });
  const loadNamespaceBundles = vi.fn().mockResolvedValue({});
  return { default: initTranslations, initTranslations, loadNamespaceBundles };
});

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => mockRouter),
  usePathname: vi.fn(() => "/platform/experiments"),
  useSearchParams: vi.fn(() => new URLSearchParams()),
  useParams: vi.fn(() => ({ locale: "en-US" })),
  redirect: vi.fn(),
  notFound: vi.fn(),
  // Real next/navigation re-exports a RURP subclass; tests construct one via
  // `new nav.ReadonlyURLSearchParams(qs)` to feed mockReturnValue without casts.
  ReadonlyURLSearchParams: URLSearchParams,
}));

// clearAllMocks leaves per-test mockReturnValue(...) in place; re-apply
// defaults here. Files that partially re-mock next/navigation get caught
// because the proxy throws on access to exports the factory didn't return.
beforeEach(async () => {
  // List URL state reads the live location, and `openOnUrl` writes it, so a
  // previous test's query would otherwise leak into this one.
  window.history.replaceState(null, "", "/platform/experiments");
  try {
    const nav = await import("next/navigation");
    vi.mocked(nav.useRouter).mockReturnValue(mockRouter);
    vi.mocked(nav.usePathname).mockReturnValue("/platform/experiments");
    vi.mocked(nav.useSearchParams).mockReturnValue(new nav.ReadonlyURLSearchParams());
    vi.mocked(nav.useParams).mockReturnValue({ locale: "en-US" });
  } catch {
    // Partial override; leave it alone.
  }
  try {
    const { authClient } = await import("@repo/auth/client");
    if (!vi.isMockFunction(authClient.listAccounts)) return;
    vi.mocked(authClient.listAccounts).mockResolvedValue({ data: [], error: null });
    vi.mocked(authClient.accountInfo).mockResolvedValue({ data: null, error: null });
    vi.mocked(authClient.linkSocial).mockResolvedValue({ data: null, error: null });
    vi.mocked(authClient.unlinkAccount).mockResolvedValue({ data: { status: true }, error: null });
    vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValue({
      data: { success: true },
      error: null,
    });
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValue({
      data: { success: true },
      error: null,
    });
  } catch {
    // Partial override; leave it alone.
  }
});

vi.mock("next/headers", () => ({
  headers: vi.fn(() =>
    Promise.resolve({
      get: vi.fn().mockReturnValue("/platform/experiments"),
    }),
  ),
  cookies: vi.fn(() =>
    Promise.resolve({
      get: vi.fn(),
      set: vi.fn(),
      delete: vi.fn(),
    }),
  ),
  draftMode: vi.fn(() => Promise.resolve({ isEnabled: false })),
}));

vi.mock("~/app/actions/auth", () => ({
  auth: vi.fn().mockResolvedValue(null),
  providerMap: [],
  handleRegister: vi.fn(),
}));

vi.mock("~/app/actions/revalidate", () => ({
  revalidateAuth: vi.fn(),
}));

vi.mock("@repo/auth/client", () => ({
  cancelPasskeyCeremony: vi.fn(),
  hasExpiredOAuthRequest: () => false,
  hasOAuthRequest: () => false,
  didFollowAppRedirect: () => false,
  authClient: {
    signOut: vi.fn().mockResolvedValue({ data: null, error: null }),
    emailOtp: {
      sendVerificationOtp: vi.fn().mockResolvedValue({ data: null, error: null }),
      requestEmailChange: vi.fn().mockResolvedValue({ data: { success: true }, error: null }),
      changeEmail: vi.fn().mockResolvedValue({ data: { success: true }, error: null }),
    },
    $store: { notify: vi.fn() },
    signIn: {
      emailOtp: vi.fn().mockResolvedValue({ data: null, error: null }),
      social: vi.fn().mockResolvedValue({ data: null, error: null }),
      passkey: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
    apiKey: {
      list: vi.fn().mockResolvedValue({ data: { apiKeys: [], total: 0 }, error: null }),
      create: vi.fn().mockResolvedValue({ data: null, error: null }),
      delete: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
    passkey: {
      listUserPasskeys: vi.fn().mockResolvedValue({ data: [], error: null }),
      addPasskey: vi.fn().mockResolvedValue({ data: null, error: null }),
      updatePasskey: vi.fn().mockResolvedValue({ data: null, error: null }),
      deletePasskey: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
    // Every organization write goes through the Better Auth client, so the whole
    // surface is stubbed here; a missing method would fail as "not a function"
    // inside a mutation rather than at the assertion. `data`/`error` mirror the
    // envelope the real client resolves to, which `unwrapAuthResult` unpacks.
    organization: {
      create: vi.fn().mockResolvedValue({ data: null, error: null }),
      update: vi.fn().mockResolvedValue({ data: null, error: null }),
      delete: vi.fn().mockResolvedValue({ data: null, error: null }),
      checkSlug: vi.fn().mockResolvedValue({ data: { status: true }, error: null }),
      inviteMember: vi.fn().mockResolvedValue({ data: null, error: null }),
      cancelInvitation: vi.fn().mockResolvedValue({ data: null, error: null }),
      listInvitations: vi.fn().mockResolvedValue({ data: [], error: null }),
      listUserInvitations: vi.fn().mockResolvedValue({ data: [], error: null }),
      listMembers: vi.fn().mockResolvedValue({ data: { members: [], total: 0 }, error: null }),
      getInvitation: vi.fn().mockResolvedValue({ data: null, error: null }),
      acceptInvitation: vi.fn().mockResolvedValue({ data: null, error: null }),
      rejectInvitation: vi.fn().mockResolvedValue({ data: null, error: null }),
      updateMemberRole: vi.fn().mockResolvedValue({ data: null, error: null }),
      removeMember: vi.fn().mockResolvedValue({ data: null, error: null }),
      leave: vi.fn().mockResolvedValue({ data: null, error: null }),
      createTeam: vi.fn().mockResolvedValue({ data: null, error: null }),
      updateTeam: vi.fn().mockResolvedValue({ data: null, error: null }),
      removeTeam: vi.fn().mockResolvedValue({ data: null, error: null }),
      addTeamMember: vi.fn().mockResolvedValue({ data: null, error: null }),
      removeTeamMember: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
    listAccounts: vi.fn().mockResolvedValue({ data: [], error: null }),
    accountInfo: vi.fn().mockResolvedValue({ data: null, error: null }),
    linkSocial: vi.fn().mockResolvedValue({ data: null, error: null }),
    unlinkAccount: vi.fn().mockResolvedValue({ data: { status: true }, error: null }),
    getLastUsedLoginMethod: vi.fn(() => null),
    isLastUsedLoginMethod: vi.fn(() => false),
    clearLastUsedLoginMethod: vi.fn(),
    updateUser: vi.fn().mockResolvedValue({ data: null, error: null }),
    getSession: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
  useSession: vi.fn(() => ({ data: null, isPending: false })),
}));

// No test reaches PostHog: a page whose metadata fails reports the error server-side.
vi.mock("posthog-node", () => ({
  PostHog: vi.fn(function () {
    return {
      isFeatureEnabled: vi.fn(),
      captureException: vi.fn(),
      captureExceptionImmediate: vi.fn(),
      getContext: vi.fn(),
      shutdown: vi.fn(),
    };
  }),
}));

vi.mock("posthog-js", () => ({
  default: {
    init: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
    captureLog: vi.fn(),
    startSessionRecording: vi.fn(),
    isFeatureEnabled: vi.fn(),
    onFeatureFlags: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    get_property: vi.fn(),
    setPersonProperties: vi.fn(),
    setPersonPropertiesForFlags: vi.fn(),
    opt_in_capturing: vi.fn(),
    opt_out_capturing: vi.fn(),
    set_config: vi.fn(),
    __loaded: false,
  },
}));

vi.mock("~/providers/posthog-context", async () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const React = await vi.importActual<typeof import("react")>("react");
  // The posthog-js mock above, so components and hooks see one client.
  const { default: posthog } = await import("posthog-js");
  return {
    PostHogContext: React.createContext(null),
    usePostHog: vi.fn(() => posthog),
    useFeatureFlagEnabled: vi.fn().mockReturnValue(false),
  };
});

vi.mock("@repo/ui/hooks/use-toast", () => ({
  toast: vi.fn(),
  useToast: () => ({ toast: vi.fn(), toasts: [], dismiss: vi.fn() }),
  useIsMobile: vi.fn(() => false),
  useIsTablet: vi.fn(() => false),
  useIsLgTablet: vi.fn(() => false),
}));

vi.mock("next/cache", async () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = await vi.importActual<typeof import("next/cache")>("next/cache");
  return { ...actual, unstable_cache: <T>(fn: T) => fn };
});

vi.mock("~/lib/contentful", () => ({
  buildTimeLocaleParams: vi.fn().mockResolvedValue([]),
  getContentfulClients: vi.fn().mockResolvedValue({
    client: {},
    previewClient: {},
  }),
}));

vi.mock("@/hooks/useLocale", () => ({
  useLocale: vi.fn(() => "en-US"),
}));

// Spy on React.use so tests can override via vi.mocked(use).mockReturnValue(...)
vi.mock("react", async () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, use: vi.fn(actual.use) };
});

// CodeMirror cannot run in jsdom (no getClientRects, etc.), so mock the wrapper.
vi.mock("~/components/shared/code-editor", async () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    CodeEditor: (props: Record<string, unknown>) =>
      React.createElement(
        "div",
        {
          "data-testid": "code-editor",
          "data-language": props.language,
          "data-height": props.height,
        },
        React.createElement("textarea", {
          "data-testid": "code-editor-textarea",
          value: props.value,
          readOnly: props.readOnly,
          onChange: (e: { target: { value: string } }) =>
            (props.onChange as ((v: string) => void) | undefined)?.(e.target.value),
        }),
      ),
  };
});
