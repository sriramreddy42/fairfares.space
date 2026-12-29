import assert from "node:assert/strict";
import { completedTripCount, eligibleForReview, reviewCooldown, hasLiveTrip } from "../src/utils/storeReviewPolicy.ts";
const ride = {type:"CARPOOL_REQUEST", dispatchStatus:"COMPLETED", activityRole:"MINE", acceptedDriverRideId:"a", reviewViewerId:7, id:"1"};
const driver = {...ride, activityRole:"DRIVER_NOTIFICATION", matchedRideId:"b"};
assert.equal(completedTripCount([ride, ride, driver, {...driver,id:"2"}],7),2);
assert.equal(completedTripCount([ride,{...ride,dispatchStatus:"CANCELLED",id:"2"}],7),1);
assert.equal(completedTripCount([ride,driver],8),0);
for (const dispatchStatus of ["EN_ROUTE","ARRIVED","IN_PROGRESS"]) {
  assert.ok(hasLiveTrip([ride,{dispatchStatus}]));
}
assert.ok(!hasLiveTrip([ride]));
assert.ok(!eligibleForReview(1,1,0,100));
assert.ok(eligibleForReview(0,2,0,100));
assert.ok(eligibleForReview(2,0,0,100));
assert.ok(!eligibleForReview(2,2,100,99+reviewCooldown));
assert.ok(eligibleForReview(2,2,100,100+reviewCooldown));
console.log("Review policy checks passed");
