const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

// expo-camera brings two Google scanner libraries that each declare a portrait-only screen. The
// app scans with its own CameraView and opens neither.
const scannerScreens = [
  "com.google.mlkit.vision.codescanner.internal.GmsBarcodeScanningDelegateActivity",
  "com.google.mlkit.vision.documentscanner.internal.GmsDocumentScanningDelegateActivity",
];

module.exports = (config) =>
  withAndroidManifest(config, (config) => {
    const manifest = AndroidConfig.Manifest.ensureToolsAvailable(config.modResults);
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const otherActivities = (application.activity ?? []).filter(
      (activity) => !scannerScreens.includes(activity.$["android:name"]),
    );

    application.activity = [
      ...otherActivities,
      ...scannerScreens.map((name) => ({ $: { "android:name": name, "tools:node": "remove" } })),
    ];

    return config;
  });
