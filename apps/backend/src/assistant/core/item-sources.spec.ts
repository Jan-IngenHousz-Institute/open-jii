import { itemTypeOf } from "./item-sources";

describe("itemTypeOf", () => {
  it.each([
    ["experiments.getExperiment", "experiment"],
    ["experiments.listExperimentDashboards", "dashboard"],
    ["iot.listDeviceExperiments", "experiment"],
    ["iot.getCalibrationDefinition", "calibration_definition"],
    ["sharing.searchGranteeOrganizations", "organization"],
  ])("names what %s returns", (operation, type) => {
    expect(itemTypeOf(operation)).toBe(type);
  });

  // These have an id and a name too, and would link to a page that does not exist.
  it.each([
    "experiments.getExperimentLocations",
    "iot.getIotDeviceGroup",
    "organizations.listOrganizationTeams",
    "users.getUser",
    "workbooks.getWorkbookVersion",
  ])("names nothing for %s", (operation) => {
    expect(itemTypeOf(operation)).toBeUndefined();
  });
});
