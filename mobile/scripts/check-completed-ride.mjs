import assert from "node:assert/strict";
import { canReviewTrip, recentRiderTrip } from "../src/utils/completedRide.ts";

const now = Date.parse("2026-12-21T01:00:00Z");
const trip = { id: "trip", type: "CARPOOL_REQUEST", activityRole: "MINE",
  dispatchStatus: "COMPLETED", dispatchRespondedAt: "2026-12-21 00:55:00" };
assert.equal(recentRiderTrip([trip], now), trip);
assert.equal(canReviewTrip({...trip, activityRole:"DRIVER_NOTIFICATION"}), true);
for (const change of [
  {dispatchStatus:"ARRIVED"}, {dispatchStatus:"CANCELLED"}, {dispatchStatus:"EXPIRED"},
  {activityRole:"DRIVER_NOTIFICATION"}, {type:"CARPOOL_OFFER"}, {myRating:5},
  {dispatchRespondedAt:"2026-12-19 00:00:00"}, {dispatchRespondedAt:""}
]) {
  assert.equal(recentRiderTrip([{...trip, ...change}], now), undefined);
}
