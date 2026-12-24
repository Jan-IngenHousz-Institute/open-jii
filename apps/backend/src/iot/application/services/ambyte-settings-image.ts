import { Injectable } from "@nestjs/common";

import { AMBYTE_ZONES } from "@repo/api/domains/iot/ambyte-zone-table";

import { NvsPartition } from "./nvs-partition";

export interface WifiNetwork {
  ssid: string;
  password: string;
}

/** What one Ambyte's settings image is built from, before its URIs and topics are derived. */
export interface AmbyteSettings {
  deviceName: string;
  timezone: string;
  /** The broker host the device connects to, as onboarding returns it. */
  endpoint: string;
  thingName: string;
  /** The experiment's ingest topic prefix, as onboarding returns it. */
  topicPrefix: string;
  certificatePem: string;
  privateKeyPem: string;
  network: WifiNetwork;
  /** The release written with the image. */
  firmwareVersion: string;
  /** Seconds since the epoch. The firmware takes it as its clock when its own is unset or behind. */
  flashTime: number;
}

// The partition table every Ambyte release flashes puts the settings partition here.
const SETTINGS_PARTITION_OFFSET = 0x9000;
const SETTINGS_PARTITION_SIZE = 0x6000;

// AWS IoT issues no root CA with a certificate; this is the public root the device trusts.
const AMAZON_ROOT_CA_1 = `-----BEGIN CERTIFICATE-----
MIIDQTCCAimgAwIBAgITBmyfz5m/jAo54vB4ikPmljZbyjANBgkqhkiG9w0BAQsF
ADA5MQswCQYDVQQGEwJVUzEPMA0GA1UEChMGQW1hem9uMRkwFwYDVQQDExBBbWF6
b24gUm9vdCBDQSAxMB4XDTE1MDUyNjAwMDAwMFoXDTM4MDExNzAwMDAwMFowOTEL
MAkGA1UEBhMCVVMxDzANBgNVBAoTBkFtYXpvbjEZMBcGA1UEAxMQQW1hem9uIFJv
b3QgQ0EgMTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBALJ4gHHKeNXj
ca9HgFB0fW7Y14h29Jlo91ghYPl0hAEvrAIthtOgQ3pOsqTQNroBvo3bSMgHFzZM
9O6II8c+6zf1tRn4SWiw3te5djgdYZ6k/oI2peVKVuRF4fn9tBb6dNqcmzU5L/qw
IFAGbHrQgLKm+a/sRxmPUDgH3KKHOVj4utWp+UhnMJbulHheb4mjUcAwhmahRWa6
VOujw5H5SNz/0egwLX0tdHA114gk957EWW67c4cX8jJGKLhD+rcdqsq08p8kDi1L
93FcXmn/6pUCyziKrlA4b9v7LWIbxcceVOF34GfID5yHI9Y/QCB/IIDEgEw+OyQm
jgSubJrIqg0CAwEAAaNCMEAwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMC
AYYwHQYDVR0OBBYEFIQYzIU07LwMlJQuCFmcx7IQTgoIMA0GCSqGSIb3DQEBCwUA
A4IBAQCY8jdaQZChGsV2USggNiMOruYou6r4lK5IpDB/G/wkjUu0yKGX9rbxenDI
U5PMCCjjmCXPI6T53iHTfIUJrU6adTrCC2qJeHZERxhlbI1Bjjt/msv0tadQ1wUs
N+gDS63pYaACbvXy8MWy7Vu33PqUXHeeE6V/Uq2V8viTO96LXFvKWlJbYK8U90vv
o/ufQJVtMVT8QtPHRh8jrdkPSHCa2XV4cdFyQzR1bldZwgJcJmApzyMZFo6IQ6XU
5MsI+yMRQ+hDKXJioaldXgjUkK642M4UwtBV8ob2xJNDd2ZhwLnoQdeXeGADbkpy
rqXRfboQnoZsG4q5WTP468SQvvG5
-----END CERTIFICATE-----
`;

// Legacy identity strings every unit in the fleet reports; the release reports its own version.
const DEVICE_ID = "03:25:07:04";
const PROTOCOL_ID = "3517";
const DEVICE_VERSION = "1";
const DEVICE_FIRMWARE = "1";

const TOPIC_SENSOR_VERSION = "v1.0";
const BROKER_PORT = 8883;

// The firmware keeps the name in a 64-byte buffer. Quotes and backslashes stay out because the
// console reads the name back as a quoted argument.
const MAX_NAME_LENGTH = 63;
const WRITABLE_NAME = /^[\x20\x21\x23-\x5b\x5d-\x7e]+$/;

/**
 * The settings partition the Ambyte reads its identity, certificate, broker settings, Wi-Fi
 * network and clock seed from at boot, laid out entry for entry as the firmware expects it,
 * without the schedule provenance a baked schedule adds.
 */
@Injectable()
export class AmbyteSettingsImage {
  readonly offset = SETTINGS_PARTITION_OFFSET;

  /** The firmware reads one network, so the image holds the first one it is given. */
  readonly networkCapacity = 1;

  readonly maxNameLength = MAX_NAME_LENGTH;

  holdsTimezone(timezone: string): boolean {
    return AMBYTE_ZONES.has(timezone);
  }

  holdsDeviceName(name: string): boolean {
    return name.length <= MAX_NAME_LENGTH && WRITABLE_NAME.test(name);
  }

  build(settings: AmbyteSettings): Buffer {
    const topicRoot = `${settings.topicPrefix}/${TOPIC_SENSOR_VERSION}/${settings.thingName}`;

    return new NvsPartition(SETTINGS_PARTITION_SIZE)
      .namespace("device_cfg")
      .string("mqtt_uri", `mqtts://${settings.endpoint}:${BROKER_PORT}`)
      .string("mqtt_client_id", settings.thingName)
      .string("mqtt_topic_root", topicRoot)
      .string("device_id", DEVICE_ID)
      .string("protocol_id", PROTOCOL_ID)
      .string("device_name", settings.deviceName)
      .string("device_ver", DEVICE_VERSION)
      .string("device_firm", DEVICE_FIRMWARE)
      .string("firmware_ver", settings.firmwareVersion)
      .string("timezone", settings.timezone)
      .string("cmd_topic", `device/scripts/v1/Ambyte/2/${settings.thingName}`)
      .string("status_topic", `${topicRoot}/status`)
      .u32("flash_time", settings.flashTime)
      .namespace("certs")
      .string("ca_cert", AMAZON_ROOT_CA_1)
      .string("dev_cert", settings.certificatePem)
      .string("dev_key", settings.privateKeyPem)
      .namespace("wifi_creds")
      .string("ssid", settings.network.ssid)
      .string("pass", settings.network.password)
      .namespace("wifi_prov")
      .u8("provisioned", 1)
      .toBuffer();
  }
}
