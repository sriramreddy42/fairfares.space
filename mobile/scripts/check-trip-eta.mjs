import assert from "node:assert/strict";
import { liveTripStage, tripEta, tripHeading } from "../src/utils/tripEta.ts";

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
assert.equal(liveTripStage([{dispatchStatus:"EN_ROUTE", dispatchPhase:"PICKUP", activityRole:"MINE"}]).stage, "Driver is on the way");
assert.equal(tripHeading(true, false, "Uptown, Denver"), "Heading to Uptown");
assert.equal(tripHeading(false, true, "Centennial, CO"), "Heading to Centennial");
assert.equal(tripHeading(false, false, "", true), "డ్రైవర్ వస్తున్నారు");

const rider = { activityRole: "MINE", dispatchStatus: "ACCEPTED", dispatchPhase: "PICKUP", stopsBefore: 2 };
assert.equal(liveTripStage([rider]).stage, "2 pickups before you");
assert.equal(liveTripStage([{...rider, mixedStops: true}]).stage, "2 stops before yours");
assert.equal(liveTripStage([{...rider, dispatchStatus:"IN_PROGRESS", dispatchPhase:"ONBOARD", stopsBefore:1}]).stage, "1 stop before yours");
assert.equal(liveTripStage([{...rider, dispatchStatus:"EN_ROUTE", dispatchPhase:"DROPOFF", stopsBefore:0}]).stage, "Your stop is next");
assert.equal(tripEta("ACCEPTED","PICKUP",{...base, status:"ACCEPTED", stopsBefore:2, available:false, location:undefined, ageSeconds:12})?.minutes,8);
assert.equal(tripEta("IN_PROGRESS","ONBOARD",{...base, status:"IN_PROGRESS",phase:"ONBOARD",stopsBefore:1})?.minutes,8);
assert.equal(liveTripStage([rider], true).stage, "మీ వంతుకు ముందు ఇంకా 2 పికప్‌లు");
assert.equal(liveTripStage([{...rider, dispatchStatus:"EN_ROUTE", dispatchPhase:"DROPOFF", stopsBefore:0}], true).stage, "తర్వాతి స్టాప్ మీదే");
