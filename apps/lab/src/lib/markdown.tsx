import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { ScrollRegion } from "../components/ui/scroll-region.tsx";

export { parseMarkdown } from "./markdown-metadata.ts";

/** Raw HTML is ignored. React escapes text and react-markdown filters unsafe URLs. */
export function Markdown({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div
      className={`prose max-w-none break-words prose-slate dark:prose-invert prose-headings:font-semibold prose-a:text-primary ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          table: ({ children }) => (
            <ScrollRegion label="Table">
              <table>{children}</table>
            </ScrollRegion>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
