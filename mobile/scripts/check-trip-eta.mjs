import assert from "node:assert/strict";
import { tripEta } from "../src/utils/tripEta.ts";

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
