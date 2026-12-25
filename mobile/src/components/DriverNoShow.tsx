import React, { useEffect, useState } from "react";
import { Alert, AppState, Text, TouchableOpacity } from "react-native";
import { useLanguage } from "../i18n";
import type { RidePost } from "../types";
import { rideNoShowEligible, ridePickupTimestamp } from "../utils/rideCancellation";

export function DriverNoShow({ ride, busy, report }: {
  ride: RidePost; busy: boolean; report: () => void;
}) {
  const { language } = useLanguage();
  const te = language === "te";
  const serverDeadline = Date.parse(ride.driverNoShowAt || "");
  const pickup = ridePickupTimestamp(ride);
  const deadline = Number.isFinite(serverDeadline) ? serverDeadline : Number.isFinite(pickup) ? pickup + 10 * 60 * 1000 : NaN;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(deadline) || Date.now() >= deadline) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) refresh(n => n + 1);
      else timer = setTimeout(schedule, Math.min(remaining, 86400000));
    }
    schedule();
    const listener = AppState.addEventListener("change", state => { if (state === "active") schedule(); });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [deadline]);

  if (ride.activityRole !== "MINE" || ride.role !== "RIDER" || ride.dispatchPhase !== "PICKUP"
      || !["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(ride.dispatchStatus || "")
      || !rideNoShowEligible(ride)) return null;

  return (
    <TouchableOpacity accessibilityRole="button" disabled={busy}
      style={{ minHeight: 44, justifyContent: "center", alignItems: "center" }}
      onPress={() => Alert.alert(
        te ? "డ్రైవర్ రాలేదా?" : "Driver didn’t arrive?",
        te ? "పికప్ దగ్గర మీరు వేచి ఉన్నా డ్రైవర్ రాకపోతేనే రిపోర్ట్ చేయండి. ఈ రైడ్ ముగుస్తుంది. ఇది డ్రైవర్ రికార్డులో నమోదవుతుంది."
          : "Only report if you waited at the pickup point and the driver didn’t arrive. This ends your ride and records a missed pickup against the driver.",
        [
          { text: te ? "ఇంకాస్త వేచి చూస్తాను" : "Keep waiting", style: "cancel" },
          { text: te ? "రిపోర్ట్ చేయండి" : "Report no-show", style: "destructive", onPress: report }
        ]
      )}>
      <Text style={{ color: "#e65d50", fontSize: 14, fontWeight: "700" }}>{te ? "డ్రైవర్ రాలేదు" : "Driver didn’t arrive"}</Text>
    </TouchableOpacity>
  );
}
