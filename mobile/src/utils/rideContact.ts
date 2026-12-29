import type { RidePost } from "../types";

export function canCallRide(ride: RidePost) {
  const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
  return (ride.activityRole === "DRIVER_NOTIFICATION" ||
    (ride.activityRole === "MINE" && ride.role === "RIDER")) &&
    !ride.isExpired && !ride.tripCompleted &&
    ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(status);
}

export function chatRideContact(rows: RidePost[], partnerId: number, rideId?: string) {
  if (!partnerId) return undefined;
  return rows.find(row => canCallRide(row) && Number(row.ownerUserId) === partnerId &&
    (!rideId || row.id === rideId || row.acceptedDriverRideId === rideId || row.matchedRideId === rideId));
}
