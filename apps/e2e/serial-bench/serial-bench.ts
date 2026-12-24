import type { ChosenPort, PortIds } from "./serial-stand-in.ts";

/**
 * Part of a reply, which the unit prints once it has spent `afterMs` producing it. Text on the
 * bench is bytes, one character per byte.
 */
export interface ReplySegment {
  afterMs: number;
  text: string;
}

/** A simulated instrument on the far end of a port. */
export interface SimulatedUnit {
  readonly id: string;
  /** What its port gives as its USB ids. Without them, the ESP32's own USB. */
  readonly portIds?: PortIds;
  /** What the unit prints because its port was opened. Without it, nothing. */
  open?(): ReplySegment[];
  /** Takes the bytes the host wrote and returns everything the unit prints in reply, in order. */
  receive(text: string): ReplySegment[];
}

/** How the bench reaches the page side of the stand-in. */
export interface PageLink {
  deliver(portId: string, chunk: string): Promise<void>;
  unplug(portId: string): Promise<void>;
}

export interface TrafficEntry {
  direction: "toUnit" | "fromUnit";
  text: string;
}

const ESP32_USB: PortIds = { usbVendorId: 0x303a, usbProductId: 0x1001 };

/** The most bytes one read hands the page. */
const CHUNK_SIZE = 8;
/** The gap before each chunk, so no reply lands in the tick of the write that asked for it. */
const CHUNK_GAP_MS = 3;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The Node side of the simulated serial ports: which units are plugged in and what they say. */
export class SerialBench {
  private readonly units = new Map<string, SimulatedUnit>();
  private readonly log = new Map<string, TrafficEntry[]>();
  private readonly unplugged = new Set<string>();
  private chosen: string | null = null;
  private delivery: Promise<void> = Promise.resolve();
  private readonly failures: string[] = [];
  private readonly errors: string[] = [];

  constructor(private readonly link: PageLink) {}

  plug(unit: SimulatedUnit): void {
    this.units.set(unit.id, unit);
    this.log.set(unit.id, []);
    this.unplugged.delete(unit.id);
  }

  /** The unit that answers the next port request, as a person picks one in the chooser. */
  choose(unitId: string): void {
    this.unitFor(unitId);
    this.chosen = unitId;
  }

  async unplug(unitId: string): Promise<void> {
    this.unitFor(unitId);
    this.unplugged.add(unitId);
    await this.link.unplug(unitId);
  }

  traffic(unitId: string): TrafficEntry[] {
    return [...(this.log.get(unitId) ?? [])];
  }

  /** Everything the host wrote to the unit, joined. */
  written(unitId: string): string {
    return this.joined(unitId, "toUnit");
  }

  /** Everything the unit sent the host, joined. */
  answered(unitId: string): string {
    return this.joined(unitId, "fromUnit");
  }

  /** Replies that never reached the page, each with the reason its delivery failed. */
  get failedDeliveries(): readonly string[] {
    return [...this.failures];
  }

  /** Writes a simulated unit could not answer, each with the reason it gave. */
  get unitErrors(): readonly string[] {
    return [...this.errors];
  }

  requestPort(): ChosenPort | null {
    const chosen = this.chosen;
    this.chosen = null;
    return chosen === null
      ? null
      : { portId: chosen, ids: this.unitFor(chosen).portIds ?? ESP32_USB };
  }

  open(portId: string): void {
    this.queue(portId, this.unitFor(portId).open?.() ?? []);
  }

  write(portId: string, text: string): void {
    const unit = this.unitFor(portId);
    if (this.unplugged.has(portId)) {
      return;
    }

    this.record(portId, "toUnit", text);
    let reply: ReplySegment[];
    try {
      reply = unit.receive(text);
    } catch (error) {
      // Thrown into the page it only errors the port's stream, so the reason is kept here.
      this.errors.push(`${portId}: ${messageOf(error)}`);
      throw error;
    }
    this.queue(portId, reply);
  }

  private queue(portId: string, reply: ReplySegment[]): void {
    const isSilent = reply.every((segment) => segment.text.length === 0);
    if (isSilent) {
      return;
    }

    // One failed delivery is recorded, and the replies queued after it still go out.
    this.delivery = this.delivery
      .then(() => this.send(portId, reply))
      .catch((error: unknown) => {
        this.failures.push(`${portId}: ${messageOf(error)}`);
      });
  }

  private async send(portId: string, reply: ReplySegment[]): Promise<void> {
    for (const segment of reply) {
      if (segment.afterMs > 0) await sleep(segment.afterMs);

      for (const chunk of this.chunks(segment.text)) {
        await sleep(CHUNK_GAP_MS);
        if (this.unplugged.has(portId)) {
          return;
        }

        this.record(portId, "fromUnit", chunk);
        await this.link.deliver(portId, chunk);
      }
    }
  }

  /** At least two chunks for any reply longer than one byte, as a real port splits them. */
  private chunks(reply: string): string[] {
    const size = Math.max(1, Math.min(CHUNK_SIZE, Math.ceil(reply.length / 2)));
    const chunks: string[] = [];
    for (let start = 0; start < reply.length; start += size) {
      chunks.push(reply.slice(start, start + size));
    }
    return chunks;
  }

  private record(portId: string, direction: TrafficEntry["direction"], text: string): void {
    this.log.get(portId)?.push({ direction, text });
  }

  private joined(unitId: string, direction: TrafficEntry["direction"]): string {
    return this.traffic(unitId)
      .filter((entry) => entry.direction === direction)
      .map((entry) => entry.text)
      .join("");
  }

  private unitFor(unitId: string): SimulatedUnit {
    const unit = this.units.get(unitId);
    if (unit === undefined) {
      throw new Error(`No simulated unit ${unitId} is plugged into the bench`);
    }
    return unit;
  }
}
