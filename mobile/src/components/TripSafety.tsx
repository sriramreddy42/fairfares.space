import React, { useState } from "react";
import { Alert, Linking, Share, Text, TouchableOpacity, View } from "react-native";
import { API_URL, manageTripShare } from "../api/client";
import { useLanguage } from "../i18n";

export function TripSafety({ rideId }: { rideId: string }) {
  const [busy, setBusy] = useState(false);
  const { language } = useLanguage();
  const tr = (en: string, te: string) => language === "te" ? te : en;
  const cancel = { text: tr("Cancel", "రద్దు"), style: "cancel" as const };
  const manage = async (stop: boolean) => {
    setBusy(true);
    try {
      const result = await manageTripShare(rideId, stop);
      if (stop) {
        Alert.alert(tr("Your link is disabled", "మీ లింక్ నిలిపివేయబడింది"));
        return;
      }
      if (!result.token) throw Error("Could not create link");
      await Share.share({ message: tr("Follow my FairFares trip", "నా FairFares ప్రయాణాన్ని చూడండి") + " " +
        API_URL.replace(/\/$/, "") + "/follow-trip#" + result.token });
    } catch (error) {
      Alert.alert(tr("Trip sharing", "ప్రయాణ వివరాలు"), error instanceof Error ? error.message : tr("Please try again", "మళ్లీ ప్రయత్నించండి"));
    } finally { setBusy(false); }
  };
  const share = () => Alert.alert(tr("Share with someone you trust", "నమ్మకమైన వ్యక్తితో పంచుకోండి"),
    tr("Anyone with the link can see trip status and approximate vehicle location. Rider links show location after boarding. A new link replaces your old one immediately, even if you cancel sending. Access ends with the trip or after 12 hours.",
       "లింక్ ఉన్నవారు ప్రయాణ స్థితి, వాహనం ఉన్న సుమారు ప్రదేశం చూడగలరు. ప్రయాణికులు ఎక్కాక వారి లింక్‌లో ప్రదేశం కనిపిస్తుంది. కొత్త లింక్ సృష్టిస్తే పాతది వెంటనే ఆగుతుంది. ప్రయాణం ముగిసినప్పుడు లేదా 12 గంటల్లో లింక్ ఆగుతుంది."),
    [cancel, { text: tr("Stop sharing", "పంచుకోవడం ఆపు"), style: "destructive", onPress: () => void manage(true) },
      { text: tr("Create link", "లింక్ సృష్టించు"), onPress: () => void manage(false) }]);
  const dial = (number: string) => void Linking.openURL("tel:" + number).catch(() =>
    Alert.alert(tr("Open your phone and dial ", "ఫోన్‌లో డయల్ చేయండి ") + number));
  const emergency = () => Alert.alert(tr("Where are you now?", "మీరు ఇప్పుడు ఎక్కడ ఉన్నారు?"),
    tr("Choose your current country to open the dialer. Elsewhere, dial your local emergency number. FairFares does not dispatch help.",
       "డయలర్ తెరవడానికి మీరు ఉన్న దేశాన్ని ఎంచుకోండి. వేరే దేశంలో స్థానిక అత్యవసర నంబరుకు కాల్ చేయండి. FairFares సహాయాన్ని పంపదు."),
    [cancel, { text: tr("India · 112", "భారతదేశం · 112"), onPress: () => dial("112") },
     { text: tr("United States · 911", "అమెరికా · 911"), onPress: () => dial("911") }]);
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignSelf: "stretch" }}>
    <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={share} style={{ paddingVertical: 13, paddingHorizontal: 6 }}>
      <Text style={{ color: "#159b72", fontWeight: "700" }}>{busy ? "…" : tr("Share trip ↗", "ప్రయాణం పంచుకోండి ↗")}</Text>
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" onPress={emergency} style={{ paddingVertical: 13, paddingHorizontal: 6 }}>
      <Text style={{ color: "#ec5555", fontWeight: "700" }}>{tr("Emergency call", "అత్యవసర కాల్")}</Text>
    </TouchableOpacity>
  </View>;
}
