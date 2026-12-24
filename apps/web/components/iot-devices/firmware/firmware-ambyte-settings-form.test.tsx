import { createLocation } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentLocation } from "@repo/api/domains/experiment/locations/experiment-locations.schema";

import { FirmwareAmbyteSettingsForm } from "./firmware-ambyte-settings-form";
import type { AmbyteSettingsValues, AmbyteWriteMode } from "./firmware-ambyte-settings-form";

const CANOPY = { id: "55555555-5555-4555-8555-555555555555", name: "Canopy run" };
const GREENHOUSE = { id: "66666666-6666-4666-8666-666666666666", name: "Greenhouse run" };

const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const lookup = vi.hoisted((): { answers?: string } => ({}));

/** The real map, unless a test needs a zone newer than the firmware's table. */
vi.mock("@photostructure/tz-lookup", async (importOriginal) => {
  const { default: tzLookup } = await importOriginal<{
    default: (latitude: number, longitude: number) => string;
  }>();

  return {
    default: (latitude: number, longitude: number) =>
      lookup.answers ?? tzLookup(latitude, longitude),
  };
});

const chamwe = () => createLocation({ name: "Chamwe", latitude: -15.4, longitude: 28.3 });
const kafue = () => createLocation({ name: "Kafue", latitude: -15.77, longitude: 28.18 });
const wageningen = () => createLocation({ name: "Wageningen", latitude: 51.97, longitude: 5.66 });

const FROM = "iot.devices.firmware.flash.ambyte.timezoneFrom";
const CONFIRM = { name: "iot.devices.firmware.flash.ambyte.timezoneConfirm" };
const SITE = { name: "iot.devices.firmware.flash.ambyte.site" };
const FLASH = { name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v1.4.0" };

/** The form over two experiments, each with the sites it is given. */
function renderForm(sites: Record<string, ExperimentLocation[]>) {
  server.mount(contract.experiments.listExperiments, { body: [CANOPY, GREENHOUSE] });
  const locations = server.mount(contract.experiments.getExperimentLocations, {
    body: (call: SpyCall) => sites[String(call.params.id)] ?? [],
  });
  const onWrite = vi.fn<(values: AmbyteSettingsValues, mode: AmbyteWriteMode) => void>();

  render(
    <FirmwareAmbyteSettingsForm
      releaseVersion="v1.4.0"
      runningVersion="1.3.0"
      isIssuing={false}
      onWrite={onWrite}
    />,
  );

  return { onWrite, locations };
}

const user = () => userEvent.setup();
const zoneField = () => screen.getByLabelText("iot.devices.firmware.flash.ambyte.timezone");

async function pickExperiment(name: string) {
  await user().click(
    await screen.findByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
  );
  await user().click(await screen.findByRole("option", { name }));
}

async function pickSite(option: string) {
  await user().click(screen.getByRole("combobox", SITE));
  await user().click(
    await screen.findByRole("option", {
      name: `iot.devices.firmware.flash.ambyte.siteOption:${option}`,
    }),
  );
}

async function typeZone(zone: string) {
  await user().clear(zoneField());
  await user().type(zoneField(), zone);
}

async function flash() {
  await user().click(screen.getByRole("button", FLASH));
}

async function typeNetwork() {
  await user().type(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid"), "JII-Field");
}

describe("FirmwareAmbyteSettingsForm's time zone", () => {
  beforeEach(() => {
    lookup.answers = undefined;
  });

  it("fills in the zone of the experiment's one site, named, with nothing to confirm", async () => {
    const { onWrite } = renderForm({ [CANOPY.id]: [chamwe()] });

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.site:Chamwe`)).toBeVisible();
    expect(zoneField()).toHaveValue("Africa/Lusaka");
    expect(screen.queryByRole("checkbox", CONFIRM)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", SITE)).not.toBeInTheDocument();

    await typeNetwork();
    await flash();

    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: CANOPY.id, timezone: "Africa/Lusaka" }),
        "release",
      );
    });
  });

  it("asks for the site when they are in several zones, and chooses none itself", async () => {
    const { onWrite } = renderForm({ [CANOPY.id]: [chamwe(), wageningen()] });

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.siteNeeded`)).toBeVisible();
    expect(zoneField()).toHaveValue("");
    await typeNetwork();
    await flash();
    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneInvalid"),
    ).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();

    await pickSite("Wageningen:Europe/Amsterdam");

    expect(await screen.findByText(`${FROM}.site:Wageningen`)).toBeVisible();
    expect(zoneField()).toHaveValue("Europe/Amsterdam");
    expect(
      screen.queryByText("iot.devices.firmware.flash.ambyte.timezoneInvalid"),
    ).not.toBeInTheDocument();
    await flash();
    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: "Europe/Amsterdam" }),
        "release",
      );
    });
  });

  it("asks nothing when several sites share one zone", async () => {
    renderForm({ [CANOPY.id]: [chamwe(), kafue()] });

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.sites:2`)).toBeVisible();
    expect(zoneField()).toHaveValue("Africa/Lusaka");
    expect(screen.queryByRole("combobox", SITE)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", CONFIRM)).not.toBeInTheDocument();
  });

  it("offers the browser's zone for an experiment without a site, once confirmed", async () => {
    const { onWrite } = renderForm({});

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.noSite`)).toBeVisible();
    expect(zoneField()).toHaveValue(BROWSER_ZONE);
    await typeNetwork();
    await flash();
    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneUnconfirmed"),
    ).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();

    await user().click(screen.getByRole("checkbox", CONFIRM));
    await flash();

    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: BROWSER_ZONE }),
        "release",
      );
    });
  });

  it("says the sites could not be read, and offers the browser's zone to confirm", async () => {
    renderForm({});
    server.mount(contract.experiments.getExperimentLocations, { status: 500 });

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.unread`)).toBeVisible();
    expect(zoneField()).toHaveValue(BROWSER_ZONE);
    expect(screen.getByRole("checkbox", CONFIRM)).not.toBeChecked();
  });

  it("says so when the firmware does not know the site's zone, and fills in no other", async () => {
    lookup.answers = "Africa/Newly_Named";
    renderForm({ [CANOPY.id]: [chamwe()] });

    await pickExperiment(CANOPY.name);

    expect(
      await screen.findByText(`${FROM}.notInFirmware:Chamwe:Africa/Newly_Named`),
    ).toBeVisible();
    expect(zoneField()).toHaveValue("");
  });

  it("refills on another experiment, asking to confirm the browser's zone again", async () => {
    renderForm({ [CANOPY.id]: [], [GREENHOUSE.id]: [wageningen()] });

    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.noSite`);
    await user().click(screen.getByRole("checkbox", CONFIRM));
    await pickExperiment(GREENHOUSE.name);

    expect(await screen.findByText(`${FROM}.site:Wageningen`)).toBeVisible();
    expect(zoneField()).toHaveValue("Europe/Amsterdam");

    await pickExperiment(CANOPY.name);

    expect(await screen.findByText(`${FROM}.noSite`)).toBeVisible();
    expect(zoneField()).toHaveValue(BROWSER_ZONE);
    expect(screen.getByRole("checkbox", CONFIRM)).not.toBeChecked();
  });

  it("keeps a typed zone over another experiment, and takes it only once confirmed", async () => {
    const { onWrite } = renderForm({
      [CANOPY.id]: [chamwe()],
      [GREENHOUSE.id]: [wageningen()],
    });

    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.site:Chamwe`);
    await typeZone("Africa/Nairobi");

    expect(screen.getByText(`${FROM}.operatorOverSite:Chamwe:Africa/Lusaka`)).toBeVisible();

    await pickExperiment(GREENHOUSE.name);

    expect(
      await screen.findByText(`${FROM}.operatorOverSite:Wageningen:Europe/Amsterdam`),
    ).toBeVisible();
    expect(zoneField()).toHaveValue("Africa/Nairobi");
    await typeNetwork();
    await flash();
    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneUnconfirmed"),
    ).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();

    await user().click(screen.getByRole("checkbox", CONFIRM));
    await flash();

    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: GREENHOUSE.id, timezone: "Africa/Nairobi" }),
        "release",
      );
    });
  });

  it("offers the location's zone again once the field is left empty", async () => {
    renderForm({ [CANOPY.id]: [chamwe()] });

    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.site:Chamwe`);
    await typeZone("Africa/Nairobi");
    await user().clear(zoneField());

    expect(zoneField()).toHaveValue("");

    await user().tab();

    expect(zoneField()).toHaveValue("Africa/Lusaka");
    expect(screen.getByText(`${FROM}.site:Chamwe`)).toBeVisible();
    expect(screen.queryByRole("checkbox", CONFIRM)).not.toBeInTheDocument();
  });

  it("takes the zone of the location already chosen when it is chosen again over a typed one", async () => {
    renderForm({ [CANOPY.id]: [chamwe(), wageningen()] });

    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.siteNeeded`);
    await pickSite("Wageningen:Europe/Amsterdam");
    await typeZone("Africa/Nairobi");

    expect(screen.getByText(`${FROM}.operator`)).toBeVisible();

    await pickSite("Wageningen:Europe/Amsterdam");

    expect(await screen.findByText(`${FROM}.site:Wageningen`)).toBeVisible();
    expect(zoneField()).toHaveValue("Europe/Amsterdam");
    expect(screen.queryByRole("checkbox", CONFIRM)).not.toBeInTheDocument();
  });

  it("keeps no zone of the previous experiment while the next one's locations load", async () => {
    let answer: () => void = () => undefined;
    const { onWrite } = renderForm({ [CANOPY.id]: [chamwe()] });
    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.site:Chamwe`);
    server.mount(contract.experiments.getExperimentLocations, {
      body: [wageningen()],
      unblock: new Promise<void>((resolve) => {
        answer = resolve;
      }),
    });

    await pickExperiment(GREENHOUSE.name);

    expect(await screen.findByText(`${FROM}.reading`)).toBeVisible();
    expect(zoneField()).toHaveValue("");
    await typeNetwork();
    await flash();
    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneInvalid"),
    ).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();

    answer();

    expect(await screen.findByText(`${FROM}.site:Wageningen`)).toBeVisible();
    expect(zoneField()).toHaveValue("Europe/Amsterdam");
  });

  it("refuses a zone the firmware does not know", async () => {
    const { onWrite } = renderForm({});

    await pickExperiment(CANOPY.name);
    await screen.findByText(`${FROM}.noSite`);
    await typeZone("Africa/Chamwe");
    await user().click(screen.getByRole("checkbox", CONFIRM));
    await typeNetwork();
    await flash();

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneUnknown"),
    ).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();
  });

  it("reads no site before an experiment is picked", async () => {
    const { locations } = renderForm({});

    expect(await screen.findByText(`${FROM}.noExperiment`)).toBeVisible();
    expect(zoneField()).toHaveValue(BROWSER_ZONE);
    expect(locations.called).toBe(false);
  });
});
