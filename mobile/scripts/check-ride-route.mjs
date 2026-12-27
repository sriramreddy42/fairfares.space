import assert from "node:assert/strict";
import { selectActiveRideRoute } from "../src/utils/rideRoute.ts";

const pickup = { latitude: 1, longitude: 2 };
const destination = { latitude: 3, longitude: 4 };
const cases = [
  [{ driver: false, rideId: "r1", phase: "PICKUP", pickup, destination }, "r1", "PICKUP", pickup],
  [{ driver: false, rideId: "r1", phase: "ONBOARD", pickup, destination }, "r1", "ONBOARD", destination],
  [{ driver: false, rideId: "r1", phase: "DROPOFF", pickup, destination }, "r1", "DROPOFF", destination],
  [{ driver: true, rideId: "r1", phase: "PICKUP", pickup, destination, nextStop: { ...pickup, rideId: "r1", phase: "PICKUP" } }, "r1", "PICKUP", pickup],
  [{ driver: true, rideId: "visible", phase: "PICKUP", pickup, destination, nextStop: { ...destination, rideId: "r2", phase: "DROPOFF" } }, "r2", "DROPOFF", destination],
];
for (const [input, rideId, phase, target] of cases) {
  const result = selectActiveRideRoute(input);
  assert.equal(result.rideId, rideId);
  assert.equal(result.phase, phase);
  assert.deepEqual({ latitude: result.target.latitude, longitude: result.target.longitude }, target);
}
console.log("Ride pickup, onboard, drop-off, and ordered-driver route checks passed");
