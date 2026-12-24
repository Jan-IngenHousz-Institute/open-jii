import type { ReactNode } from "react";

interface AssistantNoticeProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function AssistantNotice({ title, children, action }: AssistantNoticeProps) {
  return (
    <div className="bg-muted flex flex-col items-start gap-2 rounded-lg border p-3 text-sm">
      <p className="font-semibold">{title}</p>
      {children && <div className="self-stretch text-pretty">{children}</div>}
      {action}
    </div>
  );
}
