import source from "../../../content/legal/responsible-disclosure.md?raw";
import { parseMarkdown } from "../../lib/markdown.tsx";

// Maintain this fixed expiry when reviewing the published disclosure policy.
export const SECURITY_EXPIRES = "2027-04-30T23:59:59Z";

export function securityText(environment: Record<string, string | undefined>) {
  const { data, content } = parseMarkdown(source);
  const contact = content.match(/\]\((mailto:[^)]+)\)/)?.[1];
  if (!contact) throw new Error("The disclosure policy needs a security contact");
  const configured = new URL(environment.BETTER_AUTH_URL || "https://lab.openjii.org");
  // HTTP origins are used only for local development. Published canonicals use HTTPS.
  const origin = configured.protocol === "https:" ? configured.origin : "https://lab.openjii.org";
  return new Response(
    [
      `# openJII Lab, version ${data.version}. ${data.legal_review_status}.`,
      `Contact: ${contact}`,
      `Expires: ${SECURITY_EXPIRES}`,
      `Canonical: ${origin}/.well-known/security.txt`,
      `Policy: ${origin}/legal/responsible-disclosure`,
      "Preferred-Languages: en",
      "",
    ].join("\n"),
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    },
  );
}
