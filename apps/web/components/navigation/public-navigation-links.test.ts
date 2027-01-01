import { describe, expect, it } from "vitest";

import {
  currentPublicNavigationIndex,
  isProductPageHref,
  isPublicNavigationLinkActive,
  publicNavigationHref,
  withOwnDocs,
} from "./public-navigation-links";

it.each([
  ["https://docs.openjii.org", "http://localhost:3010"],
  ["https://docs.openjii.org/guide?a=1#part", "http://localhost:3010/guide?a=1#part"],
  ["https://docs.openjii.org.example/guide", "https://docs.openjii.org.example/guide"],
  ["/en-US/blog", "/en-US/blog"],
])("leads from %s to the docs of its own environment", (href, expected) => {
  expect(withOwnDocs(href)).toBe(expected);
});

describe("public navigation destinations", () => {
  it.each([
    ["/", "/de-DE"],
    ["/blog?topic=science", "/de-DE/blog?topic=science"],
    ["/#about-jii", "/de-DE#about-jii"],
    ["/en-US/faq", "/en-US/faq"],
    ["https://docs.openjii.org/guide", "https://docs.openjii.org/guide"],
    ["HTTPS://docs.openjii.org/guide", "https://docs.openjii.org/guide"],
  ])("resolves %s without double-prefixing locales", (input, expected) => {
    expect(publicNavigationHref(input, "de-DE")).toBe(expected);
  });

  it.each([
    ["https://openjii.org/en-US/assistant", "/en-US/assistant"],
    ["https://www.openjii.org/plots?from=mail#barley", "/de-DE/plots?from=mail#barley"],
    ["HTTP://OpenJII.org", "/de-DE"],
    ["http://localhost:3000/en-US/product/", "/en-US/product/"],
    ["https://openjii.org//other.example", "/de-DE/other.example"],
    ["https://openjii.org.example/en-US/assistant", "https://openjii.org.example/en-US/assistant"],
    ["https://status.openjii.org/assistant", "https://status.openjii.org/assistant"],
    ["http://localhost:3010/en-US/assistant", "http://localhost:3010/en-US/assistant"],
  ])("takes %s as an address of this site or leaves it alone", (input, expected) => {
    expect(publicNavigationHref(input, "de-DE")).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    "//other.example",
    "/\\other.example",
    "https://",
    "https://user:pass@example.com",
    "/foo\nbar",
    "blog",
    "",
  ])("rejects an invalid destination: %s", (input) => {
    expect(publicNavigationHref(input, "en-US")).toBeNull();
  });

  it.each([
    ["/en-US/product", true],
    ["/de-DE/product/", true],
    ["/en-US/product?from=menu#phone", true],
    ["/en-US/products", false],
    ["/en-US/blog/product", false],
    ["https://example.org/product", false],
  ])("knows the address of the Product page: %s", (href, expected) => {
    expect(isProductPageHref(href)).toBe(expected);
  });

  it("matches nested paths on segment boundaries", () => {
    expect(isPublicNavigationLinkActive("/en-US/blog", "/en-US/blog/post", "en-US")).toBe(true);
    expect(isPublicNavigationLinkActive("/en-US/blog", "/en-US/blogger", "en-US")).toBe(false);
    expect(isPublicNavigationLinkActive("/en-US", "/en-US/blog", "en-US")).toBe(false);
    expect(isPublicNavigationLinkActive("/en-US", "/en-US/", "en-US")).toBe(true);
    expect(isPublicNavigationLinkActive("/en-US/platform", "/en-US/login", "en-US")).toBe(true);
    expect(isPublicNavigationLinkActive("/en-US/platform", "/en-US/login-error", "en-US")).toBe(
      true,
    );
    expect(isPublicNavigationLinkActive("https://example.com", "/en-US", "en-US")).toBe(false);
    expect(isPublicNavigationLinkActive("/en-US#about-jii", "/en-US", "en-US")).toBe(false);
  });

  it.each([
    ["the exact address", "/en-US/blog/post", ["/en-US/blog", "/en-US/blog/post"], 1],
    ["the longest address", "/en-US/blog/post/2", ["/en-US/blog/post", "/en-US/blog"], 0],
    ["the first of two alike", "/en-US/blog", ["/en-US/faq", "/en-US/blog", "/en-US/blog?a=1"], 1],
    ["none", "/en-US/plots", ["/en-US/blog"], -1],
  ])("marks one link as the page being read: %s", (_, pathname, hrefs, expected) => {
    const links = hrefs.map((href) => ({ href }));
    expect(currentPublicNavigationIndex(links, pathname, "en-US")).toBe(expected);
  });
});
