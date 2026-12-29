import assert from "node:assert/strict";
import test from "node:test";
import { isRideActiveForAsk } from "./rideActivityVisibility";

const now = new Date("2026-12-29T12:00:00-07:00");
test("accepted same-day ride is visible before driver starts", () => assert.equal(isRideActiveForAsk({ dispatchStatus: "ACCEPTED", pickupDate: "2026-12-29" }, now), true));
test("future accepted ride is not active", () => assert.equal(isRideActiveForAsk({ dispatchStatus: "ACCEPTED", pickupDate: "2026-12-30" }, now), false));
test("started ride remains visible", () => assert.equal(isRideActiveForAsk({ dispatchStatus: "EN_ROUTE", pickupDate: "2026-12-30" }, now), true));
test("terminal ride is hidden", () => assert.equal(isRideActiveForAsk({ dispatchStatus: "COMPLETED", pickupDate: "2026-12-29" }, now), false));
