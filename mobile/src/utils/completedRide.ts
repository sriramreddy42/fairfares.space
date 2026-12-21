import type { RidePost } from "../types";

export function completedAt(ride: RidePost) {
  const raw = ride.dispatchRespondedAt || "";
  // SQLite CURRENT_TIMESTAMP is UTC without a zone suffix.
  const iso = raw.replace(" ", "T");
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : iso + "Z") || 0;
}

export function canReviewTrip(ride: RidePost) {
  return ride.dispatchStatus === "COMPLETED" &&
    (ride.activityRole === "DRIVER_NOTIFICATION" || (ride.activityRole === "MINE" && ride.type === "CARPOOL_REQUEST"));
}

export function recentRiderTrip(rows: RidePost[], now = Date.now()) {
  return rows.filter(ride => {
    const age = now - completedAt(ride);
    return canReviewTrip(ride) && ride.activityRole === "MINE" && !ride.myRating &&
      age >= -60000 && age <= 24 * 3600000;
  }).sort((a, b) => completedAt(b) - completedAt(a))[0];
}
