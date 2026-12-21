import assert from "node:assert/strict";
import { liveTripStage, tripEta } from "../src/utils/tripEta.ts";

const base = { available: true, status: "EN_ROUTE", phase: "PICKUP", location: { ageSeconds: 3 },
  trip: { etaMinutes: 8, source: "ROUTED" } };
const eta = (changes = {}, phase = "PICKUP") => tripEta("EN_ROUTE", phase, { ...base, ...changes }, 1000);
assert.deepEqual(eta(), { minutes: 8, expires: 46000 });
assert.deepEqual(eta({ phase: "DROPOFF", location: { ageSeconds: 82 } }, "DROPOFF"), { minutes: 8, expires: 9000 });
for (const change of [{ stale: true }, { available: false }, { status: "ARRIVED" }, { status: "COMPLETED" },
  { phase: "DROPOFF" }, { location: {ageSeconds: 90} }, {location: undefined}, { trip: null },
  { trip: { etaMinutes: 11, source: "STRAIGHT_LINE" } }, { trip: { etaMinutes: null, source: "ROUTED" } }]) {
  assert.equal(eta(change), undefined);
}
assert.equal(eta({phase:"ONBOARD"}, "ONBOARD"), undefined);

for (const [dispatchStatus, dispatchPhase, expected] of [
  ["ACCEPTED", "PICKUP", undefined],
  ["EN_ROUTE", "PICKUP", "Heading to pickup"],
  ["ARRIVED", "PICKUP", "Arrived at pickup"],
  ["IN_PROGRESS", "ONBOARD", "Ride in progress"],
  ["EN_ROUTE", "DROPOFF", "Heading to destination"],
  ["ARRIVED", "DROPOFF", "Arrived at destination"],
  ["COMPLETED", "DROPOFF", undefined],
  ["CANCELLED", "PICKUP", undefined]
]) {
  assert.equal(liveTripStage([{ dispatchStatus, dispatchPhase }]).stage, expected);
}
assert.equal(liveTripStage([{ dispatchStatus: "ARRIVED", tripCompleted: true }]).active, undefined);
assert.equal(liveTripStage([]).active, undefined);
