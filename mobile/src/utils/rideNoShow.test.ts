import assert from "node:assert/strict";
import test from "node:test";
import { rideNoShowEligible, riderNoShowEligible } from "./rideCancellation";

const now = Date.parse("2026-12-29T18:00:00Z");

test("rider can report a driver after the server deadline", () => {
  assert.equal(rideNoShowEligible({
    activityRole: "MINE", role: "RIDER", dispatchStatus: "EN_ROUTE", dispatchPhase: "PICKUP",
    driverNoShowAt: "2026-12-29T17:59:00Z", stopsBefore: 0,
  } as any, now), true);
});

test("rider cannot report a driver before the server deadline", () => {
  assert.equal(rideNoShowEligible({
    activityRole: "MINE", role: "RIDER", dispatchStatus: "EN_ROUTE", dispatchPhase: "PICKUP",
    driverNoShowAt: "2026-12-29T18:01:00Z", stopsBefore: 0,
  } as any, now), false);
});

test("a later queued rider cannot report the driver during an earlier stop", () => {
  assert.equal(rideNoShowEligible({
    activityRole: "MINE", role: "RIDER", dispatchStatus: "EN_ROUTE", dispatchPhase: "PICKUP",
    driverNoShowAt: "2026-12-29T17:00:00Z", stopsBefore: 1,
  } as any, now), false);
});

test("driver can report a rider ten minutes after marking arrived", () => {
  assert.equal(riderNoShowEligible({
    activityRole: "DRIVER_NOTIFICATION", dispatchStatus: "ARRIVED", dispatchPhase: "PICKUP",
    riderNoShowAt: "2026-12-29T17:59:00Z",
  } as any, now), true);
});

test("driver cannot report a rider before arrival or during drop-off", () => {
  assert.equal(riderNoShowEligible({
    activityRole: "DRIVER_NOTIFICATION", dispatchStatus: "EN_ROUTE", dispatchPhase: "PICKUP",
    riderNoShowAt: "2026-12-29T17:00:00Z",
  } as any, now), false);
  assert.equal(riderNoShowEligible({
    activityRole: "DRIVER_NOTIFICATION", dispatchStatus: "ARRIVED", dispatchPhase: "DROPOFF",
    riderNoShowAt: "2026-12-29T17:00:00Z",
  } as any, now), false);
});
