import { FlagServer } from "../serial-bench/flag-server.ts";

const port = Number(process.env.E2E_FLAG_SERVER_PORT ?? "3399");
const server = await FlagServer.start(["iot-devices"], port);
process.stdout.write(`Flag server switching iot-devices on at ${server.origin}\n`);
