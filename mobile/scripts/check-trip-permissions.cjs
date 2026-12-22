const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const manifest = fs.readFileSync(path.join(__dirname,
  "../android/app/build/intermediates/bundle_manifest/release/processApplicationManifestReleaseForBundle/AndroidManifest.xml"), "utf8");
const permissions = new Set([...manifest.matchAll(/<uses-permission\b[^>]*android:name="android\.permission\.([^"]+)"/g)].map(m => m[1]));
for (const p of ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION"]) {
  assert(permissions.has(p), "Missing trip permission " + p);
}
for (const p of ["ACCESS_BACKGROUND_LOCATION", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "FOREGROUND_SERVICE_MICROPHONE"]) {
  assert(!permissions.has(p), "Unexpected permission " + p);
}
assert.match(manifest, /<service\b[^>]*android:name="expo\.modules\.location\.services\.LocationTaskService"[^>]*android:foregroundServiceType="location"/);
console.log("Trip permission checks passed for the release bundle manifest");
