import { notFound } from "next/navigation";

import { AssistantPanel } from "./assistant-panel";

export default function AssistantSpikePage() {
  // eslint-disable-next-line no-restricted-properties -- Next inlines its built-in mode at build time.
  if (process.env.NODE_ENV !== "development") notFound();
  return <AssistantPanel />;
}
