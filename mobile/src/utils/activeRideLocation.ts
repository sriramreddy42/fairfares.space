import { requestUserLocationPermission } from "./locationPermission";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import type * as ExpoTaskManager from "expo-task-manager";
import { Alert, Linking, Platform, AppState } from "react-native";
import { hydrateAuthToken, updateRideDriverLocation } from "../api/client";

import { createDriverPublisher, driverLocationOptions } from "./driverFix";

export async function explainBackgroundLocationSetup(rideId: string): Promise<void> {
  const key = `fairfares.background-location-setup-prompt.v2.${rideId}`;
  if (await AsyncStorage.getItem(key).catch(() => null)) return;
  await AsyncStorage.setItem(key, String(Date.now())).catch(() => undefined);
  Alert.alert(
    "Allow Always Location",
    "For reliable live trip sharing when your phone is locked or you switch apps, set FairFares location to Always in Settings. Foreground sharing will continue for this ride.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
    ],
  );
}

export async function explainAndroidNotificationSetup(rideId: string): Promise<void> {
  const key = `fairfares.android-notification-setup.v1.${rideId}`;
  if (await AsyncStorage.getItem(key).catch(() => null)) return;
  await AsyncStorage.setItem(key, String(Date.now())).catch(() => undefined);
  Alert.alert(
    "Allow ride notifications",
    "Android notifications keep the live-location service visible while FairFares is in the background. Enable FairFares notifications in Settings for reliable trip sharing.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
    ],
  );
}

// Task Manager is a native dependency. A production build includes it, but an
// already-installed development build may predate this addition. Loading it
// defensively keeps foreground ride sharing and the rest of the app usable in
// that older client instead of failing during JavaScript startup.
let TaskManager: typeof ExpoTaskManager | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  TaskManager = require("expo-task-manager") as typeof ExpoTaskManager;
} catch {
  TaskManager = null;
}

export const publishDriverPosition = createDriverPublisher(updateRideDriverLocation);
export const driverWatchOptions = { ...driverLocationOptions, accuracy: Location.Accuracy.High };

const ACTIVE_RIDE_LOCATION_TASK = "fairfares-active-carpool-location-v1";
const ACTIVE_RIDE_LOCATION_KEY = "fairfares.active-carpool-location.v1";

type ActiveRideLocationState = { rideId: string; expiresAt: number };

async function readActiveRideLocation(): Promise<ActiveRideLocationState | null> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_RIDE_LOCATION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed?.rideId || !Number.isFinite(Number(parsed.expiresAt)) || Number(parsed.expiresAt) <= Date.now()) return null;
    return { rideId: String(parsed.rideId), expiresAt: Number(parsed.expiresAt) };
  } catch {
    return null;
  }
}

async function clearActiveRideLocation(rideId?: string) {
  if (rideId && (await readActiveRideLocation())?.rideId !== rideId) return;
  await AsyncStorage.removeItem(ACTIVE_RIDE_LOCATION_KEY).catch(() => undefined);
  if (!TaskManager) return;
  const registered = await TaskManager.isTaskRegisteredAsync(ACTIVE_RIDE_LOCATION_TASK).catch(() => false);
  if (registered) await Location.stopLocationUpdatesAsync(ACTIVE_RIDE_LOCATION_TASK).catch(() => undefined);
}

let lastBackgroundStatus = 0;

// This must be declared at module load time. Expo can launch this handler
// without mounting React when the driver has explicitly allowed active-trip
// background sharing.
if (TaskManager && !TaskManager.isTaskDefined(ACTIVE_RIDE_LOCATION_TASK)) {
  TaskManager.defineTask(ACTIVE_RIDE_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const active = await readActiveRideLocation();
    if (!active) {
      await clearActiveRideLocation();
      return;
    }
    const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations || [];
    const latest = locations[locations.length - 1];
    if (!latest || Date.now() - latest.timestamp > 60_000) return;
    try {
      await hydrateAuthToken();
      await publishDriverPosition(active.rideId, latest);
      if (Platform.OS === "ios" && AppState.currentState !== "active" && Date.now() - lastBackgroundStatus >= 45000) {
        lastBackgroundStatus = Date.now();
        // Driver location is already persisted through the targeted location
        // endpoint above. Do not reload the complete Activity feed from the
        // background worker merely to refresh an unused cache entry.
      }
    } catch (caught) {
      const status = Number((caught as Error & { fairFaresHttpStatus?: number }).fairFaresHttpStatus || 0);
      // The server no longer recognizes this driver/ride relationship. Do not
      // keep collecting location after a ride was cancelled or completed on
      // another device.
      if ([401, 403, 404, 409].includes(status)) await clearActiveRideLocation(active.rideId);
      // A transient network failure must not stop the OS location task. The
      // next significant movement or timed update will retry safely.
    }
  });
}

export async function requestActiveTripLocationPermission(): Promise<{ foreground: boolean; background: boolean; notifications: boolean }> {
  const foreground = await requestUserLocationPermission({
    precise: true,
    requestMessage: "Allow location access to share your live trip position with your matched rider."
  });
  if (!foreground) return { foreground: false, background: false, notifications: false };

  // Android starts a visible location foreground service while the driver is
  // in the app. Only iOS needs a separate background permission request.
  if (Platform.OS === "android") {
    // Android 13+ requires runtime notification permission. The foreground
    // location service can otherwise run without a visible status notification
    // or clear user-facing indication that live sharing is active.
    const notificationPermission = await Notifications.getPermissionsAsync();
    const requested = !notificationPermission.granted && notificationPermission.canAskAgain
      ? await Notifications.requestPermissionsAsync()
      : notificationPermission;
    return { foreground: true, background: true, notifications: Boolean(requested.granted) };
  }
  let background = await Location.getBackgroundPermissionsAsync();
  if (!background.granted && background.canAskAgain) background = await Location.requestBackgroundPermissionsAsync();
  return { foreground: true, background: Boolean(background.granted), notifications: true };
}

export async function ensureActiveTripLocationReady(): Promise<boolean> {
  const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => false);
  if (!servicesEnabled) {
    Alert.alert("Turn on Location Services", "FairFares needs device location services enabled to share your live position with the rider.", [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
    ]);
    return false;
  }
  const permission = await requestActiveTripLocationPermission();
  if (!permission.foreground) return false;
  if (Platform.OS === "ios" && !permission.background) {
    Alert.alert("Background tracking is off", "Select Always and turn on Precise Location in iPhone Settings so your rider can continue seeing your precise live location when FairFares is in the background.", [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
    ]);
  }
  return true;
}

export async function startActiveRideLocationSharing(rideId: string): Promise<{ backgroundAvailable: boolean }> {
  // Foreground watchPositionAsync remains active in the calling screen. This
  // branch is only for legacy dev clients that have not been rebuilt yet.
  if (!TaskManager) return { backgroundAvailable: false };
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  await AsyncStorage.setItem(ACTIVE_RIDE_LOCATION_KEY, JSON.stringify({ rideId, expiresAt }));
  const te = await AsyncStorage.getItem("fairfares.mobile.language.v1").catch(() => null) === "te";
  // Re-register to replace old options, including on a multi-stop handoff.
  try {
    await Location.startLocationUpdatesAsync(ACTIVE_RIDE_LOCATION_TASK, {
      ...driverWatchOptions,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: te ? "FairFares లైవ్ లొకేషన్" : "FairFares ride location",
        notificationBody: te ? "రైడ్ ముగిసే వరకు మీ లొకేషన్ రైడర్‌కి కనిపిస్తుంది." : "Sharing your location with your matched rider until this ride ends."
      }
    });
  } catch (error) {
    await clearActiveRideLocation(rideId);
    throw error;
  }
  return { backgroundAvailable: true };
}

export { clearActiveRideLocation as stopActiveRideLocationSharing };
