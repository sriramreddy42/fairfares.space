import { suppressStoreReview } from "../utils/storeReview";
import React, { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { rateCompletedRide } from "../api/client";
import { useLanguage } from "../i18n";
import type { RidePost } from "../types";
import { recentRiderTrip } from "../utils/completedRide";
import { compactRideRoute } from "../utils/rideLabels";

export function RiderFeedback({ rows, userId, onRated }: {
  rows: RidePost[]; userId: number; onRated: (id: string, score: number) => void;
}) {
  const { language } = useLanguage();
  const te = language === "te";
  const ride = recentRiderTrip(rows, userId);
  const key = userId && ride ? `ride-feedback:${userId}:${ride.id}` : "";
  const [visibleKey, show] = useState("");
  const [score, select] = useState(0);
  const [comment, setComment] = useState("");
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    show("");
    select(0);
    setComment("");
    setPublish(false);
    if (key) void AsyncStorage.getItem(key).then(seen => {
      if (active && !seen) { suppressStoreReview(); show(key); }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [key]);
  if (!key || !ride || visibleKey !== key) return null;
  function dismiss() {
    show("");
    void AsyncStorage.setItem(key, "1").catch(() => undefined);
  }
  async function submit() {
    if (!score || busy || !ride) return;
    setBusy(true);
    try {
      await rateCompletedRide(ride.id, score, comment.trim(), [], publish, ride.ownerUserId);
      dismiss();
      onRated(ride.id, score);
    } catch {
      Alert.alert(te ? "రేటింగ్ సేవ్ కాలేదు. మళ్లీ ప్రయత్నించండి." : "Rating couldn’t be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return <Modal visible transparent animationType="fade" onRequestClose={() => !busy && dismiss()}>
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#0009" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20 }}>
      <View style={{ backgroundColor: "#192420", borderRadius: 22, padding: 20, gap: 12, alignItems: "center" }}>
        <Text style={{ color: "#75e0b3", fontWeight: "700" }}>{te ? "ప్రయాణం పూర్తయింది" : "Trip completed"}</Text>
        <Text style={{ color: "white", fontSize: 21, fontWeight: "700", textAlign: "center" }}>{te ? "మీ డ్రైవర్‌కు రేటింగ్ ఇవ్వండి" : "Rate your driver"}</Text>
        <Text style={{ color: "#dae5df", textAlign: "center" }}>{ride.acceptedDriverName}{"\n"}{compactRideRoute(ride.origin, ride.destination)}</Text>
        <View style={{ flexDirection: "row" }}>{[1,2,3,4,5].map(n =>
          <TouchableOpacity key={n} accessibilityRole="button" accessibilityState={{ selected: n === score }} accessibilityLabel={te ? `5లో ${n}` : `${n} out of 5`} disabled={busy} onPress={() => select(n)} style={{ width: 44, minHeight: 44 }}>
            <Text style={{ color: n <= score ? "#ffce60" : "#9eaba6", fontSize: 34, textAlign: "center" }}>{n <= score ? "★" : "☆"}</Text>
          </TouchableOpacity>)}</View>
        <TextInput value={comment} onChangeText={setComment} editable={!busy} multiline maxLength={500}
          accessibilityLabel={te ? "ప్రయాణంపై మీ అభిప్రాయం" : "Ride feedback"}
          placeholder={te ? "మీ అభిప్రాయం రాయండి (ఐచ్ఛికం)" : "Leave a comment (optional)"}
          placeholderTextColor="#a8bbb2" textAlignVertical="top"
          style={{ color: "white", backgroundColor: "#101a16", borderWidth: 1, borderColor: "#465f53", borderRadius: 12, padding: 12, minHeight: 86, maxHeight: 150, alignSelf: "stretch" }} />
        <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: publish }} disabled={busy}
          onPress={() => setPublish(value => !value)} style={{ alignSelf: "stretch", paddingVertical: 6, gap: 6 }}>
          <Text style={{ color: "#edfff5", fontWeight: "600" }}>{publish ? "☑ " : "☐ "}{te ? "నా పేరు చూపకుండా డ్రైవర్ ప్రొఫైల్‌లో వ్యాఖ్యను ప్రచురించండి" : "Publish my comment on the driver’s profile without my name"}</Text>
          <Text style={{ color: "#bfcec7", fontSize: 13 }}>{te ? "స్టార్ రేటింగ్ అందరికీ కనిపిస్తుంది. ఎంచుకోకపోతే వ్యాఖ్య ఫెయిర్‌ఫేర్స్‌కు మాత్రమే కనిపిస్తుంది." : "Stars are public. Unchecked comments go only to FairFares."}</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={!score || busy} onPress={submit} style={{ backgroundColor: "#75e0b3", borderRadius: 24, padding: 14, alignSelf: "stretch", opacity: score && !busy ? 1 : 0.5 }}>
          <Text style={{ color: "#10231a", fontWeight: "700", textAlign: "center" }}>{busy ? "…" : te ? "రేటింగ్ పంపండి" : "Submit rating"}</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={dismiss} style={{ padding: 12 }}><Text style={{ color: "white" }}>{te ? "తర్వాత" : "Not now"}</Text></TouchableOpacity>
      </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal>;
}
