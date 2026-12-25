import { Appearance, NativeModules, Platform, StyleSheet } from "react-native";

// The system font's full Bold/Heavy faces made our UI feel denser than the
// native products we are taking cues from. Keep a clear hierarchy, but step
// every legacy weight down one level: section headings become bold, and card
// titles become semibold. This applies consistently to feeds, rides, housing,
// and account screens instead of leaving every screen to drift on its own.
StyleSheet.setStyleAttributePreprocessor("fontWeight", (value) => {
  const weight = String(value);
  if (weight === "900" || weight === "800") return "700";
  if (weight === "700") return "600";
  return weight;
});

export type AppAppearancePreference = "system" | "light" | "dark";

let appAppearancePreference: AppAppearancePreference = "dark";

export function isLightAppearance(systemColorScheme: "light" | "dark" | null | undefined) {
  return appAppearancePreference === "system" ? systemColorScheme === "light" : appAppearancePreference === "light";
}

export function setPlatformAppearance(preference: AppAppearancePreference) {
  appAppearancePreference = preference;
  if (Platform.OS === "android") {
    NativeModules.FairFaresTheme?.setMode(preference);
    return;
  }
  Appearance.setColorScheme(preference === "system" ? null : preference);
}

// Shared surfaces use fixed colors so Android cannot resolve them against
// a light system context when the application is dark.
export const theme = {
  colors: {
    // Neutral charcoal surfaces: reserve FairFares green for actions and status,
    // rather than tinting the entire interface green.
    // A near-black foundation feels more intentional than charcoal, while
    // still leaving enough tonal separation for cards outside the Ask feed.
    bg: "#101010",
    panel: "#181818",
    panel2: "#242424",
    // Dark surfaces are separated by tone, not bright outlines. This keeps
    // cards quiet and lets the green actions carry the visual hierarchy.
    line: "rgba(255,255,255,0.08)",
    text: "#f4f4f5",
    muted: "#a7a9ae",
    soft: "#e4e5e7",
    brand: "#18b884",
    accent: "#ff3b30",
    blue: "#1877f2",
    green: "#5ec47a",
    warning: "#ff9f0a"
  },
  radius: {
    sm: 12,
    md: 18,
    lg: 26,
    pill: 999
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 24
  },
  typography: {
    screenTitle: { fontSize: 24, lineHeight: 29, fontWeight: "700" as const },
    sectionTitle: { fontSize: 19, lineHeight: 24, fontWeight: "700" as const },
    cardTitle: { fontSize: 15, lineHeight: 20, fontWeight: "700" as const },
    body: { fontSize: 14, lineHeight: 19, fontWeight: "400" as const },
    bodyStrong: { fontSize: 14, lineHeight: 19, fontWeight: "600" as const },
    caption: { fontSize: 12, lineHeight: 16, fontWeight: "500" as const },
    button: { fontSize: 14, lineHeight: 18, fontWeight: "600" as const },
    eyebrow: { fontSize: 11, lineHeight: 15, fontWeight: "700" as const, letterSpacing: 0.7, textTransform: "uppercase" as const }
  },
  depth: {
    card: { backgroundColor: "#181818", borderColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderRadius: 18, shadowColor: "#000", shadowOpacity: Platform.OS === "android" ? 0 : 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: Platform.OS === "android" ? 0 : 4 },
    raised: { backgroundColor: "#242424", borderColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderRadius: 18, shadowColor: "#000", shadowOpacity: Platform.OS === "android" ? 0 : 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: Platform.OS === "android" ? 0 : 4 },
    input: { backgroundColor: "#242424", borderColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderRadius: 18 }
  }
};
