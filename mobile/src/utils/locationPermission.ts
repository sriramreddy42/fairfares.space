import * as Location from "expo-location";
import { Alert, Linking, Platform } from "react-native";

type LocationPermissionCopy = {
  precise?: boolean;
  title?: string;
  requestMessage: string;
  settingsMessage?: string;
};

export async function requestUserLocationPermission(copy: LocationPermissionCopy): Promise<boolean> {
  const title = copy.title || "Location permission needed";
  let permission = await Location.getForegroundPermissionsAsync();
  const approximate = () => copy.precise && Platform.OS === "android" && permission.android?.accuracy === "coarse";
  if (permission.granted && !approximate()) return true;

  const message = () => approximate()
    ? "Turn on Use precise location in FairFares location settings for accurate pickup and trip tracking."
    : copy.settingsMessage || copy.requestMessage;
  if (permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
    if (permission.granted && !approximate()) return true;
  }

  Alert.alert(
    title,
    message(),
    [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings() }
    ]
  );
  return false;
}
