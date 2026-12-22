"""Regenerate the Ambyte settings images with the flash GUI's own builder.

Run it from a virtual environment holding an ambyte-iot checkout's
flash_gui/requirements.txt, with that checkout's path:

    python generate.py /path/to/ambyte-iot

The committed images came from ambyte-iot 1a7d35d. Each case in inputs.json
becomes <name>.bin. No schedule is baked, so no image holds script_upd.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main(ambyte_iot: Path) -> None:
    sys.path.insert(0, str(ambyte_iot))

    from flash_gui.config import (DEVICE_FIRMWARE, DEVICE_ID, DEVICE_VERSION,
                                  PROTOCOL_ID, TOPIC_SENSOR_VERSION,
                                  default_command_topic, default_status_topic)
    from flash_gui.nvs_builder import ProvisioningPlan, build_nvs_image
    from flash_gui.procedure import mqtt_uri_from_endpoint

    inputs = json.loads((HERE / "inputs.json").read_text(encoding="utf-8"))

    for case in inputs["cases"]:
        thing_name = case["thingName"]
        topic_root = f"{case['topicPrefix']}/{TOPIC_SENSOR_VERSION}/{thing_name}"

        plan = ProvisioningPlan(
            device_name=case["deviceName"],
            timezone=case["timezone"],
            mqtt_uri=mqtt_uri_from_endpoint(case["endpoint"]),
            client_id=thing_name,
            topic_root=topic_root,
            command_topic=default_command_topic(thing_name),
            status_topic=default_status_topic(topic_root),
            device_cert_pem=case["certificatePem"],
            device_key_pem=case["privateKeyPem"],
            wifi_ssid=case["network"]["ssid"],
            wifi_password=case["network"]["password"],
            device_id=DEVICE_ID,
            protocol_id=PROTOCOL_ID,
            device_version=DEVICE_VERSION,
            device_firmware=DEVICE_FIRMWARE,
            firmware_version=case["firmwareVersion"],
        )

        out = HERE / f"{case['name']}.bin"
        build_nvs_image(plan, out, flash_time=case["flashTime"])
        out.with_suffix(".csv").unlink()
        print(f"wrote {out.name}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python generate.py /path/to/ambyte-iot")
    main(Path(sys.argv[1]).resolve())
