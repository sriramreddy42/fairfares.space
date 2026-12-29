import assert from "node:assert/strict";
import test from "node:test";
import { nextRideQueueChoice, orderRiderQueue } from "./rideQueue";

const rides = [
  { id: "return", role: "DRIVER", pickupDate: "2026-12-29", pickupTime: "6:00 PM" },
  { id: "outbound", role: "DRIVER", pickupDate: "2026-12-29", pickupTime: "8:00 AM" },
];

test("keeps the current available ride selected", () => {
  assert.equal(nextRideQueueChoice(rides, "offer:return"), "offer:return");
});

test("selects the earliest ride when there is no selection", () => {
  assert.equal(nextRideQueueChoice(rides, ""), "offer:outbound");
});

test("promotes the next ride when the current ride disappears", () => {
  assert.equal(nextRideQueueChoice([{ ...rides[0], isExpired: true }, rides[1]], "offer:return"), "offer:outbound");
});

test("skips closed and expired rides", () => {
  assert.equal(nextRideQueueChoice([
    { ...rides[1], bookingClosed: true },
    { ...rides[0], isExpired: true },
  ], ""), "");
});

test("does not mix rider requests into the driver queue", () => {
  assert.equal(nextRideQueueChoice([{ ...rides[1], role: "RIDER" }], ""), "");
});

test("rider queue promotes the next same-day ride by pickup time", () => {
  const queue = orderRiderQueue([
    { id: "evening", role: "RIDER", dispatchStatus: "ACCEPTED", pickupDate: "2026-12-29", pickupTime: "6:00 PM" },
    { id: "morning", role: "RIDER", dispatchStatus: "ACCEPTED", pickupDate: "2026-12-29", pickupTime: "8:00 AM" },
  ]);
  assert.deepEqual(queue.map((ride) => ride.id), ["morning", "evening"]);
});

test("rider queue keeps an active ride ahead of a later accepted ride", () => {
  const queue = orderRiderQueue([
    { id: "evening", role: "RIDER", dispatchStatus: "ACCEPTED", pickupDate: "2026-12-29", pickupTime: "6:00 PM" },
    { id: "morning", role: "RIDER", dispatchStatus: "EN_ROUTE", pickupDate: "2026-12-29", pickupTime: "8:00 AM" },
  ]);
  assert.equal(queue[0].id, "morning");
});
