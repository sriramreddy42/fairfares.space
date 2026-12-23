// Owned by one open planner. Never retain Google's formatted address or a result
// that the user merely viewed. Keep one explicitly chosen point per field.
type Field = "origin" | "destination";
type Choice = { query: string; context: string; lat: number; lng: number; expires: number };
const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export function createRideSelections() {
  const points = new Map<Field, Choice>();
  return {
    remember(field: Field, query: string, context: string, lat: number, lng: number) {
      points.set(field, { query: normalize(query), context, lat, lng, expires: Date.now() + 15 * 60_000 });
    },
    find(field: Field, query: string, context: string) {
      const point = points.get(field);
      if (!point) return null;
      if (point.expires <= Date.now()) {
        points.delete(field);
        return null;
      }
      if (point.context !== context || point.query !== normalize(query)) return null;
      return { lat: point.lat, lng: point.lng };
    },
    forget(field: Field) {
      points.delete(field);
    }
  };
}
