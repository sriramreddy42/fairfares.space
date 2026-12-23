type Point = { latitude: number; longitude: number };

// Use the agreed stop even before GPS arrives. Never substitute a route
// endpoint for the driver's position.
export function riderMapRoute(
  liveTrip: boolean, dropoff: boolean, stop: Point | null, pickup: Point | null,
  driverStart: Point | null, driver: Point | null
) {
  if (!liveTrip || !stop) return null;
  if (driver) return { origin: driver, kind: "driver" as const };
  if (dropoff && pickup) return { origin: pickup, kind: "pickup" as const };
  if (!dropoff && driverStart) return { origin: driverStart, kind: "start" as const };
  return { origin: stop, kind: "stop" as const };
}

// Before pickup starts, frame the agreed trip without implying a GPS fix.
// A partial booking can still show its one known stop.
export function plannedTripMap(pickup: Point | null, destination: Point | null) {
  const origin = pickup ?? destination;
  const end = destination ?? pickup;
  return origin && end ? { origin, destination: end } : null;
}

// A later rider can remain ACCEPTED while the driver is visiting other stops.
// The server supplies stopsBefore once a shared route is underway.
export function riderStartNotice(status: string, driver: boolean, phase: string, stopsBefore?: number | null) {
  return !driver && status === "ACCEPTED" && phase === "PICKUP" && stopsBefore == null;
}
