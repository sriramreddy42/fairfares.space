import type { RidePost } from "../types";

export const reviewCooldown = 90 * 86400000;

export function hasLiveTrip(rows: RidePost[]) {
  return rows.some(row => ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(
    (row.dispatchStatus || row.status || "").toUpperCase()));
}

export function completedTripCount(rows: RidePost[], userId: number) {
  const trips = new Set<string>();
  for (const r of rows) {
    if (r.dispatchStatus !== "COMPLETED" || r.type !== "CARPOOL_REQUEST" ||
        (r.reviewViewerId != null && r.reviewViewerId !== userId)) continue;
    if (r.activityRole === "MINE" && r.acceptedDriverRideId) trips.add("r:" + r.id);
    if (r.activityRole === "DRIVER_NOTIFICATION" && r.matchedRideId) trips.add("d:" + r.matchedRideId);
  }
  return trips.size;
}

export function eligibleForReview(trips: number, actions: number, last: number, now: number) {
  return (trips >= 2 || actions >= 2) && (!last || now - last >= reviewCooldown);
}
