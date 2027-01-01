export const driverLocationOptions = {
  timeInterval: 15_000,
  distanceInterval: 0,
};

function locationDiagnostic(event: string, details: Record<string, unknown> = {}) {
  if (__DEV__) console.info(`[FairFares location] ${event}`, details);
}

type Fix = { timestamp: number; coords: { latitude: number; longitude: number } };

// Keep native readings enabled at stops. Apply the 25 m threshold to uploads
// so a fresh stationary fix can still reach viewers once a minute.
function moved(a: Fix["coords"], b: Fix["coords"]) {
  const radians = Math.PI / 180;
  const halfLat = (a.latitude - b.latitude) * radians / 2;
  const halfLon = (a.longitude - b.longitude) * radians / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(a.latitude * radians) *
    Math.cos(b.latitude * radians) * Math.sin(halfLon) ** 2;
  return h >= Math.sin(25 / (2 * 6371000)) ** 2;
}

function distanceMeters(a: Fix["coords"], b: Fix["coords"]) {
  const radians = Math.PI / 180;
  const halfLat = (a.latitude - b.latitude) * radians / 2;
  const halfLon = (a.longitude - b.longitude) * radians / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(a.latitude * radians) *
    Math.cos(b.latitude * radians) * Math.sin(halfLon) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The foreground watcher and the native location task can both receive the
// same fix. Limit sends, not GPS delivery, so a stoplight doesn't stop sharing.
export function createDriverPublisher(send: (id: string, lat: number, lng: number, timestamp: number) => Promise<unknown>) {
  let last: { id: string; time: number; coords: Fix["coords"] } | undefined;
  return async (id: string, fix: Fix) => {
    const now = Date.now();
    if (!Number.isFinite(fix.timestamp) || now - fix.timestamp > 30_000 || fix.timestamp > now + 5000) {
      locationDiagnostic("fix_ignored_timestamp", { rideId: id, ageMs: now - fix.timestamp });
      return;
    }
    if (last?.id === id && now >= last.time) {
      const elapsed = now - last.time;
      const distance = distanceMeters(last.coords, fix.coords);
      if (elapsed < driverLocationOptions.timeInterval) {
        locationDiagnostic("upload_suppressed", { rideId: id, reason: "too_soon", elapsedMs: elapsed, distanceMeters: Math.round(distance) });
        return;
      }
      if (elapsed < 60_000 && !moved(last.coords, fix.coords)) {
        locationDiagnostic("upload_suppressed", { rideId: id, reason: "stationary", elapsedMs: elapsed, distanceMeters: Math.round(distance) });
        return;
      }
    }
    const attempt = { id, time: now, coords: fix.coords };
    last = attempt;
    try {
      const result = await send(id, fix.coords.latitude, fix.coords.longitude, fix.timestamp);
      locationDiagnostic("upload_result", { rideId: id, result });
    } catch (error) {
      if (last === attempt) last = undefined;
      locationDiagnostic("upload_failed", { rideId: id, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  };
}
