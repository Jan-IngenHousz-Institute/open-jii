import { db } from "../src/postgres/database.ts";
import { seedCalibrations } from "./seed/calibration.seed.ts";
import { clearSeedData } from "./seed/clear.seed.ts";
import { seedContributors } from "./seed/contributor.seed.ts";
import { seedDashboards } from "./seed/dashboard.seed.ts";
import { seedDeviceGroups } from "./seed/device-group.seed.ts";
import { seedExperimentDevices } from "./seed/experiment-device.seed.ts";
import { seedExperiments } from "./seed/experiment.seed.ts";
import { seedFlows } from "./seed/flow.seed.ts";
import { seedDevices } from "./seed/iot-device.seed.ts";
import { seedMacros } from "./seed/macro.seed.ts";
import { seedNotifications } from "./seed/notification.seed.ts";
import { seedOrganizations } from "./seed/organization.seed.ts";
import { seedProtocolMacroLinks } from "./seed/protocol-macro.seed.ts";
import { seedProtocols } from "./seed/protocol.seed.ts";
import { seedNewcomer, seedUser } from "./seed/user.seed.ts";
import { seedVisits } from "./seed/visit.seed.ts";
import { seedWorkbooks } from "./seed/workbook.seed.ts";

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
    createdMacros,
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
