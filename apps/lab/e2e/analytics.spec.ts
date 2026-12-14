import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { resolve } from "node:path";

import {
  consent,
  installRecorder,
  interceptAnalytics,
  sdkPath,
  token,
} from "./analytics-browser.ts";

const domain = "openjii.org";
const webIdentity = "ph_" + token + "_posthog";
const labIdentity = "ph_lab_prod";
const acceptedAt = consent + "_accepted_at";
const outstanding = consent + "_out_at";
const toolbar = "_postHogToolbarParams";
const state = "#__posthog=" + encodeURIComponent(JSON.stringify({ token, action: "ph_authorize" }));

async function setup(
  page: Page,
  service: string,
  projectMask = false,
  minimumDurationMilliseconds = 0,
) {
  const host = service === "lab" ? "lab." + domain : domain;
  const origin = "https://" + host;
  const external: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.origin);
      return route.abort();
    }
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><button>Check</button><script type=module>
 import { AnalyticsClient } from '/browser/analytics-client.js';
 window.client=new AnalyticsClient({key:"${token}",service:"${service}",environment:"prod",events:{},routeTemplate:path=>path,
 load:async()=>{await window.hold; const {PostHog}=await import("/sdk.js");const sdk=new PostHog();
 const init=sdk.init.bind(sdk);sdk.init=(key,config)=>{window.sdk=sdk;return init(key,{...config,opt_out_useragent_filter:true,...window.configOverrides})};return sdk;}});
 if(window.firstError) client.captureException(new Error(window.firstError));
 client.connect();
 </script>`,
      });
    if (url.pathname === "/sdk.js")
      return route.fulfill({ contentType: "text/javascript", path: sdkPath });
    if (/^\/(browser\/)?[a-z-]+\.js$/.test(url.pathname))
      return route.fulfill({
        contentType: "text/javascript",
        path: resolve("../../packages/analytics/dist", url.pathname.slice(1)),
      });
    external.push(url.pathname);
    return route.abort();
  });
  const traffic = await interceptAnalytics(page);
  await installRecorder(page, projectMask, minimumDurationMilliseconds);
  return { origin, ...traffic, external };
}

const choose = (page: Page, choice: boolean) =>
  page.evaluate((value) => Reflect.get(window, "client").choose(value), choice);
async function inventory(
  page: Page,
  accepted: boolean | undefined,
  withdrawn = false,
  staff = false,
  webCookiePresent = false,
) {
  const lab = new URL(page.url()).hostname === "lab." + domain;
  const identity = lab ? labIdentity : webIdentity;
  const prefix = lab ? labIdentity : "ph_" + token;
  const session = [
    identity,
    prefix + "_primary_window_exists",
    prefix + "_session_registered_properties",
    prefix + "_window_id",
  ].sort();
  const expected = {
    cookies: [
      ...(accepted === undefined ? [] : [consent + "=" + Number(accepted)]),
      ...(withdrawn ? [outstanding] : []),
      ...(accepted ? [identity, acceptedAt] : []),
      ...(webCookiePresent ? [webIdentity] : []),
    ].sort(),
    local: [...(accepted ? [identity, acceptedAt] : []), ...(staff ? [toolbar] : [])].sort(),
    session: accepted ? session : [],
    recording: !!accepted,
  };
  await expect
    .poll(() =>
      page.evaluate(
        (name) => ({
          cookies: document.cookie
            ? document.cookie
                .split("; ")
                .map((c) => (c.startsWith(name + "=") ? c : c.split("=")[0]))
                .sort()
            : [],
          local: Object.keys(localStorage).sort(),
          session: Object.keys(sessionStorage).sort(),
          recording: Reflect.get(window, "sdk")?.sessionRecordingStarted(),
        }),
        consent,
      ),
    )
    .toEqual(expected);
}

// Declining does not generate a page view. Queue a known cookieless
// navigation so the beacon assertion cannot pass on an incidental SDK event.
async function flushDeclinedNavigation(page: Page) {
  await page.waitForFunction(() => Reflect.get(window, "sdk").config.persistence === "memory");
  await page.evaluate(() => {
    history.pushState({}, "", "/declined-control");
    Reflect.get(window, "client").pageChanged();
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
  });
}

function isDeclinedNavigation({
  path,
  cookie,
  data,
}: {
  path: string;
  cookie: string;
  data: unknown;
}) {
  return (
    path === "e/" &&
    cookie.includes(consent + "=0") &&
    JSON.stringify(data).includes("/declined-control")
  );
}

for (const service of ["lab", "web"]) {
  test(
    service + " counts router commits once across account and consent changes",
    async ({ page }) => {
      const t = await setup(page, service);
      await page.addInitScript(() =>
        Object.assign(window, { configOverrides: { request_batching: false } }),
      );
      await page.goto(t.origin);
      const views = () =>
        t.bodies
          .filter((b) => b.path === "e/")
          .flatMap((b) => {
            const data = b.data as { batch?: unknown[] };
            return (data.batch ?? [data]) as {
              event: string;
              properties: { $pathname: string; distinct_id: string };
            }[];
          })
          .filter((e) => e.event === "$pageview")
          .map((e) => e.properties.$pathname);
      const expected = ["/"];
      const check = async () => expect.poll(views).toEqual(expected);
      const visit = async (path: string) => {
        await page.evaluate((path) => {
          history.pushState({}, "", path);
          const client = Reflect.get(window, "client");
          client.pageChanged?.();
          history.replaceState({}, "", path);
          client.pageChanged?.();
        }, path);
        expected.push(path);
        await check();
      };
      await inventory(page, undefined);
      await check();
      await visit("/first");
      await choose(page, true);
      await inventory(page, true);
      // An accepted landing replaces the previous cookieless view discarded by the project.
      expected.push("/first");
      await check();
      await visit("/accepted");
      await page.evaluate(() => Reflect.get(window, "client").setUser({ id: "account" }));
      await visit("/account");
      await page.evaluate(() => Reflect.get(window, "client").setUser(null));
      await inventory(page, true);
      await visit("/signed-out");
      await choose(page, false);
      await inventory(page, false, true);
      await visit("/declined");
      await page.goBack();
      await page.evaluate(() => Reflect.get(window, "client").pageChanged());
      expected.push("/signed-out");
      await check();
    },
  );
  test(
    service + " keeps project text masking and protects the whole Lab document",
    async ({ page }) => {
      const t = await setup(page, service, service === "web");
      await page.goto(t.origin);
      await page.evaluate(() => {
        document.title = "FixtureTitle";
        for (const root of [document.head, document.documentElement, document.body]) {
          const node = document.createElement("span");
          node.textContent = "FixtureContent";
          node.className = "fixture-layout";
          node.style.display = "grid";
          for (const name of [
            "title",
            "alt",
            "aria-label",
            "placeholder",
            "value",
            "data-record",
            "href",
          ])
            node.setAttribute(name, "FixtureAttribute");
          root.append(node);
        }
      });
      expect(await page.locator("span").allTextContents()).toEqual(Array(3).fill("FixtureContent"));
      await choose(page, true);
      await inventory(page, true);
      await page.click("button");
      const recording = () =>
        JSON.stringify(t.bodies.filter((b) => b.path === "s/").map((b) => b.data));
      await expect.poll(recording).toContain("childNodes");
      expect(recording()).not.toMatch(/FixtureTitle|FixtureContent/);
      if (service === "lab") {
        expect(recording()).toContain("fixture-layout");
        expect(recording()).toContain("display: grid");
        expect(recording()).not.toContain("FixtureAttribute");
      }
    },
  );
  test(service + " storage, replay, withdrawal and expiry", async ({ page }) => {
    const t = await setup(page, service);
    await page.goto(t.origin);
    await inventory(page, undefined);
    await expect.poll(() => t.bodies.some(({ path }) => path === "flags/")).toBe(true);
    await expect.poll(() => t.bodies.some(({ path }) => path === "e/")).toBe(true);
    expect(
      t.bodies
        .filter(({ path }) => path === "e/")
        .every(({ data }) => JSON.stringify(data).includes('"$cookieless_mode":true')),
    ).toBe(true);
    await page.reload();
    await inventory(page, undefined);
    await choose(page, true);
    await inventory(page, true);
    await page.reload();
    await inventory(page, true);
    await page.click("button");
    await expect.poll(() => t.requests.includes("s/")).toBe(true);
    await page.evaluate(() => Reflect.get(window, "client").setUser({ id: "member" }));
    const distinctId = () => page.evaluate(() => Reflect.get(window, "sdk").get_distinct_id());
    expect(await distinctId()).toBe("member");
    await page.evaluate(() => Reflect.get(window, "client").setUser(null));
    await inventory(page, true);
    await page.reload();
    await inventory(page, true);
    expect(await distinctId()).not.toBe("member");
    await page.context().clearCookies({ name: consent });
    await inventory(page, undefined);
    await page.reload();
    await inventory(page, undefined);
    await choose(page, false);
    await inventory(page, false, true);
    await page.reload();
    await inventory(page, false, true);
    await choose(page, true);
    await inventory(page, true, true);
    await page.reload();
    await inventory(page, true, true);
    await page.evaluate(() =>
      Reflect.get(window, "sdk").capture("$pageview", { test_withdrawal: "queued" }),
    );
    const sent = t.bodies.length;
    await choose(page, false);
    await inventory(page, false, true);
    await page.reload();
    await inventory(page, false, true);
    expect(JSON.stringify(t.bodies.slice(sent))).not.toContain("test_withdrawal");
    expect(t.unexpected.concat(t.external)).toEqual([]);
  });
  test(
    service + " sends the choice to the edge for events, replay and page hide",
    async ({ page }) => {
      const t = await setup(page, service);
      await page.goto(t.origin);
      await inventory(page, undefined);
      await choose(page, false);
      await inventory(page, false, true);
      await flushDeclinedNavigation(page);
      await expect.poll(() => t.bodies.some(isDeclinedNavigation)).toBe(true);
      expect(t.requests).not.toContain("s/");
      await page.goto(t.origin);
      await choose(page, true);
      await inventory(page, true, true);
      await page.click("button");
      const accepted = () => t.bodies.filter((b) => b.cookie.includes(consent + "=1"));
      await expect.poll(() => accepted().some((b) => b.path === "s/")).toBe(true);
      await expect
        .poll(() => accepted().some((b) => b.path === "e/" && b.transport === "fetch"))
        .toBe(true);
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
      await expect
        .poll(() =>
          accepted().some(
            (b) =>
              b.path === "e/" &&
              b.transport === "ping" &&
              JSON.stringify(b.data).includes("$pageleave"),
          ),
        )
        .toBe(true);
      expect(t.unexpected.concat(t.external)).toEqual([]);
    },
  );

  test(
    service + " drops queued identity and replay at withdrawal before page hide",
    async ({ page }) => {
      const t = await setup(page, service);
      await page.goto(t.origin);
      await choose(page, true);
      await inventory(page, true);
      await page.click("button");
      const start = t.bodies.length;
      await page.evaluate((name) => {
        const sdk = Reflect.get(window, "sdk");
        sdk.capture("$pageview", { test_queue: "identified" });
        document.cookie = name + "=0; Domain=openjii.org; Secure; Path=/";
        sdk.capture("$pageview", { test_queue: "stale" });
        window.dispatchEvent(new PageTransitionEvent("pagehide"));
      }, consent);
      await inventory(page, false);
      await flushDeclinedNavigation(page);
      await expect.poll(() => t.bodies.slice(start).some(isDeclinedNavigation)).toBe(true);
      const later = t.bodies.slice(start);
      expect(JSON.stringify(later)).not.toContain("test_queue");
      expect(later.some((b) => b.path === "s/")).toBe(false);
      expect(
        later
          .filter((b) => b.path === "e/")
          .every((b) => JSON.stringify(b.data).includes('"$cookieless_mode":true')),
      ).toBe(true);
    },
  );

  for (const accept of [true, false]) {
    test(
      service + (accept ? " accepts" : " declines") + " before the lazy import resolves",
      async ({ page }) => {
        const t = await setup(page, service);
        await page.addInitScript(() =>
          Object.assign(window, {
            hold: new Promise<void>((resolve) => Reflect.set(window, "resumeSDK", resolve)),
          }),
        );
        await page.goto(t.origin);
        await choose(page, accept);
        const resume = () => page.evaluate(() => Reflect.get(window, "resumeSDK")());
        await resume();
        await inventory(page, accept, !accept);
        await page.reload();
        await resume();
        await inventory(page, accept, !accept);
        if (!accept) expect(t.requests).not.toContain("s/");
      },
    );
  }
  test(service + " clears an actual pending replay on withdrawal", async ({ page }) => {
    const t = await setup(page, service, false, 60_000);
    await page.goto(t.origin);
    await choose(page, true);
    await inventory(page, true);
    await page.click("button");
    const key =
      "ph_replay_pending_buffer_" + JSON.stringify([service === "lab" ? "lab_prod" : token, token]);
    await expect
      .poll(() =>
        page.evaluate((name) => {
          window.dispatchEvent(new Event("beforeunload"));
          return sessionStorage.getItem(name)?.length ?? 0;
        }, key),
      )
      .toBeGreaterThan(0);
    await choose(page, false);
    await inventory(page, false, true);
    await page.reload();
    await inventory(page, false, true);
    expect(t.requests).not.toContain("s/");
    expect(t.unexpected.concat(t.external)).toEqual([]);
  });
  test(
    service + " crafted debug, experiment and toolbar links cannot enable storage",
    async ({ page }) => {
      const t = await setup(page, service);
      const link =
        t.origin +
        "/?__posthog_debug=true&__experiment_id=1&__experiment_variant=test&utm_source=test";
      await page.goto(link + state);
      await inventory(page, undefined);
      expect(await page.evaluate(() => Reflect.get(window, "sdk").config.debug)).toBe(false);
      await page.goto(link + state.replace("__posthog", "state"));
      await inventory(page, undefined);
      await choose(page, false);
      await page.reload();
      await inventory(page, false, true);
      expect(t.requests.some((path) => path.endsWith("toolbar.js"))).toBe(false);
      await choose(page, true);
      await inventory(page, true, true, true);
      expect(t.requests).toContain("static/1.458.9/toolbar.js");
      await page.evaluate(
        (identity) => {
          localStorage.setItem("ph_debug", "true");
          sessionStorage.setItem(identity + "_cookie_identity_change_pending", "true");
        },
        service === "lab" ? labIdentity : webIdentity,
      );
      await choose(page, false);
      await inventory(page, false, true);
      expect(t.unexpected.concat(t.external)).toEqual([]);
    },
  );
}

test("a choice reaches the other host without reload", async ({ page, context }) => {
  const sibling = await context.newPage();
  const web = await setup(page, "web");
  const lab = await setup(sibling, "lab");
  await page.goto(web.origin);
  await sibling.goto(lab.origin);
  await choose(page, true);
  await inventory(page, true);
  await inventory(sibling, true, false, false, true);
  await choose(sibling, false);
  await inventory(page, false, true);
  await inventory(sibling, false, true);
  await choose(sibling, true);
  await inventory(page, true, true);
  await inventory(sibling, true, true, false, true);
  await choose(page, false);
  await inventory(page, false, true);
  await inventory(sibling, false, true);
  expect(web.unexpected.concat(lab.unexpected)).toEqual([]);
});

test("web retains safe first-touch attribution across identify and a new session", async ({
  page,
}) => {
  const t = await setup(page, "web");
  const first = "https://first.example.test";
  const next = "https://next.example.test";
  await page.goto(
    t.origin +
      "/?utm_campaign=launch&utm_medium=email&utm_source=invite&utm_content=hero&utm_term=lab&secret=private",
    { referer: first + "/private?secret=hidden" },
  );
  await choose(page, true);
  await inventory(page, true);
  const touch = async () =>
    page.evaluate(() => {
      const sdk = Reflect.get(window, "sdk");
      const event = sdk.capture("$pageview");
      return event.properties;
    });
  const fields = {
    $referrer: first,
    $referring_domain: "first.example.test",
    utm_campaign: "launch",
    utm_source: "invite",
    utm_medium: "email",
    utm_content: "hero",
    utm_term: "lab",
  };
  expect(await touch()).toMatchObject(fields);
  await page.evaluate(() => history.pushState({}, "", "/"));
  expect(await touch()).toMatchObject(fields);
  await page.goto("about:blank");
  await page.clock.setFixedTime(new Date(Date.now() + 3600000));
  await page.goto(t.origin + "/?utm_source=second", { referer: next + "/more" });
  await inventory(page, true);
  expect(await touch()).toMatchObject({
    $referrer: first,
    $referring_domain: "first.example.test",
    $session_entry_referrer: next,
    utm_source: "second",
  });
  await page.evaluate(() => Reflect.get(window, "client").setUser({ id: "member" }));
  await expect.poll(() => JSON.stringify(t.bodies)).toContain('"$identify"');
  const events = t.bodies
    .filter(({ path }) => path === "e/")
    .flatMap(
      ({ data }) =>
        (data as { batch: { event: string; $set_once?: Record<string, unknown> }[] }).batch,
    );
  const initial = events.find((event) => event.event === "$identify")?.$set_once;
  const sent = JSON.stringify(t.bodies.filter(({ path }) => path !== "s/"));
  for (const [key, value] of Object.entries(fields)) {
    expect(initial?.["$initial_" + key.replace(/^\$/, "")]).toBe(value);
  }
  expect(sent).not.toContain("private");
  expect(sent).not.toContain("secret=hidden");
  expect(t.unexpected.concat(t.external)).toEqual([]);
});

test("web autocapture preserves the platform selector without link or label attributes", async ({
  page,
}) => {
  const t = await setup(page, "web");
  await page.goto(t.origin);
  await choose(page, true);
  await inventory(page, true);
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/join/FixtureCode?q=FixtureQuery";
    link.title = "FixtureTitle";
    link.setAttribute("aria-label", "FixtureLabel");
    link.innerHTML = '<span class="relative">Click</span>';
    link.onclick = (e) => e.preventDefault();
    document.body.append(link);
  });
  await page.locator("a .relative").click();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  const events = () => JSON.stringify(t.bodies.filter((b) => b.path === "e/").map((b) => b.data));
  await expect.poll(events).toContain("$elements_chain");
  expect(events()).toContain(".relative");
  expect(events()).not.toMatch(
    /Fixture(Code|Query|Title|Label)|attr__href|attr__title|attr__aria-label/,
  );
});

for (const linked of [true, false]) {
  test(
    "separate identity cookies for " + (linked ? "a linked account" : "different accounts"),
    async ({ page, context }) => {
      const sibling = await context.newPage();
      const web = await setup(page, "web");
      const lab = await setup(sibling, "lab");
      const device = (tab: Page) =>
        tab.evaluate(() => Reflect.get(window, "sdk").get_property("$device_id") as string);
      const distinct = (tab: Page) =>
        tab.evaluate(() => Reflect.get(window, "sdk").get_distinct_id() as string);
      const checkInventory = (tab: Page) => inventory(tab, true, false, false, tab === sibling);
      const setUser = async (tab: Page, id: string | null) => {
        await tab.evaluate(
          (id) =>
            Reflect.get(window, "client").setUser(
              id ? { id, email: id.replace(":", "-") + "@example.invalid" } : null,
            ),
          id,
        );
        await checkInventory(tab);
        if (id) await expect.poll(() => distinct(tab)).toBe(id);
        else expect(await distinct(tab)).toBe(await device(tab));
      };
      await page.goto(web.origin);
      await choose(page, true);
      await checkInventory(page);
      const webDevice = await device(page);
      const anonymous = (await context.cookies()).find((c) => c.name === webIdentity);
      expect(anonymous?.domain).toBe("." + domain);
      const account = "accountA";
      if (linked) await setUser(page, account);
      await sibling.goto(lab.origin);
      await checkInventory(sibling);
      const labDevice = await device(sibling);
      expect(labDevice).not.toBe(webDevice);
      expect(await distinct(sibling)).toBe(labDevice);
      expect((await context.cookies()).find((c) => c.name === labIdentity)?.domain).toBe(
        "lab." + domain,
      );
      expect((await context.cookies(web.origin)).some((c) => c.name === labIdentity)).toBe(false);
      if (!linked) await setUser(page, account);
      const identified = (await context.cookies()).find((c) => c.name === webIdentity);
      if (!identified || !anonymous) throw new Error("Missing web identity");
      // A stale anonymous cookie and a later identified write must both be irrelevant to Lab.
      if (!linked) await context.addCookies([anonymous]);
      const labAccount = linked ? account : "lab:accountB";
      await setUser(sibling, labAccount);
      await context.addCookies([identified]);
      expect(await device(sibling)).toBe(labDevice);
      expect(await distinct(page)).toBe(account);
      for (const [tab, traffic, id, anon] of [
        [page, web, account, webDevice],
        [sibling, lab, labAccount, labDevice],
      ] as const) {
        await setUser(tab, id);
        const updatedEmail = id.replace(":", "-") + "-changed" + "@example.invalid";
        await tab.evaluate(
          ({ id, email }) => {
            Reflect.get(window, "client").setUser({ id, email });
            window.dispatchEvent(new PageTransitionEvent("pagehide"));
          },
          { id, email: updatedEmail },
        );
        const events = () =>
          traffic.bodies
            .filter((b) => b.path === "e/")
            .flatMap(
              (b) =>
                (
                  b.data as {
                    batch: {
                      event: string;
                      properties: Record<string, unknown>;
                      $set?: Record<string, unknown>;
                    }[];
                  }
                ).batch,
            );
        const identifies = () => events().filter((e) => e.event === "$identify");
        await expect.poll(() => events().some((e) => e.event === "$set")).toBe(true);
        await expect.poll(() => identifies().length).toBe(1);
        expect(identifies()[0].properties).toMatchObject({
          distinct_id: id,
          $anon_distinct_id: anon,
        });
        expect(identifies()[0].$set).toMatchObject({
          email: id.replace(":", "-") + "@example.invalid",
        });
        expect(events().some((e) => e.event === "$create_alias")).toBe(false);
        const changes = events().filter((e) => e.event === "$set");
        expect(changes.map((e) => e.properties.$set)).toContainEqual(
          expect.objectContaining({ email: updatedEmail }),
        );
        for (const event of changes) expect(event.properties.distinct_id).toBe(id);
      }
      for (const tab of [page, sibling]) {
        const other = tab === page ? sibling : page;
        const before = await distinct(other);
        const prior = await device(tab);
        await setUser(tab, "accountC");
        const next = await device(tab);
        expect(next).not.toBe(prior);
        await setUser(tab, null);
        expect(await device(tab)).not.toBe(next);
        expect(await distinct(other)).toBe(before);
      }
      await context.clearCookies({ name: consent });
      await inventory(page, undefined);
      await inventory(sibling, undefined);
    },
  );
}

test("web scrubs both a pre-connect boundary failure and a live exception", async ({ page }) => {
  const t = await setup(page, "web");
  await page.context().addCookies([{ name: consent, value: "1", url: t.origin }]);
  await page.addInitScript(() =>
    Object.assign(window, { firstError: "early fixture%40example.invalid" }),
  );
  await page.goto(t.origin);
  await page.waitForFunction(() => Reflect.get(window, "sdk")?.__loaded);
  await page.evaluate(() => {
    Reflect.get(window, "client").captureException(new Error("live fixture%40example.invalid"));
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
  });
  const emitted = () =>
    JSON.stringify(
      t.bodies.filter((b) => b.path === "e/" || b.path === "i/v0/e/").map((b) => b.data),
    );
  await expect.poll(emitted).toContain("live [email]");
  await expect.poll(emitted).toContain("early [email]");
  expect(emitted()).not.toContain("example.invalid");
  expect(t.unexpected.concat(t.external)).toEqual([]);
});

for (const closed of ["web", "lab"]) {
  for (const transition of ["withdrawal", "expiry"]) {
    test(
      closed + " forgets its closed identity after " + transition + " and reacceptance elsewhere",
      async ({ page, context }) => {
        const first = await setup(page, closed);
        const oldId = closed === "lab" ? "lab:oldFixture" : "oldFixture";
        await page.goto(first.origin);
        await choose(page, true);
        await page.waitForFunction(
          () => Reflect.get(window, "sdk")?.config.persistence === "localStorage+cookie",
        );
        const prior = await page.evaluate((id) => {
          Reflect.get(window, "client").setUser({ id });
          return Reflect.get(window, "sdk").get_property("$device_id") as string;
        }, oldId);
        await page.reload();
        await page.waitForFunction(() => Reflect.get(window, "sdk")?.__loaded);
        expect(await page.evaluate(() => Reflect.get(window, "sdk").get_distinct_id())).toBe(oldId);
        await page.close();
        const other = await context.newPage();
        const peer = await setup(other, closed === "lab" ? "web" : "lab");
        await other.goto(peer.origin);
        await other.waitForFunction(() => Reflect.get(window, "sdk")?.__loaded);
        if (transition === "withdrawal") await choose(other, false);
        else {
          await context.clearCookies({ name: new RegExp("^" + consent + "(_accepted_at)?$") });
          await other.reload();
        }
        await other.waitForFunction(
          () => Reflect.get(window, "sdk")?.config.persistence === "memory",
        );
        await choose(other, true);
        await other.waitForFunction(
          () => Reflect.get(window, "sdk")?.config.persistence === "localStorage+cookie",
        );
        const reopened = await context.newPage();
        const next = await setup(reopened, closed);
        await reopened.goto(next.origin);
        await reopened.waitForFunction(() => Reflect.get(window, "sdk")?.__loaded);
        const state = await reopened.evaluate(() => {
          const sdk = Reflect.get(window, "sdk");
          window.dispatchEvent(new PageTransitionEvent("pagehide"));
          return { device: sdk.get_property("$device_id"), id: sdk.get_distinct_id() };
        });
        expect(state.device).not.toBe(prior);
        expect(state.id).toBe(state.device);
        await expect.poll(() => next.bodies.some((b) => b.path === "e/")).toBe(true);
        const payloads = JSON.stringify(next.bodies.map((b) => b.data));
        expect(payloads).not.toContain(oldId);
        expect(payloads).not.toContain(prior);
        expect(next.unexpected.concat(next.external)).toEqual([]);
      },
    );
  }
}

test("a live host keeps its device when its own acceptance reaches both tabs", async ({
  page,
  context,
}) => {
  const sibling = await context.newPage();
  const web = await setup(page, "web");
  const lab = await setup(sibling, "lab");
  await page.goto(web.origin);
  await sibling.goto(lab.origin);
  await choose(sibling, true);
  const device = (tab: Page) =>
    tab.evaluate(() => Reflect.get(window, "sdk").get_property("$device_id") as string);
  await sibling.waitForFunction(
    () => Reflect.get(window, "sdk")?.config.persistence === "localStorage+cookie",
  );
  const before = await device(sibling);
  await inventory(page, true);
  await inventory(sibling, true, false, false, true);
  const marker = (await context.cookies()).find((c) => c.name === acceptedAt);
  expect(marker).toMatchObject({ domain: "." + domain, path: "/", secure: true, sameSite: "Lax" });
  for (const tab of [page, sibling]) {
    expect(await tab.evaluate((k) => localStorage.getItem(k), acceptedAt)).toBe(marker?.value);
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
  await choose(sibling, true);
  await sibling.reload();
  await inventory(sibling, true, false, false, true);
  expect(await device(sibling)).toBe(before);
  await choose(page, false);
  await inventory(page, false, true);
  await inventory(sibling, false, true);
});

test("an acceptance during import cannot identify an earlier error", async ({ page }) => {
  const t = await setup(page, "web");
  await page.addInitScript(() =>
    Object.assign(window, {
      hold: new Promise<void>((resolve) => Reflect.set(window, "resumeSDK", resolve)),
    }),
  );
  await page.goto(t.origin);
  await page.evaluate(() => {
    const client = Reflect.get(window, "client");
    client.captureException(new Error("before choice"));
    client.choose(true);
    client.captureException(new Error("after choice"));
    Reflect.get(window, "resumeSDK")();
  });
  await page.waitForFunction(() => Reflect.get(window, "sdk")?.__loaded);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect.poll(() => JSON.stringify(t.bodies)).toContain("after choice");
  expect(JSON.stringify(t.bodies)).not.toContain("before choice");
  expect(t.unexpected.concat(t.external)).toEqual([]);
});

for (const scenario of [
  "decline",
  "renewal",
  "early renewal",
  "pagehide",
  "focus",
  "network failure",
]) {
  test("an identified retry respects " + scenario, async ({ page, context }) => {
    const t = await setup(page, "web");
    const shared = { domain: "." + domain, path: "/", secure: true };
    await context.addCookies([
      { ...shared, name: consent, value: "1" },
      { ...shared, name: acceptedAt, value: "123" },
    ]);
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.addInitScript(() => {
      // Model a sibling that has not received cookieStore notifications. The
      // paused clock also prevents the periodic check from settling the race.
      window.cookieStore.addEventListener("change", (event) => event.stopImmediatePropagation());
      const Native = CompressionStream;
      Reflect.set(
        window,
        "CompressionStream",
        class {
          readonly readable;
          readonly writable;
          constructor(format: CompressionFormat) {
            const stream = new Native(format);
            this.writable = stream.writable;
            this.readable = stream.readable.pipeThrough(
              new TransformStream({
                async transform(chunk, controller) {
                  if (Reflect.get(window, "gate")) {
                    Reflect.set(window, "compressing", true);
                    await Reflect.get(window, "gate");
                  }
                  controller.enqueue(chunk);
                },
              }),
            );
          }
        },
      );
    });
    await page.goto(t.origin);
    await inventory(page, true);
    await expect.poll(() => t.requests.includes("flags/")).toBe(true);
    await page.clock.pauseAt(now + 5000);
    const original = await page.evaluateHandle(() => Reflect.get(window, "sdk"));
    const device = await original.evaluate((sdk) => sdk.get_property("$device_id") as string);
    const renew = () =>
      context.addCookies([
        { ...shared, name: consent, value: "1" },
        { ...shared, name: acceptedAt, value: "456" },
      ]);
    let retries = 0;
    page.on("request", (request) => {
      if (request.url().includes("/ingest/e/") && request.url().includes("retry_count=")) retries++;
    });
    const pending = () =>
      original.evaluate((sdk) => {
        // The SDK minifies its private queue name. Locate the real retry queue by its API.
        const queue = Object.values(sdk).find(
          (item) => item && typeof item === "object" && "retriableRequest" in item,
        ) as { length: number };
        return queue.length;
      });
    const start = t.bodies.length;
    const identified = () =>
      t.bodies
        .slice(start)
        .some(
          (b) =>
            (scenario !== "network failure" || b.path === "e/") &&
            JSON.stringify(b.data).includes("retryFixture"),
        );
    let failures = 0;
    if (scenario === "network failure")
      await page.route(
        "**/ingest/e/**",
        (route) => {
          failures++;
          return route.fulfill({ status: 503 });
        },
        { times: 1 },
      );
    await page.evaluate(() => {
      Reflect.set(
        window,
        "gate",
        new Promise<void>((resolve) => Reflect.set(window, "release", resolve)),
      );
      Reflect.get(window, "client").setUser({ id: "retryFixture" });
    });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "compressing"))).toBe(true);
    if (scenario !== "network failure")
      await context.addCookies([{ ...shared, name: consent, value: "0" }]);
    if (scenario === "early renewal") await renew();
    await page.evaluate(() => Reflect.get(window, "release")());
    await expect.poll(async () => (identified() ? "sent" : pending())).toBe(1);
    expect(await original.evaluate((sdk) => sdk === Reflect.get(window, "sdk"))).toBe(true);
    if (scenario === "renewal") await renew();
    if (scenario === "focus" || scenario === "pagehide") {
      // Observe the state after our capture listener, before SDK unload handlers.
      const disabled = await original.evaluate((sdk, event) => {
        let stopped = false;
        window.addEventListener(
          event,
          () => {
            stopped = sdk.config.disable_beacon === true;
          },
          { once: true, capture: event === "pagehide" },
        );
        window.dispatchEvent(new Event(event));
        return stopped;
      }, scenario);
      expect(disabled).toBe(true);
      await expect.poll(pending).toBe(0);

      await page.clock.runFor(60000);
    } else {
      // Go beyond each backoff without firing the consent poll. The SDK's
      // online listener flushes retries whose deadline has elapsed.
      for (let attempt = 1; attempt <= 3; attempt++) {
        await page.clock.setSystemTime(now + attempt * 60000);
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        if (scenario === "network failure") {
          expect(failures).toBe(1);
          await expect.poll(identified).toBe(true);
          break;
        }
        if (attempt < 3) await expect.poll(pending).toBe(1);
      }
    }
    await expect.poll(pending).toBe(0);
    expect(identified()).toBe(scenario === "network failure");
    // A replacement SDK may identify the signed-in user on a new device.
    // The old retry, with the original anonymous device, must stay dead.
    await page.clock.runFor(60000);
    await expect.poll(pending).toBe(0);
    expect(retries).toBe(scenario === "network failure" ? 1 : 0);
    if (scenario !== "network failure")
      expect(JSON.stringify(t.bodies.slice(start))).not.toContain(device);
    expect(t.unexpected.concat(t.external)).toEqual([]);
  });
}
