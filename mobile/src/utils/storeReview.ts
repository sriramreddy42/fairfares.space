import { useEffect } from "react";
import { Alert, AppState, Keyboard, Linking, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getRideActivitySummary } from "../api/client";
import type { RidePost } from "../types";
import { recentRiderTrip } from "./completedRide";
import { completedTripCount, eligibleForReview, hasLiveTrip } from "./storeReviewPolicy";

const lastKey = "store-review:last-attempt:v1";
const actionsKey = (id: number) => "store-review:actions:v1:" + id;
let suppressed = false;
let checking = false;
let writes = Promise.resolve();

export function suppressStoreReview() { suppressed = true; }

// Count distinct successful interactions, never message content or rating scores.
export function recordStoreActivity(id: number, action: string) {
  if (!id || Platform.OS === "web") return;
  writes = writes.then(async () => {
    const key = actionsKey(id);
    const previous: string[] = JSON.parse(await AsyncStorage.getItem(key) || "[]");
    if (!previous.includes(action)) await AsyncStorage.setItem(key, JSON.stringify([...previous, action].slice(-2)));
  }).catch(() => undefined);
}

export async function openStoreReview(te: boolean) {
  suppressStoreReview();
  const url = Platform.OS === "ios"
    ? "https://apps.apple.com/app/id6797162820?action=write-review"
    : "https://play.google.com/store/apps/details?id=com.fairfares.mobile";
  try {
    await Linking.openURL(url);
    await AsyncStorage.setItem(lastKey, String(Date.now())).catch(() => undefined);
  } catch {
    Alert.alert(te ? "స్టోర్ తెరవలేకపోయాము" : "Could not open the store",
      te ? "స్టోర్‌లో FairFares కోసం వెతకండి." : "Search for FairFares in your app store.");
  }
}

export function useStoreReview(id: number, rows: RidePost[], blocked: boolean) {
  const trips = completedTripCount(rows, id);
  const unsafe = blocked || hasLiveTrip(rows);
  useEffect(() => {
    if (!id || unsafe || suppressed || Platform.OS === "web") return;
    let disposed = false;
    const safe = () => !disposed && !suppressed && AppState.currentState === "active" && !Keyboard.isVisible();
    async function attempt() {
      if (checking || !safe()) return;
      checking = true;
      try {
        await writes;
        const last = Number(await AsyncStorage.getItem(lastKey));
        const actions = JSON.parse(await AsyncStorage.getItem(actionsKey(id)) || "[]").length;
        if (!safe() || !eligibleForReview(trips, actions, last, Date.now())) return;
        // Resolve lazily so older installations without this native module can still start.
        const store = require("expo-store-review") as typeof import("expo-store-review");
        if (!await store.isAvailableAsync() || !safe()) return;
        const current = (await getRideActivitySummary(50, 0)).rides;
        if (!safe() || hasLiveTrip(current) || recentRiderTrip(current, id) ||
            !eligibleForReview(completedTripCount(current, id), actions, last, Date.now())) return;
        // The OS does not report whether a dialog appeared or a rating was submitted.
        await AsyncStorage.setItem(lastKey, String(Date.now()));
        if (!safe()) return;
        suppressStoreReview();
        await store.requestReview();
      } catch {
        // Store availability, connectivity or storage failures must not interrupt a trip.
      } finally {
        checking = false;
      }
    }
    const timer = setTimeout(() => void attempt(), 12000);
    return () => { disposed = true; clearTimeout(timer); };
  }, [id, trips, unsafe]);
}
