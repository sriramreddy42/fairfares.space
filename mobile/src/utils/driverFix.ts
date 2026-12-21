export const driverLocationOptions = {
  timeInterval: 15_000,
  distanceInterval: 0,
};

type Fix = { timestamp: number; coords: { latitude: number; longitude: number } };

// The foreground watcher and the native location task can both receive the
// same fix. Limit sends, not GPS delivery, so a stoplight doesn't stop sharing.
export function createDriverPublisher(send: (id: string, lat: number, lng: number, timestamp: number) => Promise<unknown>) {
  let last: { id: string; time: number } | undefined;
  return async (id: string, fix: Fix) => {
    const now = Date.now();
    if (!Number.isFinite(fix.timestamp) || now - fix.timestamp > 30_000 || fix.timestamp > now + 5000) return;
    if (last?.id === id && now >= last.time && now - last.time < driverLocationOptions.timeInterval) return;
    const attempt = { id, time: now };
    last = attempt;
    try {
      await send(id, fix.coords.latitude, fix.coords.longitude, fix.timestamp);
    } catch (error) {
      if (last === attempt) last = undefined;
      throw error;
    }
  };
}
