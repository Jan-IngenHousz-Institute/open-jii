export function publicMeta(
  title: string,
  description: string,
  brand: "openJII Lab" = "openJII Lab",
) {
  const fullTitle = `${title} | ${brand}`;
  return {
    meta: [
      { title: fullTitle },
      { name: "description", content: description },
      { property: "og:title", content: fullTitle },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: brand },
    ],
  };
}
