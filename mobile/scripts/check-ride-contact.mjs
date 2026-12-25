import assert from "node:assert/strict";
import { canCallRide, chatRideContact } from "../src/utils/rideContact.ts";

const ride = { id: "a", activityRole: "MINE", role: "RIDER", acceptedDriverRideId: "offer", ownerUserId: 4 };
for (const dispatchStatus of ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"]) {
  const rider = { ...ride, dispatchStatus };
  assert.equal(chatRideContact([rider], 4, "offer"), rider);
  assert.equal(chatRideContact([rider], 4, "a"), rider);
  assert.equal(chatRideContact([rider], 4, "unrelated"), undefined);
  assert.equal(chatRideContact([rider], 5, "a"), undefined);
  assert.equal(canCallRide({ ...rider, isExpired: true }), false);
  const passengers = [1,2,3].map(ownerUserId => ({
    ownerUserId, id: String(ownerUserId), matchedRideId: "offer", activityRole: "DRIVER_NOTIFICATION", dispatchStatus
  }));
  for (const person of passengers) {
    assert.equal(chatRideContact(passengers, person.ownerUserId, "offer"), person);
    assert.equal(chatRideContact(passengers, person.ownerUserId, person.id), person);
  }
  passengers[0].dispatchStatus = "COMPLETED";
  assert.equal(chatRideContact(passengers, 1, "offer"), undefined);
  assert.equal(chatRideContact(passengers, 2, "offer"), passengers[1]);
}
for (const dispatchStatus of ["PENDING","DECLINED","CANCELLED","COMPLETED","NO_SHOW","EXPIRED"]) {
  assert.equal(canCallRide({ ...ride, dispatchStatus }), false);
}
console.log("Ride contact checks passed");
