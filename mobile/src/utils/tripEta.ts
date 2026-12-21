type LocationUpdate = {
  available: boolean;
  stale?: boolean;
  status: string;
  phase?: string;
  location?: { ageSeconds: number };
  trip?: { etaMinutes: number | null; source: string } | null;
};

export function tripEta(status: string | undefined, phase: string | undefined, update: LocationUpdate, now = Date.now()) {
  const age = update.location?.ageSeconds ?? Infinity;
  const minutes = update.trip?.etaMinutes;
  if (!update.available || update.stale || status !== "EN_ROUTE" || update.status !== status ||
      phase !== update.phase || (phase !== "PICKUP" && phase !== "DROPOFF") ||
      !Number.isFinite(age) || age < 0 || age >= 90 || update.trip?.source === "STRAIGHT_LINE" ||
      !minutes || !Number.isFinite(minutes) || minutes < 0) return undefined;
  return { minutes: Math.ceil(minutes), expires: now + Math.min(45, 90 - age) * 1000 };
}

type TripRow = {
  dispatchStatus?: string;
  dispatchPhase?: string;
  tripCompleted?: boolean;
};

export function liveTripStage<T extends TripRow>(rows: T[]) {
  const active = ["ARRIVED", "EN_ROUTE", "IN_PROGRESS"]
    .map(status => rows.find(ride => ride.dispatchStatus === status && !ride.tripCompleted))
    .find(Boolean);
  if (!active) return {};
  const dropoff = active.dispatchPhase === "DROPOFF";
  const stage = active.dispatchStatus === "IN_PROGRESS" ? "Ride in progress"
    : active.dispatchStatus === "ARRIVED" ? (dropoff ? "Arrived at destination" : "Arrived at pickup")
    : dropoff ? "Heading to destination" : "Heading to pickup";
  return { active, stage };
}
