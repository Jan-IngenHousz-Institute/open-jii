import { Link } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { SEED_LABEL_LIMIT } from "../../modules/seeds/core/models/label.ts";
import type { SeedLabelSource } from "../../modules/seeds/core/models/label.ts";
import { addSeedLabelPackets } from "../../modules/seeds/core/rules/label.ts";
import { getSeedLabelPacketIds } from "../../modules/seeds/presentation/seeds-labels.functions.ts";
import { Button } from "../ui/button.tsx";

interface Queue {
  ready: boolean;
  packetIds: string[];
  add: (source: SeedLabelSource) => Promise<void>;
  remove: (id: string) => void;
  clear: () => void;
}
const Context = createContext<Queue | null>(null);
export function SeedLabelQueueProvider({ children }: { children?: ReactNode }) {
  const [packetIds, setPacketIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const current = useRef(packetIds);
  const active = useRef(true);
  const revision = useRef(0);
  useEffect(() => {
    active.current = true;
    setReady(true);
    return () => {
      active.current = false;
    };
  }, []);
  function replace(ids: string[]) {
    current.current = ids;
    setPacketIds(ids);
  }
  const queue: Queue = {
    ready,
    packetIds,
    async add(source) {
      if (source.kind === "packets" && source.packetIds.length > SEED_LABEL_LIMIT)
        throw new Error(`Select at most ${SEED_LABEL_LIMIT} packets for one print queue.`);
      const startedRevision = revision.current;
      const incoming = await getSeedLabelPacketIds({ data: source });
      if (!active.current || startedRevision !== revision.current) return;
      if (!incoming.length) throw new Error("No packets are available for this selection.");
      replace(addSeedLabelPackets(current.current, incoming));
    },
    remove(id) {
      replace(current.current.filter((value) => value !== id));
    },
    clear() {
      revision.current++;
      replace([]);
    },
  };
  return <Context value={queue}>{children}</Context>;
}
export function useSeedLabelQueue() {
  const queue = useContext(Context);
  if (!queue) throw new Error("Label queue is unavailable");
  return queue;
}
export function SeedLabelNavigation() {
  const { packetIds } = useSeedLabelQueue();
  return (
    <nav aria-label="Seed labels" className="mb-6 flex flex-wrap gap-4 text-sm">
      <Link to="/seeds/labels" className="text-primary underline">
        Labels ({packetIds.length})
      </Link>
      <Link to="/seeds/scan" className="text-primary underline">
        Scan a label
      </Link>
    </nav>
  );
}
export function SeedQueueLabelsButton({
  source,
  children = "Add labels to queue",
}: {
  source: SeedLabelSource;
  children?: ReactNode;
}) {
  const queue = useSeedLabelQueue();
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState(""),
    [failed, setFailed] = useState(false);
  return (
    <div className="space-y-2">
      <Button
        className="transition-none"
        variant="outline"
        disabled={!queue.ready || pending}
        onClick={async () => {
          setPending(true);
          setMessage("");
          try {
            await queue.add(source);
            setFailed(false);
            setMessage("Added to label queue.");
          } catch (error) {
            setFailed(true);
            setMessage(error instanceof Error ? error.message : "Could not queue labels");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Adding…" : children}
      </Button>
      {message && (
        <p role={failed ? "alert" : "status"} className="text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
