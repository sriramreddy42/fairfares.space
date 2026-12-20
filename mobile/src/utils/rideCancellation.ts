import type { RidePost } from "../types";

export function canCancelPickup(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  return !ride.tripCompleted && (ride.dispatchPhase || "PICKUP").toUpperCase() === "PICKUP"
    && ["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status)
    && !(ride.isExpired && status === "ACCEPTED");
}

export function cancellationWarning(ride: RidePost, now = Date.now()) {
  // Use the pickup city's UTC offset even if the phone is in another zone.
  const pickup = Date.parse(ride.pickupAt || "");
  const remaining = pickup - now;
  const timing = remaining <= 0
    ? "The scheduled pickup time has passed."
    : remaining < 3_600_000
      ? "Pickup is less than an hour away."
      : "Please cancel at least one hour before pickup whenever possible.";
  const person = ride.activityRole === "DRIVER_NOTIFICATION" ? ride.ownerName || "Your rider" : ride.acceptedDriverName || "Your driver";
  return [`${ride.origin} → ${ride.destination}`, timing,
    `${person} will be notified. Repeated cancellations can add a “Frequently cancels” label to your profile.`].join("\n\n");
}
