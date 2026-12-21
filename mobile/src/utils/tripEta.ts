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
