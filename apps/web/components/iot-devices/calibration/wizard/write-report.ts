import { BLOCK_REPLIES_MAX_CHARS } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationWriteExchanges,
  CalibrationWriteResults as ReportedWriteResults,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults, DeviceExchange } from "@repo/iot";

export interface WriteReport {
  writeResults: ReportedWriteResults;
  exchanges: CalibrationWriteExchanges;
}

/** Each block's verdict, and its exchanges cut to what the contract lets one block's replies hold. */
export function writeReportOf(results: CalibrationWriteResults): WriteReport {
  const writeResults: ReportedWriteResults = {};
  const exchanges: CalibrationWriteExchanges = {};
  for (const [block, { exchanges: sent, ...verdict }] of Object.entries(results)) {
    writeResults[block] = verdict;
    exchanges[block] = fitReplies(sent);
  }

  return { writeResults, exchanges };
}

/**
 * Replies stay whole while the block's share lasts. The reply that crosses it keeps only its
 * start, so a unit that never stopped printing cannot cost the write its record.
 */
function fitReplies(sent: DeviceExchange[]): CalibrationWriteExchanges[string] {
  let room = BLOCK_REPLIES_MAX_CHARS;
  return sent.map((exchange) => {
    if (exchange.reply === null || exchange.reply.length <= room) {
      room -= exchange.reply?.length ?? 0;
      return exchange;
    }

    const kept = exchange.reply.slice(0, room);
    room = 0;
    return { ...exchange, reply: kept, replyCut: true };
  });
}
