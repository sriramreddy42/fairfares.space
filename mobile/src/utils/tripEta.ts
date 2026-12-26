type LocationUpdate = {
  available: boolean;
  stopsBefore?: number | null;
  ageSeconds?: number;
  stale?: boolean;
  status: string;
  phase?: string;
  location?: { ageSeconds: number };
  trip?: { etaMinutes: number | null; source: string } | null;
};

export function tripEta(status: string | undefined, phase: string | undefined, update: LocationUpdate, now = Date.now()) {
  const waiting = status === "ACCEPTED" && phase === "PICKUP" && (update.stopsBefore ?? 0) > 0;
  const onboard = status === "IN_PROGRESS" && phase === "ONBOARD" && (update.stopsBefore ?? 0) > 0;
  const age = (waiting ? update.ageSeconds : update.location?.ageSeconds) ?? Infinity;
  const minutes = update.trip?.etaMinutes;
  if ((!update.available && !waiting) || update.stale || update.status !== status ||
      phase !== update.phase || !(waiting || onboard || (status === "EN_ROUTE" && (phase === "PICKUP" || phase === "DROPOFF"))) ||
      !Number.isFinite(age) || age < 0 || age >= 90 || update.trip?.source === "STRAIGHT_LINE" ||
      !minutes || !Number.isFinite(minutes) || minutes < 0) return undefined;
  return { minutes: Math.ceil(minutes), expires: now + Math.min(45, 90 - age) * 1000 };
}

export function tripHeading(driver: boolean, dropoff: boolean, place = "", telugu = false) {
  if (!driver && !dropoff) return telugu ? "డ్రైవర్ వస్తున్నారు" : "Driver is on the way";
  const stop = place.split(",")[0].trim();
  if (telugu) return stop ? `${stop} వైపు వెళ్తున్నారు` : dropoff ? "గమ్యానికి వెళ్తున్నారు" : "పికప్‌కు వెళ్తున్నారు";
  return `Heading to ${stop || (dropoff ? "destination" : "pickup")}`;
}

export function progressLabel(count: number, waiting: boolean, te = false) {
  if (count === 0) return te ? "తర్వాతి స్టాప్ మీదే" : "Your stop is next";
  if (te) return `మీ వంతుకు ముందు ఇంకా ${count} ${waiting ? "పికప్" : "స్టాప్"}${count === 1 ? "" : "‌లు"}`;
  if (waiting) return `${count} pickup${count === 1 ? "" : "s"} before you`;
  return `${count} stop${count === 1 ? "" : "s"} before yours`;
}

type TripRow = {
  stopsBefore?: number;
  mixedStops?: boolean;
  activityRole?: string;
  dispatchStatus?: string;
  dispatchPhase?: string;
  tripCompleted?: boolean;
  origin?: string;
  destination?: string;
};

export function liveTripStage<T extends TripRow>(rows: T[], te = false) {
  const active = ["ARRIVED", "EN_ROUTE", "IN_PROGRESS"]
    .map(status => rows.find(ride => ride.dispatchStatus === status && !ride.tripCompleted))
    .find(Boolean) ?? rows.find(r => r.activityRole === "MINE" && r.dispatchStatus === "ACCEPTED"
      && !r.tripCompleted && (r.stopsBefore ?? 0) > 0);
  if (!active) return {};
  const dropoff = active.dispatchPhase === "DROPOFF";
  if (active.activityRole === "MINE" && active.stopsBefore != null && active.dispatchStatus !== "ARRIVED"
      && (active.stopsBefore > 0 || dropoff)) {
    return {active, stage: progressLabel(active.stopsBefore, active.dispatchStatus === "ACCEPTED" && !active.mixedStops, te)};
  }
  if (te) {
    const stage = active.dispatchStatus === "IN_PROGRESS" ? "రైడ్ నడుస్తోంది"
      : active.dispatchStatus === "ARRIVED" ? (dropoff ? "గమ్యానికి చేరుకున్నారు" : "పికప్ దగ్గరికి వచ్చేశారు")
      : tripHeading(active.activityRole !== "MINE", dropoff, dropoff ? active.destination : active.origin, true);
    return { active, stage };
  }
  const stage = active.dispatchStatus === "IN_PROGRESS" ? "Ride in progress"
    : active.dispatchStatus === "ARRIVED" ? (dropoff ? "Arrived at destination" : "Arrived at pickup")
    : tripHeading(active.activityRole !== "MINE", dropoff, dropoff ? active.destination : active.origin, te);
  return { active, stage };
}
