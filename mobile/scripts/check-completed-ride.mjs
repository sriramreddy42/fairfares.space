import assert from "node:assert/strict";
import { canReviewTrip, recentRiderTrip } from "../src/utils/completedRide.ts";

const now = Date.parse("2026-12-21T01:00:00Z");
const trip = { role: "RIDER", ownerUserId: 2, reviewViewerId: 1, acceptedDriverRideId: "offer", id: "trip", type: "CARPOOL_REQUEST", activityRole: "MINE",
  dispatchStatus: "COMPLETED", dispatchRespondedAt: "2026-12-21 00:55:00" };
assert.equal(recentRiderTrip([trip], 1, now), trip);
const driverCopy = {...trip, activityRole: "DRIVER_NOTIFICATION", reviewViewerId: 2, ownerUserId: 1, acceptedDriverRideId: undefined};
assert.equal(canReviewTrip(driverCopy, 2), true);
assert.equal(recentRiderTrip([driverCopy], 2, now), undefined);
assert.equal(recentRiderTrip([trip], 2, now), undefined);
assert.equal(canReviewTrip(driverCopy, 1), false);
assert.equal(canReviewTrip(trip, 3), false);
assert.equal(canReviewTrip(trip, 0), false);
for (const change of [
  {role:"DRIVER"}, {ownerUserId:1}, {acceptedDriverRideId:undefined}, {ownerUserId:undefined},
  {dispatchStatus:"ARRIVED"}, {dispatchStatus:"CANCELLED"}, {dispatchStatus:"EXPIRED"},
  {activityRole:"DRIVER_NOTIFICATION"}, {type:"CARPOOL_OFFER"}, {myRating:5},
  {dispatchRespondedAt:"2026-12-19 00:00:00"}, {dispatchRespondedAt:""}
]) {
  assert.equal(recentRiderTrip([{...trip, ...change}], 1, now), undefined);
}
