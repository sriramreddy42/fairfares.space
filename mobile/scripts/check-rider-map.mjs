import assert from "node:assert/strict";
import { plannedTripMap, riderMapRoute } from "../src/utils/riderMap.ts";

const pickup = { latitude: 39.74, longitude: -104.98 };
const stop = { latitude: 39.58, longitude: -104.87 };
const start = { latitude: 39.8, longitude: -105 };
const gps = { latitude: 39.61, longitude: -104.9 };

assert.deepEqual(riderMapRoute(true, false, pickup, pickup, start, null), { origin: start, kind: "start" });
assert.deepEqual(riderMapRoute(true, false, pickup, pickup, null, null), { origin: pickup, kind: "stop" });
assert.equal(riderMapRoute(true, false, pickup, pickup, null, gps).kind, "driver");
for (const driver of [null, gps, null, stop, null]) {
  const route = riderMapRoute(true, true, stop, pickup, start, driver);
  assert.equal(route.origin, driver ?? pickup);
  assert.equal(route.kind, driver ? "driver" : "pickup");
}
assert.equal(riderMapRoute(true, true, stop, null, null, null).kind, "stop");
assert.equal(riderMapRoute(false, true, stop, pickup, start, gps), null);
assert.equal(riderMapRoute(true, true, null, pickup, start, gps), null);
console.log("Rider pickup, GPS loss/recovery, arrival and inactive map checks passed");
assert.deepEqual(plannedTripMap(pickup, stop), {origin: pickup, destination: stop});
assert.deepEqual(plannedTripMap(pickup, null), {origin: pickup, destination: pickup});
assert.deepEqual(plannedTripMap(null, stop), {origin: stop, destination: stop});
assert.equal(plannedTripMap(null, null), null);
