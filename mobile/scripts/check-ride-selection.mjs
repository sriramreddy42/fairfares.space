import assert from "node:assert/strict";
import { createRideSelections } from "../src/utils/rideSelection.ts";

const selections = createRideSelections();
const query = "bustand kamareddy";
const originalNow = Date.now;
try {
  let now = originalNow();
  Date.now = () => now;
  selections.remember("destination", query, "pickup-A", 18.32, 78.34);
  const lookup = () => selections.find("destination", query, "pickup-A");
  assert.deepEqual(selections.find("destination", " Bustand   KAMAREDDY ", "pickup-A"), { lat: 18.32, lng: 78.34 });
  assert.equal(selections.find("origin", query, "pickup-A"), null);
  assert.equal(selections.find("destination", query, "pickup-B"), null);
  assert.equal(selections.find("destination", "bustand", "pickup-A"), null);
  assert.equal(createRideSelections().find("destination", query, "pickup-A"), null);
  selections.remember("origin", "JBS", "city", 17.4, 78.5);
  selections.forget("origin");
  assert.equal(selections.find("origin", "JBS", "city"), null);
  now += 899999;
  assert.ok(lookup());
  now += 1;
  assert.equal(lookup(), null);
} finally {
  Date.now = originalNow;
}
console.log("Ride selection reuse, isolation and expiry passed");
