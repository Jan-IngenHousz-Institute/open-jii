import { seedTimedListReadings } from "../timed-list-fixtures.ts";

const experiment = await seedTimedListReadings();
console.log(`Timed list QA data ready in ${experiment.name} (${experiment.id}).`);
