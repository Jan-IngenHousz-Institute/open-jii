import { notFound } from "next/navigation";

import { AssistantPanel } from "./assistant-panel";

export default function AssistantSpikePage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AssistantPanel />;
}
