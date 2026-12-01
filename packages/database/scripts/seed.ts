import { db } from "../src/postgres/database.js";
import { seedCalibrations } from "./seed/calibration.seed.js";
import { clearSeedData } from "./seed/clear.seed.js";
import { seedContributors } from "./seed/contributor.seed.js";
import { seedDashboards } from "./seed/dashboard.seed.js";
import { seedDeviceGroups } from "./seed/device-group.seed.js";
import { seedExperimentDevices } from "./seed/experiment-device.seed.js";
import { seedExperiments } from "./seed/experiment.seed.js";
import { seedFlows } from "./seed/flow.seed.js";
import { seedDevices } from "./seed/iot-device.seed.js";
import { seedMacros } from "./seed/macro.seed.js";
import { seedNotifications } from "./seed/notification.seed.js";
import { seedOrganizations } from "./seed/organization.seed.js";
import { seedProtocolMacroLinks } from "./seed/protocol-macro.seed.js";
import { seedProtocols } from "./seed/protocol.seed.js";
import { seedNewcomer, seedUser } from "./seed/user.seed.js";
import { seedVisits } from "./seed/visit.seed.js";
import { seedWorkbooks } from "./seed/workbook.seed.js";

/**
 * Order is a dependency order, not a preference: a later seed reads the rows an
 * earlier one returned.
 */
async function main() {
  console.log("Clearing previous seed data...");
  await clearSeedData();

  console.log("Seeding local database...");

  const { user, personalOrganizationId } = await seedUser();
  await seedNewcomer();

  const createdProtocols = await seedProtocols(user, personalOrganizationId);
  const createdMacros = await seedMacros(user, personalOrganizationId);
  await seedProtocolMacroLinks(createdProtocols, createdMacros);

  const createdExperiments = await seedExperiments(user, personalOrganizationId);
  await seedContributors(createdExperiments);
  await seedOrganizations();
  await seedFlows(createdExperiments);
  const createdWorkbooks = await seedWorkbooks(
    user,
    personalOrganizationId,
    createdExperiments,
    createdProtocols,
  );
  await seedDashboards(user, createdExperiments);

  const createdDevices = await seedDevices(user, personalOrganizationId);
  await seedExperimentDevices(user, createdDevices, createdExperiments);
  await seedDeviceGroups(user, personalOrganizationId, createdDevices);

  await seedCalibrations(user, personalOrganizationId, createdDevices);

  await seedNotifications(user, createdExperiments);
  await seedVisits(user, {
    experiments: createdExperiments,
    protocols: createdProtocols,
    macros: createdMacros,
    workbooks: createdWorkbooks,
  });

  console.log("Seed complete!");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await db.$client.end();
  });
