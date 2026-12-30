import type { RidePost } from "../types";
import { compactRideRoute } from "./rideLabels";

export function ridePickupTimestamp(ride: RidePost) {
  const explicit = Date.parse(ride.pickupAt || "");
  if (Number.isFinite(explicit)) return explicit;
  if (!ride.pickupDate) return NaN;
  const time = (ride.pickupTime || "00:00").trim();
  const iso = Date.parse(`${ride.pickupDate}T${time}`);
  if (Number.isFinite(iso)) return iso;
  const readable = Date.parse(`${ride.pickupDate} ${time}`);
  return Number.isFinite(readable) ? readable : NaN;
}

export function rideHasPassedPickup(ride: RidePost, now = Date.now()) {
  const pickup = ridePickupTimestamp(ride);
  return Number.isFinite(pickup) && pickup <= now;
}

export function rideNoShowEligible(ride: RidePost, now = Date.now()) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  // Activity summary/detail responses from older records may omit `role`.
  // The activity role already identifies the rider-owned dispatch; reject an
  // explicit driver row but do not hide the rider's no-show action merely
  // because the optional role field was absent.
  if (ride.activityRole !== "MINE" || ride.role === "DRIVER" || (ride.dispatchPhase || "PICKUP").toUpperCase() !== "PICKUP") return false;
  // A later rider must wait for the earlier pickup to resolve. This client
  // guard mirrors the server stop-order check and prevents an old scheduled
  // pickup clock from surfacing the same no-show action during rider 1's leg.
  if (Number(ride.stopsBefore || 0) > 0) return false;
  if (!(status === "ACCEPTED" || status === "EN_ROUTE" || status === "ARRIVED" || status === "EXPIRED")) return false;
  const serverDeadline = Date.parse(ride.driverNoShowAt || "");
  if (ride.canReportDriverNoShow === true) return true;
  if (Number.isFinite(serverDeadline)) return serverDeadline <= now;
  const pickup = ridePickupTimestamp(ride);
  return Number.isFinite(pickup) && pickup + 10 * 60 * 1000 <= now;
}

export function riderNoShowEligible(ride: RidePost, now = Date.now()) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  if (ride.activityRole !== "DRIVER_NOTIFICATION" || (ride.dispatchPhase || "PICKUP").toUpperCase() !== "PICKUP" || status !== "ARRIVED") return false;
  if (ride.canReportRiderNoShow === true) return true;
  const deadline = Date.parse(ride.riderNoShowAt || "");
  if (Number.isFinite(deadline)) return deadline <= now;
  // Older/API action responses may omit riderNoShowAt, but still include the
  // authoritative timestamp recorded when the driver tapped “I've arrived”.
  const arrivedAt = Date.parse(ride.dispatchRespondedAt || "");
  return Number.isFinite(arrivedAt) && arrivedAt + 10 * 60 * 1000 <= now;
}

export function canCancelPickup(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  // A late cancellation is still allowed before the rider boards. The
  // confirmation copy records the late timing and its profile impact; the
  // server remains the final authority and blocks cancellation once onboard.
  return !ride.tripCompleted
    && (ride.dispatchPhase || "PICKUP").toUpperCase() === "PICKUP"
    && ["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status);
}

export function cancellationWarning(ride: RidePost, now = Date.now()) {
  // Use the pickup city's UTC offset even if the phone is in another zone.
  const pickup = ridePickupTimestamp(ride);
  const remaining = pickup - now;
  const timing = remaining <= 0
    ? "The scheduled pickup time has passed."
    : remaining < 3_600_000
      ? "Pickup is less than an hour away."
      : "Please cancel at least one hour before pickup whenever possible.";
  const person = ride.activityRole === "DRIVER_NOTIFICATION" ? ride.ownerName || "Your rider" : ride.acceptedDriverName || "Your driver";
  const impact = remaining <= 0
    ? "Late cancellation may count against your account. Repeated cancellations can add a “Frequently cancels” label or lead to account restrictions."
    : "Repeated cancellations can add a “Frequently cancels” label to your profile.";
  return [compactRideRoute(ride.origin, ride.destination), timing,
    impact,
    `${person} will be notified.`].join("\n\n");
}
