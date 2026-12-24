import { createInterface } from "node:readline";
import "reflect-metadata";

import { Rig } from "../rig/rig.ts";
import { StatusBoard } from "../terminal/status-board.ts";
import { VirtualFleet } from "../virtual-ambyte/virtual-fleet.ts";
import { RigOptions } from "./rig-options.ts";

const options = readOptions();
const rig = await Rig.start(options.rig);
const fleet = await VirtualFleet.create(rig, options.fleet);
const board = new StatusBoard(rig.jobs, fleet, console.log);

console.log(`Job calls and image uploads  ${rig.httpUrl}`);
console.log(`Devices, MQTT over TLS       ${rig.mqttUrl}`);
console.log(`Image downloads              ${rig.downloadUrl}`);
console.log(`${fleet.units.length} virtual Ambytes. Press Enter to list them, Ctrl+C to stop.\n`);
fleet.start();

if (process.stdin.isTTY) {
  createInterface({ input: process.stdin }).on("line", () => board.printAll());
}

/** Whoever mistypes an option wants the reason, not a stack trace. */
function readOptions(): RigOptions {
  try {
    return RigOptions.parse(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

async function stop(): Promise<void> {
  await fleet.stop();
  await rig.stop();
  process.exit(0);
}

process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
