export type ActivityVisibilityRide = { dispatchStatus?: string; status?: string; pickupDate?: string; isExpired?: boolean };

const terminalStatuses = new Set(["CANCELLED", "RIDER_CANCELLED", "NO_SHOW", "DELETED", "DECLINED", "COMPLETED"]);

/** An accepted ride is visible on its pickup day, before the driver starts. */
export function isRideActiveForAsk(ride: ActivityVisibilityRide, now = new Date(), noShowEligible = false): boolean {
  const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
  if ((ride.isExpired && !noShowEligible) || terminalStatuses.has(status)) return false;
  if (status === "EXPIRED" && !noShowEligible) return false;
  if (["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(status) || noShowEligible) return true;
  if (status !== "ACCEPTED") return false;
  const departure = new Date(`${ride.pickupDate || ""}T00:00:00`);
  if (!Number.isFinite(departure.getTime())) return true;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return departure.getTime() <= today.getTime();
}
