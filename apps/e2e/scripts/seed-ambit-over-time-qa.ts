import { seedAmbitReadings } from "../ambit-over-time-fixtures.ts";

const experiment = await seedAmbitReadings();
console.log(`Ambit QA data ready in ${experiment.name} (${experiment.id}).`);
