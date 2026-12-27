export type RideRoutePoint = { latitude: number; longitude: number };

export type RideRouteStop = RideRoutePoint & { rideId: string; phase?: string };

export function selectActiveRideRoute(input: {
  driver: boolean;
  rideId: string;
  phase?: string;
  pickup: RideRoutePoint | null;
  destination: RideRoutePoint | null;
  nextStop?: RideRouteStop | null;
}) {
  const phase = String(input.nextStop?.phase || input.phase || "PICKUP").toUpperCase();
  const target = input.driver
    ? (input.nextStop || input.pickup)
    : (phase === "ONBOARD" || phase === "DROPOFF" ? input.destination : input.pickup);
  return {
    rideId: input.driver ? (input.nextStop?.rideId || input.rideId) : input.rideId,
    phase,
    target,
  };
}
