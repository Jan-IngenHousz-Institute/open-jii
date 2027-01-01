import { LinkTiles } from "@/components/link-tiles";
import { PageOpening } from "@/components/page-opening";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "API Reference",
  description: "REST (OpenAPI) and MQTT (AsyncAPI) references for openJII.",
};

const cards = [
  {
    href: "/api/rest",
    title: "REST API",
    description: "Every endpoint of the openJII REST API, generated from the platform contract.",
    linkText: "Browse endpoints",
  },
  {
    href: "/api/mqtt",
    title: "MQTT API",
    description:
      "The AWS IoT Core topics and message schemas devices use to publish and receive data.",
    linkText: "Browse topics",
  },
];

export default function ApiPage() {
  return (
    <main className="flex flex-1 flex-col">
      <PageOpening title="API Reference">
        <p>
          The REST and MQTT references are generated from the platform&apos;s contracts at build
          time, so they always match what the API actually serves.
        </p>
      </PageOpening>
      <div className="public-wrap py-16">
        <LinkTiles tiles={cards} />
      </div>
    </main>
  );
}
