import { expect, it } from "vitest";

import { cloudFrontViewerIp, prepareAuthRequest } from "./rate-limit.server.ts";

it.each([
  ["192.0.2.1:443", "192.0.2.1"],
  ["[2001:db8::1]:65535", "2001:db8::1"],
  ["192.0.2.1", null],
  ["2001:db8::1", null],
  ["[2001:db8::1:443", null],
  ["2001:db8::1]:443", null],
  ["2001:db8::1:invalid", null],
  ["2001:db8::1:443", "2001:db8::1"],
  ["[192.0.2.1]:443", null],
  ["192.0.2.1:0", null],
  ["192.0.2.1:65536", null],
  ["192.0.2.1:443, 198.51.100.1:5000", null],
  ["junk:443", null],
])("extracts only a strict CloudFront viewer address: %s", (input, expected) => {
  expect(cloudFrontViewerIp(new Headers({ "cloudfront-viewer-address": input }))).toBe(expected);
});

it("overwrites private IP input and ignores spoofable forwarding headers", async () => {
  const request = new Request("https://equipment.example/api/auth/sign-in/social", {
    method: "POST",
    body: "{}",
    headers: {
      "cloudfront-viewer-address": "[2001:db8::1]:12345",
      "x-forwarded-for": "198.51.100.1, 192.0.2.1, 10.0.0.1",
      "x-real-ip": "198.51.100.2",
      "x-jii-client-ip": "198.51.100.3",
    },
  });
  const prepared = prepareAuthRequest(request);
  expect(prepared.headers.get("x-jii-client-ip")).toBe("2001:db8::1");
  expect(await prepared.text()).toBe("{}");
});

it("accepts a request object from another Request implementation (GitHub callback GET)", async () => {
  const foreign = {
    url: "https://equipment.example/api/auth/callback/github?code=c&state=s",
    method: "GET",
    headers: new Headers({
      "cloudfront-viewer-address": "192.0.2.1:443",
      cookie: "state=s",
    }),
    body: null,
  } as unknown as Request;
  const prepared = prepareAuthRequest(foreign);
  expect(prepared.url).toBe(foreign.url);
  expect(prepared.method).toBe("GET");
  expect(prepared.headers.get("cookie")).toBe("state=s");
  expect(prepared.headers.get("x-jii-client-ip")).toBe("192.0.2.1");
});

it("keeps a foreign POST body", async () => {
  const native = new Request("https://equipment.example/api/auth/sign-in/social", {
    method: "POST",
    body: '{"provider":"github"}',
  });
  const foreign = {
    url: native.url,
    method: "POST",
    headers: new Headers({ "content-type": "application/json" }),
    body: native.body,
  } as unknown as Request;
  const prepared = prepareAuthRequest(foreign);
  expect(await prepared.text()).toBe('{"provider":"github"}');
  expect(prepared.headers.get("content-type")).toBe("application/json");
});

it.each([undefined, "not-an-ip:12345"])(
  "never falls back to caller IP headers when CloudFront is absent or invalid (%s)",
  (input) => {
    const headers = new Headers({
      "x-forwarded-for": "198.51.100.1",
      "x-jii-client-ip": "198.51.100.2",
    });
    if (input) headers.set("cloudfront-viewer-address", input);
    expect(
      prepareAuthRequest(
        new Request("https://equipment.example/api/auth/get-session", {
          headers,
        }),
      ).headers.has("x-jii-client-ip"),
    ).toBe(false);
  },
);
