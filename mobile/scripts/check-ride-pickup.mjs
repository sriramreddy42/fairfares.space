import assert from "node:assert/strict";
import { pickupLabels, usablePickupFix, resolvePickupPosition, withinPickupDeadline } from "../src/utils/ridePickup.ts";

assert.deepEqual(pickupLabels({
  streetNumber: "123", street: "Grant St", district: "Capitol Hill"
}, "Denver, CO"), {
  detail: "123 Grant St, Capitol Hill, Denver, CO", area: "Capitol Hill, Denver, CO"
});
assert.deepEqual(pickupLabels({
  name: "Bus Stand", district: "Kamareddy"
}, "Kamareddy, Telangana, India"), {
  detail: "Bus Stand, Kamareddy, Telangana, India", area: "Kamareddy, Telangana, India"
});
assert.equal(pickupLabels(undefined, "").area, "");
assert.equal(usablePickupFix(1000, 10, 2000), true);
assert.equal(usablePickupFix(1000, 100, 31000), true);
assert.equal(usablePickupFix(1000, 10, 31001), false);
assert.equal(usablePickupFix(1000, 101, 2000), false);
assert.equal(usablePickupFix(1000, null, 2000), false);
assert.equal(usablePickupFix(1000, -1, 2000), false);

const precise = { timestamp: Date.now(), coords: { accuracy: 8 } };
const fresh = { timestamp: Date.now(), coords: { accuracy: 4 } };
let requests = 0;
const acquire = async () => { requests++; return fresh; };
const active = () => true;
assert.equal(await resolvePickupPosition(async () => precise, acquire, active), precise);
assert.equal(await resolvePickupPosition(async () => null, acquire, () => false), undefined);
assert.equal(requests, 0);
for (const cached of [null, { ...precise, timestamp: Date.now() - 11000 },
  { ...precise, coords: { accuracy: 26 } }, { ...precise, coords: { accuracy: null } }]) {
  assert.equal(await resolvePickupPosition(async () => cached, acquire, active), fresh);
}
assert.equal(await resolvePickupPosition(async () => { throw Error("unavailable"); }, acquire, active), fresh);
assert.equal(await resolvePickupPosition(() => new Promise(() => {}), acquire, active), fresh);
assert.equal(requests, 6);
assert.equal(await withinPickupDeadline(new Promise(() => {}), 5), undefined);
assert.equal(await withinPickupDeadline(Promise.resolve("street"), 500), "street");
console.log("Pickup labels, cache accuracy, cancellation, fallback and deadlines passed");
