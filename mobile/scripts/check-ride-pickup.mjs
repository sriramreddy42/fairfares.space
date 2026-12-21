import assert from "node:assert/strict";
import { pickupLabels, usablePickupFix } from "../src/utils/ridePickup.ts";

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
