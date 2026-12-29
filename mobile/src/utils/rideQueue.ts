export type RideQueueItem = {
  id: string;
  role?: string;
  pickupDate?: string;
  pickupTime?: string;
  isExpired?: boolean;
  bookingClosed?: boolean;
  dispatchStatus?: string;
  status?: string;
};

function queueTimeKey(ride: RideQueueItem): string {
  const match = String(ride.pickupTime || "").trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return `${ride.pickupDate || ""} 99:99`;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  return `${ride.pickupDate || ""} ${String(hour).padStart(2, "0")}:${match[2]}`;
}

export function orderRiderQueue<T extends RideQueueItem>(rows: T[]): T[] {
  const priority: Record<string, number> = { ARRIVED: 0, EN_ROUTE: 1, IN_PROGRESS: 2, ACCEPTED: 3 };
  return rows
    .filter((ride) => !ride.isExpired && !["CANCELLED", "RIDER_CANCELLED", "NO_SHOW", "DELETED", "DECLINED", "COMPLETED", "EXPIRED"].includes(String(ride.dispatchStatus || ride.status || "").toUpperCase()))
    .sort((a, b) => (priority[String(a.dispatchStatus || a.status || "").toUpperCase()] ?? 99)
      - (priority[String(b.dispatchStatus || b.status || "").toUpperCase()] ?? 99)
      || queueTimeKey(a).localeCompare(queueTimeKey(b)));
}

export function nextRideQueueChoice(rows: RideQueueItem[], selectedChoice: string): string {
  const offers = rows
    .filter((ride) => ride.role === "DRIVER" && !ride.isExpired && !ride.bookingClosed)
    .sort((a, b) => queueTimeKey(a).localeCompare(queueTimeKey(b)));
  if (selectedChoice.startsWith("offer:") && offers.some((ride) => `offer:${ride.id}` === selectedChoice)) return selectedChoice;
  return offers[0] ? `offer:${offers[0].id}` : "";
}
