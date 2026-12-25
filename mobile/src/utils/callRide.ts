import { Alert, Linking } from "react-native";
import { getRidePickupContact } from "../api/client";

export async function callRide(rideId: string, peerId: number | undefined, te: boolean) {
  try {
    if (!peerId) throw new Error("Missing ride contact");
    const { phone } = await getRidePickupContact(rideId, peerId);
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw new Error("Missing phone");
    await Linking.openURL(`tel:${phone}`);
  } catch {
    Alert.alert(te ? "కాల్ చేయలేరు" : "Call unavailable",
      te ? "చిట్టిలో మెసేజ్ పంపండి." : "You can still send a message in Chitthi.");
  }
}
