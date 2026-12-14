import { defineRequestState, hasRequestState } from "@better-auth/core/context";

// What one committed approval write changed. writeId names that write alone.
export interface OAuthApprovalWrite {
  writeId: string;
  approvalId: string;
  userId: string;
  clientId: string;
  created: boolean;
  scopesBefore: string[];
  scopesAfter: string[];
  savedAt: Date;
}

const approvalWrite = defineRequestState<OAuthApprovalWrite | undefined>(() => undefined);

// The approval write the current Better Auth request committed, if it made one.
export async function readOAuthApprovalWrite(): Promise<OAuthApprovalWrite | undefined> {
  return (await hasRequestState()) ? approvalWrite.get() : undefined;
}

export async function recordOAuthApprovalWrite(write: OAuthApprovalWrite) {
  if (await hasRequestState()) await approvalWrite.set(write);
}
