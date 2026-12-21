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
