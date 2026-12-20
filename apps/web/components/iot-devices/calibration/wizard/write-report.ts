import {
  BLOCK_REPLIES_MAX_CHARS,
  WRITE_ERROR_MAX_CHARS,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationWriteExchanges,
  CalibrationWriteResults as ReportedWriteResults,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults, DeviceExchange } from "@repo/iot";

export interface WriteReport {
  writeResults: ReportedWriteResults;
  exchanges: CalibrationWriteExchanges;
}

/**
 * Each block's verdict, and its exchanges, cut to what the contract lets them hold. A report
 * the contract refuses would leave the write unrecorded, and a retry would send it again.
 */
export function writeReportOf(results: CalibrationWriteResults): WriteReport {
  const writeResults: ReportedWriteResults = {};
  const exchanges: CalibrationWriteExchanges = {};
  for (const [block, { exchanges: sent, verified, error }] of Object.entries(results)) {
    writeResults[block] =
      error === undefined
        ? { verified }
        : { verified, error: error.slice(0, WRITE_ERROR_MAX_CHARS) };
    exchanges[block] = fitExchanges(sent);
  }

  return { writeResults, exchanges };
}

/**
 * Replies and errors stay whole while the block's share lasts. The one that crosses it keeps
 * only its start, so a unit that never stopped printing cannot cost the write its record.
 */
function fitExchanges(sent: DeviceExchange[]): CalibrationWriteExchanges[string] {
  let room = BLOCK_REPLIES_MAX_CHARS;
  const fit = (text: string): string => {
    const kept = text.slice(0, room);
    room -= kept.length;
    return kept;
  };

  return sent.map(({ command, reply, error }) => {
    const keptReply = reply === null ? null : fit(reply);
    const keptError = error === undefined ? undefined : fit(error);
    const isCut = keptReply !== reply || keptError !== error;

    return {
      command,
      reply: keptReply,
      ...(keptError !== undefined && { error: keptError }),
      ...(isCut && { cut: true }),
    };
  });
}
