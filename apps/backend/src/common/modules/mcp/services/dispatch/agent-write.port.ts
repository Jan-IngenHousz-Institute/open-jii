import type { Transaction } from "@repo/database";

export interface WriteGrant {
  userId: string;
  clientId: string;
  clientName: string;
  grantId: string;
  grantVersion: number;
  writePolicyVersion: number;
  /** Checks the permission inside the reservation. Without it, the app's OAuth consent is checked. */
  authorize?: (tx: Transaction) => Promise<boolean>;
}

export const MCP_AGENT_WRITES = Symbol("MCP_AGENT_WRITES");

/**
 * Atomically reserve (userId, clientId, operation, idempotencyKey). A pending reservation
 * or a finished change with the same key conflicts. No private response is replayed.
 */
export interface AgentWritePort {
  begin(
    data: WriteGrant & {
      operation: string;
      idempotencyKey?: string;
      requestId: string;
      requestHash: string;
    },
    signal?: AbortSignal,
  ): Promise<{ writeId: string }>;
  finish(
    writeId: string,
    result: { outcome: "succeeded" | "partial" } | { outcome: "failed"; notSent?: true },
  ): Promise<void>;
}

export type StartWrite = Parameters<AgentWritePort["begin"]>[0];
export type FinishWrite = Parameters<AgentWritePort["finish"]>[1];
