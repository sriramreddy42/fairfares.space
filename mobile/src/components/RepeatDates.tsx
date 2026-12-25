import React, {useState} from "react";
import {Pressable, StyleSheet, Text, View, useColorScheme} from "react-native";
import {useLanguage} from "../i18n";

export type Day = {id: string; date: string; unavailable?: boolean};

export function RepeatDates({days, initial, busy, total, confirm, submit, close, decline}: {
  days: Day[]; initial: string[]; busy: boolean; total?: (count: number) => string;
  confirm: string; submit: (ids: string[]) => void; close?: () => void;
  decline?: (ids: string[]) => void;
}) {
  const te = useLanguage().language === "te";
  const dark = useColorScheme() === "dark";
  const [chosen, setChosen] = useState(initial);
  const available = days.filter(day => !day.unavailable).map(day => day.id);
  const ids = available.filter(id => chosen.includes(id));
  const blocked = busy || !ids.length;
  const ink = {color: dark ? "#f4faf8" : "#142b25"};
  return <View style={[styles.panel, {backgroundColor: dark ? "#18241f" : "#edf6f3"}]}>
    <View style={styles.row}>
      <Text style={[styles.title, ink]}>{te ? "తేదీలు ఎంచుకోండి" : "Select dates"}</Text>
      {close && <Pressable disabled={busy} onPress={close} hitSlop={8}><Text style={ink}>{te ? "మూసివేయి" : "Close"}</Text></Pressable>}
    </View>
    <View style={styles.row}>
      {!decline && initial.length === 1 && available.includes(initial[0]) &&
        <Pressable disabled={busy} onPress={() => setChosen(initial)}><Text style={ink}>{te ? "ఈ రైడ్ మాత్రమే" : "Just this ride"}</Text></Pressable>}
      <Pressable disabled={busy} onPress={() => setChosen(ids.length === available.length ? [] : available)}>
        <Text style={ink}>{ids.length === available.length ? (te ? "ఎంపిక తీసేయండి" : "Clear selection") : (te ? "అందుబాటులో ఉన్నవన్నీ" : "All available dates")}</Text>
      </Pressable>
    </View>
    <View style={styles.row}>{days.map(day => {
      const checked = ids.includes(day.id);
      const date = new Date(day.date + "T00:00:00").toLocaleDateString(te ? "te-IN" : "en-IN", {weekday:"short",month:"short",day:"numeric"});
      return <Pressable key={day.id} accessibilityRole="checkbox" accessibilityState={{checked, disabled: !!day.unavailable || busy}}
        disabled={busy || day.unavailable} style={[styles.chip, checked && styles.active, day.unavailable && {opacity:0.55}]}
        onPress={() => setChosen(checked ? ids.filter(id => id !== day.id) : [...ids,day.id])}>
        <Text style={checked ? styles.selected : ink}>{checked ? "✓ " : ""}{date}{day.unavailable ? (te ? " · అందుబాటులో లేదు" : " · Unavailable") : ""}</Text>
      </Pressable>;
    })}</View>
    {total && <Text style={ink}>{total(ids.length)}</Text>}
    <Pressable disabled={blocked} style={[styles.button, blocked && {opacity:0.5}]} onPress={() => submit(ids)}>
      <Text style={styles.selected}>{busy ? "…" : confirm} · {ids.length}</Text>
    </Pressable>
    {decline && <Pressable disabled={blocked} onPress={() => decline(ids)} style={styles.secondary}>
      <Text style={{color:dark ? "#ff9797" : "#a52121"}}>{te ? "ఎంచుకున్నవి తిరస్కరించండి" : "Decline selected"} · {ids.length}</Text>
    </Pressable>}
  </View>;
}
const styles = StyleSheet.create({
  panel:{padding:14,gap:14,borderRadius:16,marginVertical:8,width:"100%"},
  row:{flexDirection:"row",flexWrap:"wrap",gap:9,justifyContent:"space-between",alignItems:"center"},
  title:{fontSize:17,fontWeight:"700"}, chip:{padding:10,borderRadius:12,borderWidth:1,borderColor:"#699b89"},
  active:{backgroundColor:"#61e0b4"},selected:{color:"#07241c",fontWeight:"700"},
  button:{backgroundColor:"#61e0b4",padding:13,borderRadius:18,alignItems:"center"},
  secondary:{alignItems:"center",padding:8}
});
