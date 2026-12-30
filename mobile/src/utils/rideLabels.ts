export function compactRideLocation(value?: string, fallback = "") {
  const raw = String(value || "").replace(/\s+/g, " ").trim();
  if (!raw || /^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(raw)) return fallback;
  if (/^current location$/i.test(raw)) return "Current location";
  const cityState = raw.match(/^(.+?,\s*[A-Z]{2})(?:,\s*[^,]+ County)?(?:,\s*United States(?: of America)?)?$/i);
  return cityState ? cityState[1].trim() : raw;
}

export function compactRideRoute(origin?: string, destination?: string) {
  return `${compactRideLocation(origin, "Pickup")} → ${compactRideLocation(destination, "Destination")}`;
}
