type RideDistanceContext = {
  currencyCode?: string;
  currencySymbol?: string;
  city?: string;
  origin?: string;
  destination?: string;
};

const MILES_TO_KILOMETERS = 1.609344;

export function usesMetricRideDistance(context?: RideDistanceContext | null) {
  if (!context) return false;
  if (String(context.currencyCode || "").toUpperCase() === "INR" || context.currencySymbol === "₹") return true;
  return /\bindia\b/i.test(`${context.city || ""} ${context.origin || ""} ${context.destination || ""}`);
}

export function formatRideDistance(value: number | string | null | undefined, context?: RideDistanceContext | null) {
  if (value === null || value === undefined) return "";
  const miles = Number(value);
  if (!Number.isFinite(miles)) return "";
  if (usesMetricRideDistance(context)) {
    const kilometers = miles * MILES_TO_KILOMETERS;
    return `${kilometers.toFixed(kilometers % 1 ? 1 : 0)} km`;
  }
  return `${miles.toFixed(miles % 1 ? 1 : 0)} mi`;
}

export function formatRideRadius(miles: number | string | null | undefined, context?: RideDistanceContext | null) {
  return formatRideDistance(miles, context);
}
