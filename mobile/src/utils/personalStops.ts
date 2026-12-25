import type { RidePlaceSuggestion } from "../api/client";
import type { RidePost } from "../types";

export type PersonalStop = {
  label: string;
  lat?: number;
  lng?: number;
  privatePoint: boolean;
  osm?: boolean;
  favorite?: "home" | "work" | "star";
  used: number;
};
export const recentLimit = 6;
export const favoriteLimit = 6;
const normalize = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
export function stopKey(stop: PersonalStop) {
  return JSON.stringify([normalize(stop.label), stop.lat, stop.lng]);
}

export function privateStop(place: RidePlaceSuggestion) {
  if (place.privatePoint !== undefined) return place.privatePoint;
  return !["public-stop", "geoapify-cache", "static-landmark", "static-popular",
    "country-fallback", "offline-catalogue"].includes(place.source);
}

export function personalStop(place: RidePlaceSuggestion, typed: string): PersonalStop | null {
  // A Google shortcut restarts a user-entered search. Do not persist provider
  // labels, coordinates, or a receipt in the private history.
  const queryOnly = ["popular-google-stop", "google-place-search", "previous-selection", "geocoded", "entered-address"].includes(place.source);
  const label = (queryOnly ? typed : place.label).trim();
  if (!label || label.length > 240 || (!queryOnly && (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)
    || Math.abs(place.lat) > 90 || Math.abs(place.lng) > 180 || (!place.lat && !place.lng)))) return null;
  return { label, privatePoint: privateStop(place), used: Date.now(), osm: place.source === "public-stop",
    ...(queryOnly ? {} : { lat: place.lat, lng: place.lng }) };
}

export function updateStops(rows: PersonalStop[], stop: PersonalStop, action: "use" | "remove" | "unstar" | "home" | "work" | "star") {
  const key = stopKey(stop);
  // Upgrade a legacy text-only shortcut only after a real point is chosen.
  const legacy = action === "use" && stop.lat != null && stop.lng != null
    ? rows.find(row => row.lat == null && row.lng == null && normalize(row.label) === normalize(stop.label))
    : undefined;
  const previous = rows.find(row => stopKey(row) === key) ?? legacy;
  const rest = rows.filter(row => row !== legacy && stopKey(row) !== key).map(row =>
    (action === "home" || action === "work") && row.favorite === action ? { ...row, favorite: undefined } : row);
  const favorite = action === "use" ? previous?.favorite : action === "unstar" || action === "remove" ? undefined : action;
  const all = action === "remove" ? rest : [{ ...stop, favorite, used: Date.now() }, ...rest];
  const favorites = all.filter(row => row.favorite);
  if (favorites.length > favoriteLimit) return rows;
  return [...favorites, ...all.filter(row => !row.favorite).slice(0, recentLimit)];
}

export function rankedStops(rows: PersonalStop[], activity: RidePost[], member: number, text: string) {
  const query = normalize(text);
  return rows.filter(row => normalize(row.label).includes(query)).map(row => {
    const completed = new Set(activity.filter(ride => ride.ownerUserId === member && ride.activityRole === "MINE"
      && (ride.dispatchStatus || ride.status) === "COMPLETED" && row.lat != null && row.lng != null
      && ride.destinationLat != null && ride.destinationLng != null
      && Math.abs(ride.destinationLat - row.lat) < 0.0001 && Math.abs(ride.destinationLng - row.lng) < 0.0001
    ).map(ride => ride.id)).size;
    return { row, completed };
  }).sort((a,b) => Number(Boolean(b.row.favorite)) - Number(Boolean(a.row.favorite))
    || b.completed - a.completed || b.row.used - a.row.used);
}

type Storage = {
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

// Serialize operations across screens, including quick close/reopen and account switches.
let pending = Promise.resolve();
export function createStopShelf(owner: number, storage: Storage) {
  const keys = Array.from({ length: recentLimit + favoriteLimit }, (_, i) => `ff.ride.stops.v1.${owner}.${i}`);
  let rows: PersonalStop[] = [];
  let temporary = false;
  async function access(stop?: PersonalStop, action: Parameters<typeof updateStops>[2] = "use") {
    let originals: (string | null)[] = [];
    if (!temporary) {
      try {
        originals = await Promise.all(keys.map(key => storage.read(key)));
        rows = originals.flatMap(value => {
          if (!value) return [];
          const row = JSON.parse(value);
          if (typeof row?.label !== "string" || !Number.isFinite(row.used)) throw new Error("Invalid saved place");
          return [row as PersonalStop];
        }).sort((a,b) => b.used - a.used);
      } catch {
        temporary = true;
      }
    }
    if (stop) {
      rows = updateStops(rows, stop, action);
      if (!temporary) {
        try {
          // One item per slot keeps long multilingual labels below Keychain size limits.
          const retained = new Map(rows.map(row => [stopKey(row), row]));
          const free: string[] = [];
          for (const [i, original] of originals.entries()) {
            if (!original) { free.push(keys[i]); continue; }
            const id = stopKey(JSON.parse(original));
            const updated = retained.get(id);
            if (!updated) {
              free.push(keys[i]);
            } else {
              retained.delete(id);
              if (JSON.stringify(updated) !== original) await storage.write(keys[i], JSON.stringify(updated));
            }
          }
          for (const row of retained.values()) await storage.write(free.shift()!, JSON.stringify(row));
          for (const key of free) if (originals[keys.indexOf(key)]) await storage.remove(key);
        } catch {
          temporary = true;
        }
      }
    }
    return { owner, rows, temporary };
  }
  return (stop?: PersonalStop, action?: Parameters<typeof updateStops>[2]) => {
    const result = pending.then(() => access(stop, action));
    pending = result.then(() => {}, () => {});
    return result;
  };
}
