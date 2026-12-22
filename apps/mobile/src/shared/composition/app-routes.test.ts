import { getStateFromPath } from "expo-router/build/fork/getStateFromPath";
import { getNavigationConfig } from "expo-router/build/getLinkingConfig";
import { getExactRoutes } from "expo-router/internal/routing";
import { requireContext } from "expo-router/internal/testing";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP_DIR = resolve(__dirname, "../../app");

// expo-router requires expo-constants itself, where vi.mock cannot reach, and
// that loads native code. Only the slot name of its root stack is read from it.
const routerRequire = createRequire(
  createRequire(import.meta.url).resolve("expo-router/build/global-state/utils"),
);
const constantsPath = routerRequire.resolve("expo-constants");
routerRequire.cache[constantsPath] = {
  exports: { __esModule: true, default: {} },
} as NodeJS.Module;
const { createSeededRootState } = routerRequire(
  "./createSeededNavigationState",
) as typeof import("expo-router/build/global-state/createSeededNavigationState");

interface RouteState {
  index: number;
  routes: { name: string; params?: Record<string, unknown>; state?: RouteState }[];
}

/** The settings of a real layout file, read without loading the app it renders. */
function layoutSettings(file: string): object | undefined {
  const source = readFileSync(join(APP_DIR, file), "utf8");
  const literal = /export const unstable_settings = (\{[\s\S]*?\});/.exec(source)?.[1];
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- a literal from our own layout files
  return literal ? (new Function(`return ${literal}`)() as object) : undefined;
}

const files = requireContext(APP_DIR).keys();
const routes = getExactRoutes(
  Object.assign(
    (file: string) => ({
      default: () => null,
      unstable_settings: file.includes("_layout") ? layoutSettings(file) : undefined,
    }),
    { keys: () => files, resolve: (file: string) => file, id: "app" },
  ),
);

/**
 * What a cold openjii:// link opens: every navigator from the root down with the
 * pages in it, first page first, and the params of the page on top.
 */
function openCold(path: string) {
  if (!routes) throw new Error("no routes found");
  const config = getNavigationConfig(routes, true, { sitemap: false, notFound: true });
  const parsed = getStateFromPath(path, config as never);
  const stacks: string[][] = [];
  let params: Record<string, unknown> | undefined;
  let state = createSeededRootState(parsed, routes).routes[0]?.state as RouteState | undefined;
  while (state) {
    stacks.push(state.routes.map((route) => route.name));
    const focused: RouteState["routes"][number] | undefined = state.routes[state.index];
    params = focused?.params;
    state = focused?.state;
  }
  return { stacks, params };
}

describe("cold deep links", () => {
  it.each([
    ["/", ["index"]],
    ["/discover", ["index", "discover/index"]],
  ])("%s opens in Home", (path, pages) => {
    expect(openCold(path).stacks).toEqual([["(tabs)"], ["(home)"], pages]);
  });

  it.each([
    ["/discover/exp-1", "discover/[id]", { id: "exp-1" }],
    ["/join/BARL-EY24", "join/[code]", { code: "BARL-EY24" }],
    ["/organizations/org-1", "organizations/[id]", { id: "org-1" }],
  ])("%s opens in Home with the start page under it", (path, page, params) => {
    const opened = openCold(path);

    expect(opened.stacks).toEqual([["(tabs)"], ["(home)"], ["index", page]]);
    expect(opened.params).toMatchObject(params);
  });

  it.each([
    ["/measure", "(measure)", "measure"],
    ["/recent-measurements", "(recent)", "recent-measurements"],
    ["/profile", "(profile)", "profile"],
  ])("%s opens its own tab", (path, tab, page) => {
    expect(openCold(path).stacks).toEqual([["(tabs)"], [tab], [page]]);
  });

  it("opens the measurement flow over the tabs, so leaving it has somewhere to go", () => {
    expect(openCold("/measurement-flow").stacks).toEqual([["(tabs)", "measurement-flow"]]);
  });
});

describe("pages shared by the tabs", () => {
  it.each([
    ["(home)", "index"],
    ["(measure)", "measure"],
    ["(recent)", "recent-measurements"],
    ["(profile)", "profile"],
  ])("%s keeps discover, organizations and join inside the tab", (tab, root) => {
    for (const page of ["discover/index", "discover/[id]", "organizations/[id]", "join/[code]"]) {
      const link = `/(tabs)/${tab}/${page.replace("/index", "").replace(/\[\w+\]/, "x")}`;
      expect(openCold(link).stacks).toEqual([["(tabs)"], [tab], [root, page]]);
    }
  });
});
