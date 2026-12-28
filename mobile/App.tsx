import * as DeviceLocation from "expo-location";
import { locationCountryCodeFromLabel } from "./src/utils/locationRegion";
import { recordStoreActivity } from "./src/utils/storeReview";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Google from "expo-auth-session/providers/google";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { GoogleSignin, isSuccessResponse } from "@react-native-google-signin/google-signin";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Animated, AppState, BackHandler, Easing, Image, InteractionManager, Keyboard, KeyboardAvoidingView, Linking, Modal, PanResponder, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useColorScheme, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { BottomTabs, TabKey } from "./src/components/BottomTabs";
import { DateTimeField, todayLocalIso } from "./src/components/DateTimeField";
import { setNotificationLanguage, absoluteAssetUrl, acceptCurrentPolicies, AppVersionPolicy, bookRentalCar, completeSocialPhone, createMobileHousingPost, getAccommodationLocationOptions, getAppVersionPolicy, getBootstrap, getCars, getChatConversations, getChatDeviceKeys, getHousing, getHousingAreaStats, getHousingListing, getRideListing, getRidePlaceSuggestions, getSiteServices, hydrateAuthToken, isAuthenticationRejection, mobileLogin, mobileLogout, mobileSignup, mobileSocialLogin, MobileHousingPostInput, MobileSocialAuthPayload, openChatForPost, openChatWithPerson, registerChatDeviceKey, registerCommunityGuestPushToken, registerMobilePushToken, RidePlaceSuggestion, sendEncryptedChatMessage, setAuthToken, startRentalCheckout, trackAppLaunch, trackProductEvent, updateDiceBearAvatar, updateMobileProfile } from "./src/api/client";
import { appAssets } from "./src/assets";
import { awaitChatIdentityRecovery, beginChatIdentityRecovery, invalidateChatIdentityRecovery } from "./src/utils/chatRecovery";
import type { ServiceKey } from "./src/screens/ServicesScreen";
import { setPlatformAppearance, theme } from "./src/theme";
import { BootstrapPayload, Car, HousingPost, RentalSearchInput, RidePost, ServiceItem } from "./src/types";
import { pickCompressedImages } from "./src/utils/imageUpload";
import { NearbyRelayProvider } from "./src/providers/NearbyRelayProvider";
import { encryptForDevices, getOrCreateDeviceIdentity } from "./src/utils/chatCrypto";
import { AppErrorBoundary } from "./src/components/AppErrorBoundary";
import { UserAvatar } from "./src/components/UserAvatar";
import { AvatarMotion } from "./src/components/AvatarMotion";
import { logDevelopmentPerformance, setPerformanceContext, startJavaScriptResponsivenessMonitor } from "./src/utils/performanceDiagnostics";
import { avatarInitials } from "./src/utils/text";
import { shareHousingListing } from "./src/utils/listingShare";
import { readCachedDeviceCity, resolveCurrentDeviceCity } from "./src/utils/deviceCity";
import { DashboardScreen } from "./src/screens/DashboardScreen";
import { HousingScreen } from "./src/screens/HousingScreen";
import type { RideSearchTarget } from "./src/screens/HousingScreen";
import { MessengerScreen } from "./src/screens/MessengerScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { ServicesScreen } from "./src/screens/ServicesScreen";
import { StaffPickupScreen } from "./src/screens/StaffPickupScreen";
import { CommunityScreen } from "./src/screens/CommunityScreen";
import { GasStationsScreen } from "./src/screens/GasStationsScreen";
import { LanguageProvider, useLanguage } from "./src/i18n";
import "./src/utils/activeRideLocation";

declare const process: {
  env: {
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?: string;
    EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?: string;
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?: string;
  };
};

WebBrowser.maybeCompleteAuthSession();

const DICEBEAR_AVATAR_BACKGROUNDS = ["b6ead8", "c9e4ff", "fde1d7", "f7e6ba", "ddd6fe", "d1fae5"];

const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || "google-ios-client-not-configured";
const GOOGLE_ANDROID_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || "google-android-client-not-configured";
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || "google-web-client-not-configured";
const IS_EXPO_GO = Constants.appOwnership === "expo";
const NOTIFICATION_CHANNELS = {
  chitthi: "chitthi-messages-v2",
  carpool: "carpool-v2",
  housing: "housing-v2",
  rentals: "rentals-v2",
  support: "support-v2",
  updates: "fairfares-updates-v2",
  marketing: "marketing-v2"
} as const;
const GOOGLE_AUTH_CONFIGURED = Platform.select({
  ios: !GOOGLE_IOS_CLIENT_ID.includes("not-configured"),
  android: !GOOGLE_ANDROID_CLIENT_ID.includes("not-configured") && !GOOGLE_WEB_CLIENT_ID.includes("not-configured"),
  default: !GOOGLE_WEB_CLIENT_ID.includes("not-configured"),
}) ?? false;

const CRITICAL_BRAND_IMAGE_SOURCES = [
  appAssets.logo,
  appAssets.chittiMascot,
  appAssets.chittiLettersGold,
  appAssets.navHome,
  appAssets.navServices,
  appAssets.navActivity,
  appAssets.profile,
  require("./assets/launch-cityscape-v2.jpg"),
  require("./assets/launch-car-mobile.png")
];
const UPDATE_DISMISS_STORAGE_KEY = "fairfares.mobile.update-dismissed.v1";
const UPDATE_RECHECK_MS = 15 * 60_000;

function appDefaultAppearance(): "dark" | "light" {
  // Keep the return type broad so existing screen props retain their stable
  // light/dark contract, while the product policy remains dark-only.
  return "dark";
}

const US_STATE_OPTIONS = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"]
] as const;
const US_STATE_CODES: Set<string> = new Set(US_STATE_OPTIONS.map(([code]) => code));
const INDIA_STATE_OPTIONS = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry"
] as const;
const INDIA_STATE_CODES: Record<string, typeof INDIA_STATE_OPTIONS[number]> = {
  AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BR: "Bihar", CT: "Chhattisgarh", GA: "Goa", GJ: "Gujarat", HR: "Haryana", HP: "Himachal Pradesh", JH: "Jharkhand", KA: "Karnataka", KL: "Kerala", MP: "Madhya Pradesh", MH: "Maharashtra", MN: "Manipur", ML: "Meghalaya", MZ: "Mizoram", NL: "Nagaland", OD: "Odisha", OR: "Odisha", PB: "Punjab", RJ: "Rajasthan", SK: "Sikkim", TN: "Tamil Nadu", TS: "Telangana", TG: "Telangana", TR: "Tripura", UP: "Uttar Pradesh", UK: "Uttarakhand", UT: "Uttarakhand", WB: "West Bengal", AN: "Andaman and Nicobar Islands", CH: "Chandigarh", DH: "Dadra and Nagar Haveli and Daman and Diu", DL: "Delhi", JK: "Jammu and Kashmir", LA: "Ladakh", LD: "Lakshadweep", PY: "Puducherry"
};
const INDIA_STATE_NAMES = new Map([
  ...INDIA_STATE_OPTIONS.map((name) => [name.toLocaleLowerCase(), name] as const),
  ...Object.entries(INDIA_STATE_CODES).map(([code, name]) => [code.toLocaleLowerCase(), name] as const),
]);
type ListingRegionOption = { name: string; code: string; country: "US" | "IN" };
const LISTING_REGION_GROUPS: { label: string; country: "US" | "IN"; regions: ListingRegionOption[] }[] = [
  { label: "United States", country: "US", regions: US_STATE_OPTIONS.map(([code, name]) => ({ name, code, country: "US" })) },
  { label: "India", country: "IN", regions: INDIA_STATE_OPTIONS.map((name) => ({ name, code: name, country: "IN" })) },
];

function splitListingCityAndState(value: string) {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 2) {
    const state = parts[1]?.toUpperCase();
    return state && US_STATE_CODES.has(state) ? { city: parts[0], state, country: "US" as const } : null;
  }
  if (parts.length === 3 && /^(IN|India)$/i.test(parts[2] || "")) {
    const state = INDIA_STATE_NAMES.get(parts[1]?.toLocaleLowerCase() || "");
    return state ? { city: parts[0], state, country: "IN" as const } : null;
  }
  return null;
}

function listingCityName(value: string) {
  return splitListingCityAndState(value)?.city || value.trim();
}

function listingStateCode(value: string) {
  return splitListingCityAndState(value)?.state || "";
}

function listingCountryCode(value: string) {
  return splitListingCityAndState(value)?.country || "";
}

function compareVersions(left: string, right: string) {
  const leftParts = String(left || "0").split(".").map((value) => Number.parseInt(value, 10) || 0);
  const rightParts = String(right || "0").split(".").map((value) => Number.parseInt(value, 10) || 0);
  const count = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < count; index += 1) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference) return difference < 0 ? -1 : 1;
  }
  return 0;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true
  })
});

function CriticalBrandAssetPreloader() {
  return (
    <View pointerEvents="none" style={styles.criticalAssetPreloader} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {CRITICAL_BRAND_IMAGE_SOURCES.map((source, index) => (
        <Image key={index} source={source} style={styles.criticalAssetImage} resizeMode="contain" />
      ))}
    </View>
  );
}

const emptyListingForm: MobileHousingPostInput = {
  postMode: "HAVE_PLACE",
  category: "single_room",
  title: "",
  description: "",
  city: "",
  streetAddress: "",
  zipCode: "",
  area: "",
  primaryNeighborhood: "",
  apartmentName: "",
  workSchoolLocation: "",
  radiusMiles: "10",
  moveInDate: "",
  rentMin: "",
  rentMax: "",
  rentPeriod: "MONTH",
  accommodates: "",
  roommateCount: "",
  aboutYou: "",
  bathroomType: "shared",
  genderPreference: "open",
  commutePreference: "",
  leaseTerm: "flexible",
  deposit: "",
  daysAvailable: "",
  vegetarianPreference: "",
  smokingPolicy: "",
  petFriendly: "",
  amenities: "",
  furnished: false,
  privateBath: false,
  parking: false,
  utilitiesIncluded: false,
  socialFacebook: "",
  socialX: "",
  socialInstagram: "",
  socialYoutube: "",
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  roommateIntent: false,
  images: []
};

type ListingIntent = "have_place" | "need_place" | "need_roommates";

const listingIntentChoices: Array<{ value: ListingIntent; title: string; description: string }> = [
  { value: "need_place", title: "I need a place", description: "I am searching for a room or property." },
  { value: "have_place", title: "I have a place", description: "I am offering a room or property." },
  { value: "need_roommates", title: "I need roommates", description: "I want to form or fill a roommate group." }
];

const signupCallingCodes = [
  { label: "India", flag: "🇮🇳", code: "+91" },
  { label: "United States / Canada", flag: "🇺🇸", code: "+1" },
  { label: "United Kingdom", flag: "🇬🇧", code: "+44" },
  { label: "Australia", flag: "🇦🇺", code: "+61" },
  { label: "United Arab Emirates", flag: "🇦🇪", code: "+971" },
  { label: "Singapore", flag: "🇸🇬", code: "+65" }
] as const;

const PENDING_RENTAL_CHECKOUT_KEY = "fairfares.mobile.pendingRentalCheckout";
const RENTAL_CHECKOUT_WINDOW_MS = 10 * 60 * 1000;

type PendingRentalCheckout = {
  url: string;
  bookingId: string;
  paymentOption: "hold" | "full";
  expiresAt: number;
};

const listingCategories: Array<[string, string]> = [
  ["single_room", "Single"],
  ["shared_room", "Shared"],
  ["paying_guest", "PG"],
  ["apartment", "Apartment"],
  ["single_family_home", "Home"],
  ["condo", "Condo"],
  ["town_house", "Townhouse"],
  ["basement_apartment", "Basement"]
];

const rentPeriods: Array<[string, string]> = [
  ["MONTH", "Monthly"],
  ["WEEK", "Weekly"],
  ["NIGHT", "Nightly"],
  ["FLEXIBLE", "Flexible"]
];

const bathroomOptions: Array<[string, string]> = [
  ["shared", "Shared bath"],
  ["private", "Private bath"],
  ["private_shared", "Private/shared"]
];

const genderOptions: Array<[string, string]> = [
  ["open", "Open"],
  ["female", "Female"],
  ["male", "Male"],
  ["couple", "Couple"],
  ["family", "Family"]
];

const leaseOptions: Array<[string, string]> = [
  ["short_stay", "Short stay"],
  ["one_month", "One month"],
  ["flexible", "Flexible"],
  ["three_to_six", "3-6 months"],
  ["six_to_twelve", "6-12 months"],
  ["year_plus", "12+ months"]
];

const lifestyleOptions: Array<[keyof MobileHousingPostInput, string, string[]]> = [
  ["vegetarianPreference", "Vegetarian", ["Mandatory veg", "Non-veg ok", "Both"]],
  ["smokingPolicy", "Smoking", ["No smoking", "Smoking ok", "Outside only"]],
  ["petFriendly", "Pets", ["No pets", "Only dogs", "Only cats", "Any pet ok"]]
];

const amenityToggles: Array<[keyof MobileHousingPostInput, string]> = [
  ["furnished", "Furnished"],
  ["privateBath", "Private bath"],
  ["parking", "Parking"],
  ["utilitiesIncluded", "Utilities included"]
];

export default function App() {
  const content = (
    <SafeAreaProvider>
      <LanguageProvider>
        <FairFaresApp />
      </LanguageProvider>
    </SafeAreaProvider>
  );
  return (
    <AppErrorBoundary>
      {IS_EXPO_GO || Platform.OS === "web" ? content : <KeyboardProvider preload>{content}</KeyboardProvider>}
    </AppErrorBoundary>
  );
}

function FairFaresApp() {
  const { t, language, ready: languageReady } = useLanguage();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const safeAreaInsets = useSafeAreaInsets();
  const systemColorScheme = useColorScheme();
  // FairFares uses the calmer charcoal palette by default. A user can still
  // explicitly choose light or follow the system from Account.
  // FairFares uses one deliberate visual system. Keeping the appearance
  // fixed avoids a half-light / half-dark experience across native surfaces.
  const effectiveColorScheme = appDefaultAppearance();
  const wideLaunchLayout = viewportWidth / Math.max(viewportHeight, 1) > 1.05;
  const [activeTab, setActiveTab] = useState<TabKey>("community");
  const [gasPriceRefreshKey, setGasPriceRefreshKey] = useState(0);
  const [messengerBackRequestToken, setMessengerBackRequestToken] = useState(0);
  // BackHandler callbacks can run between React renders. Keep the thread
  // state synchronously available so Android Back never pops tab history
  // while Chitthi is visibly open.
  const messengerThreadActiveRef = useRef(false);
  const androidTabHistoryRef = useRef<TabKey[]>(["community"]);
  const androidBackTargetRef = useRef<TabKey | null>(null);
  const [updatePolicy, setUpdatePolicy] = useState<(AppVersionPolicy & { required: boolean }) | null>(null);
  const updateCheckRunningRef = useRef(false);
  const lastUpdateCheckRef = useRef(0);
  const lastAnalyticsOpenRef = useRef(Date.now());

  useEffect(() => {
    void trackAppLaunch();
    const subscription = AppState.addEventListener("change", (state) => {
      const now = Date.now();
      if (state !== "active" || now - lastAnalyticsOpenRef.current < 30_000) return;
      lastAnalyticsOpenRef.current = now;
      void trackProductEvent("app_open", { source: "native_foreground" });
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "ios" && Platform.OS !== "android") return;
    let active = true;

    async function checkForUpdate(force = false) {
      const now = Date.now();
      if (updateCheckRunningRef.current || (!force && now - lastUpdateCheckRef.current < UPDATE_RECHECK_MS)) return;
      updateCheckRunningRef.current = true;
      lastUpdateCheckRef.current = now;
      try {
        const platform = Platform.OS as "ios" | "android";
        const policy = await getAppVersionPolicy(platform);
        if (!active) return;
        const currentVersion = String(Constants.nativeAppVersion || Constants.expoConfig?.version || "0.0.0");
        const currentBuild = Number(Constants.nativeBuildVersion || (platform === "ios" ? Constants.expoConfig?.ios?.buildNumber : Constants.expoConfig?.android?.versionCode) || 0);
        const belowMinimum = compareVersions(currentVersion, policy.minimumVersion) < 0
          || (compareVersions(currentVersion, policy.minimumVersion) === 0 && currentBuild < Number(policy.minimumBuild || 0));
        const updateAvailable = compareVersions(currentVersion, policy.latestVersion) < 0
          || (compareVersions(currentVersion, policy.latestVersion) === 0 && currentBuild < Number(policy.latestBuild || 0));
        if (!updateAvailable) {
          setUpdatePolicy(null);
          return;
        }
        const dismissalKey = `${platform}:${policy.latestVersion}:${policy.latestBuild}`;
        const dismissed = await AsyncStorage.getItem(UPDATE_DISMISS_STORAGE_KEY).catch(() => null);
        if (!active || (!belowMinimum && dismissed === dismissalKey)) return;
        setUpdatePolicy({ ...policy, required: belowMinimum });
      } catch {
        // An update check must never prevent an otherwise healthy app launch.
      } finally {
        updateCheckRunningRef.current = false;
      }
    }

    void checkForUpdate(true);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkForUpdate();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  async function openStoreUpdate() {
    if (!updatePolicy?.storeUrl) return;
    await Linking.openURL(updatePolicy.storeUrl).catch(() => {
      Alert.alert("Unable to open the store", "Open the App Store or Google Play and search for FairFares.");
    });
  }

  async function dismissRecommendedUpdate() {
    if (!updatePolicy || updatePolicy.required) return;
    const dismissalKey = `${updatePolicy.platform}:${updatePolicy.latestVersion}:${updatePolicy.latestBuild}`;
    await AsyncStorage.setItem(UPDATE_DISMISS_STORAGE_KEY, dismissalKey).catch(() => undefined);
    setUpdatePolicy(null);
  }

  useEffect(() => { setPlatformAppearance("dark"); }, []);
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const authenticatedUserIdRef = useRef(0);
  authenticatedUserIdRef.current = Number(data?.user?.id || 0);
  const [loading, setLoading] = useState(true);
  const [housingSearchLoading, setHousingSearchLoading] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [identifier, setIdentifier] = useState("");
  const [signupCompany, setSignupCompany] = useState("");
  const [signupName, setSignupName] = useState("");
  const [signupPhone, setSignupPhone] = useState("");
  // FairFares is currently India-first. Keep the picker available for users
  // elsewhere, but make new signup/social-phone forms start with +91.
  const [signupCallingCode, setSignupCallingCode] = useState("+91");
  const [signupCountryOpen, setSignupCountryOpen] = useState(false);
  const [signupConsentAccepted, setSignupConsentAccepted] = useState(false);
  const [socialConsentOnly, setSocialConsentOnly] = useState(false);
  const [socialConsentAccepted, setSocialConsentAccepted] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [signupRetryAfterSeconds, setSignupRetryAfterSeconds] = useState<number | null>(null);
  const [signupPendingMessage, setSignupPendingMessage] = useState("");
  const [socialContinuation, setSocialContinuation] = useState("");
  const pendingSocialContinuationRef = useRef("");
  const socialModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledGoogleResponseRef = useRef("");
  const [socialRecoveryEmailHint, setSocialRecoveryEmailHint] = useState("");
  const [showSocialRecoveryEmail, setShowSocialRecoveryEmail] = useState(false);

  useEffect(() => {
    if (signupRetryAfterSeconds === null) return undefined;
    if (signupRetryAfterSeconds <= 0) {
      setSignupRetryAfterSeconds(null);
      setAuthMessage("You can try again now.");
      return undefined;
    }
    const timer = setTimeout(() => setSignupRetryAfterSeconds((seconds) => seconds === null ? null : Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [signupRetryAfterSeconds]);
  const [, googleResponse, promptGoogleSignIn] = Google.useIdTokenAuthRequest({
    iosClientId: GOOGLE_IOS_CLIENT_ID,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID,
    webClientId: GOOGLE_WEB_CLIENT_ID,
    scopes: ["openid", "profile", "email"],
    selectAccount: true
  });
  const [pendingPost, setPendingPost] = useState<HousingPost | null>(null);
  const [pendingRide, setPendingRide] = useState<RidePost | null>(null);
  const [sentCardPostIds, setSentCardPostIds] = useState<string[]>([]);
  const [sentCardRideIds, setSentCardRideIds] = useState<string[]>([]);
  const [sentCardOwnerUserId, setSentCardOwnerUserId] = useState(0);
  const [pendingGroupInvite, setPendingGroupInvite] = useState("");
  const [linkedHousingPost, setLinkedHousingPost] = useState<HousingPost | null>(null);
  const [housingDetailReturnTab, setHousingDetailReturnTab] = useState<TabKey | null>(null);
  const [linkedCommunityPostId, setLinkedCommunityPostId] = useState("");
  const [linkedCarpoolRide, setLinkedCarpoolRide] = useState<RidePost | null>(null);
  const [rideSearchTarget, setRideSearchTarget] = useState<RideSearchTarget | null>(null);
  const appReadyForContentLinksRef = useRef(false);
  const pendingContentLinkRef = useRef<string | null>(null);
  const pendingNotificationResponseRef = useRef<Notifications.NotificationResponse | null>(null);
  const [contentLinkOpening, setContentLinkOpening] = useState(false);
  const [notificationConversationId, setNotificationConversationId] = useState("");
  const [notificationMessageId, setNotificationMessageId] = useState(0);
  const handledNotificationResponseRef = useRef("");
  const [pendingListingAfterLogin, setPendingListingAfterLogin] = useState(false);
  const [rideOwnerOpenToken, setRideOwnerOpenToken] = useState(0);
  const [rideOwnerEditId, setRideOwnerEditId] = useState("");
  const [rideOwnerFocusId, setRideOwnerFocusId] = useState("");
  const [rentalEditBookingId, setRentalEditBookingId] = useState("");
  const [rentalEditBookingAction, setRentalEditBookingAction] = useState<"balance" | "deposit" | "extension" | "extendRequest" | "pickup" | "returnReview" | "manage">("manage");
  const [rideOwnerOpenTarget, setRideOwnerOpenTarget] = useState<"workspace" | "requests" | "listings">("workspace");
  const [rideOwnerReturnTab, setRideOwnerReturnTab] = useState<TabKey | null>(null);
  appReadyForContentLinksRef.current = !loading && Boolean(data);

  useEffect(() => {
    if (Platform.OS !== "android" || IS_EXPO_GO || !GOOGLE_AUTH_CONFIGURED) return;
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      offlineAccess: false
    });
  }, []);
  const [visiblePosts, setVisiblePosts] = useState<HousingPost[]>([]);
  const housingRequestGenerationRef = useRef(0);
  const [selectedNeed, setSelectedNeed] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedGender, setSelectedGender] = useState("");
  const [selectedBudget, setSelectedBudget] = useState("");
  const [selectedSort, setSelectedSort] = useState<"distanceAsc" | "distanceDesc" | "rentAsc" | "rentDesc">("distanceAsc");
  const [city, setCity] = useState("");
  const [discoveryLocation, setDiscoveryLocation] = useState("");
  const [area, setArea] = useState("");
  const [housingSearchCoordinates, setHousingSearchCoordinates] = useState<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });
  const [hasSearchedHousingLocation, setHasSearchedHousingLocation] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchCity, setSearchCity] = useState("");
  const [searchArea, setSearchArea] = useState("");
  // A selected city is a metro browse by default. Radius is opt-in when the
  // member is intentionally looking near one particular place.
  const indiaHousing = locationCountryCodeFromLabel(searchCity || discoveryLocation || city) === "IN"
    || /[ఀ-౿]|^kamared[dy]y?$|,.+,\s*IN$/i.test(searchCity);
  const [searchRadius, setSearchRadius] = useState("");
  const [searchNeed, setSearchNeed] = useState("need_place");
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [searchCitySuggestions, setSearchCitySuggestions] = useState<string[]>([]);
  const selectedCitySuggestionRef = useRef("");
  const [searchSuggestionsLoading, setSearchSuggestionsLoading] = useState(false);
  const [distanceOpen, setDistanceOpen] = useState(false);
  const [chitthiSuggestionCity, setChitthiSuggestionCity] = useState("");
  const [housingResultsFocusKey, setHousingResultsFocusKey] = useState(0);

  // This is intentionally session-only. A fresh app process always starts
  // with the short discovery carousel and its fourth-card search prompt.

  const [cars, setCars] = useState<Car[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [selectedService, setSelectedService] = useState<ServiceKey>("cars");
  const [listingOpen, setListingOpen] = useState(false);
  const [housingListingSuccess, setHousingListingSuccess] = useState<HousingPost | null>(null);
  const [communityHousingMatchRequest, setCommunityHousingMatchRequest] = useState<{
    key: number;
    city: string;
    area: string;
    budget: string;
    kind: "places" | "renters" | "roommates";
    matches?: HousingPost[];
  } | null>(null);
  const [listingForm, setListingForm] = useState<MobileHousingPostInput>(emptyListingForm);
  const [moveCurrentCity, setMoveCurrentCity] = useState("");
  const [listingMoveAnswer, setListingMoveAnswer] = useState<"" | "YES" | "NO">("");
  const [listingMoveMonth, setListingMoveMonth] = useState("");
  const [listingMoveVisible, setListingMoveVisible] = useState(false);
  const listingMovesCity = Boolean(moveCurrentCity.trim() && listingForm.city.trim()
    && normalizeCityInput(moveCurrentCity).toLowerCase() !== normalizeCityInput(listingForm.city).toLowerCase());
  useEffect(() => {
    if (listingOpen) setMoveCurrentCity(data?.user?.localCity || "");
  }, [listingOpen]);
  useEffect(() => {
    setListingMoveAnswer("");
    setListingMoveMonth("");
    setListingMoveVisible(false);
  }, [listingOpen, listingForm.city, moveCurrentCity, listingForm.postMode]);
  const [listingValidation, setListingValidation] = useState<Record<string, string>>({});
  const [roommatePlaceChoice, setRoommatePlaceChoice] = useState<boolean | null>(null);
  const [listingOptionalDetailsOpen, setListingOptionalDetailsOpen] = useState(false);
  const [listingIntentPickerOpen, setListingIntentPickerOpen] = useState(false);
  const [listingStatePickerOpen, setListingStatePickerOpen] = useState(false);
  const [listingCountry, setListingCountry] = useState<"US" | "IN">("US");
  const [listingCitySuggestions, setListingCitySuggestions] = useState<string[]>([]);
  const [listingCityLoading, setListingCityLoading] = useState(false);
  const [listingLocalities, setListingLocalities] = useState<string[]>([]);
  const [listingAddressSuggestions, setListingAddressSuggestions] = useState<RidePlaceSuggestion[]>([]);
  const [listingAddressLoading, setListingAddressLoading] = useState(false);
  const [listingAddressValidated, setListingAddressValidated] = useState(false);
  const [listingValidatedLabel, setListingValidatedLabel] = useState("");
  const [listingSubmitting, setListingSubmitting] = useState(false);
  const listingSubmittingRef = useRef(false);
  // Android's predictive-back gesture arrives at a native Modal through
  // onRequestClose. Keep the opening state so an accidental edge swipe can
  // ask before it discards a partially completed listing.
  const listingFormBaselineRef = useRef("");
  const [bottomTabsHidden, setBottomTabsHidden] = useState(false);
  const [bottomTabsCompact, setBottomTabsCompact] = useState(false);
  const [messengerMediaTransferActive, setMessengerMediaTransferActive] = useState(false);

  useEffect(() => startJavaScriptResponsivenessMonitor(), []);

  useEffect(() => {
    setPerformanceContext(`${activeTab}${bottomTabsHidden ? ":thread" : ""}${loading ? ":loading" : ""}`);
  }, [activeTab, bottomTabsHidden, loading]);
  useEffect(() => { setBottomTabsCompact(false); }, [activeTab]);
  const [staffPickupOpen, setStaffPickupOpen] = useState(false);
  const [paymentUrl, setPaymentUrl] = useState("");
  const [paymentMessage, setPaymentMessage] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<{ title: string; body: string; action: string } | null>(null);
  const [profileCompletionOpen, setProfileCompletionOpen] = useState(false);
  const [founderNoteOpen, setFounderNoteOpen] = useState(false);
  const founderNoteHandledRef = useRef(false);
  const [profileCompletionName, setProfileCompletionName] = useState("");
  const [profileCompletionEmail, setProfileCompletionEmail] = useState("");
  const [profileCompletionPhone, setProfileCompletionPhone] = useState("");
  const [profileCompletionValidationError, setProfileCompletionValidationError] = useState("");
  const [profileConsentAccepted, setProfileConsentAccepted] = useState(false);
  const [profileConsentBusy, setProfileConsentBusy] = useState(false);
  const [characterAvatarBusy, setCharacterAvatarBusy] = useState(false);
  const [characterAvatarSet, setCharacterAvatarSet] = useState(0);
  const [characterAvatarPickerOpen, setCharacterAvatarPickerOpen] = useState(false);
  const [characterAvatarPickerTab, setCharacterAvatarPickerTab] = useState<"look" | "photo" | "scene">("look");
  const [characterAvatarChoice, setCharacterAvatarChoice] = useState<{ seed: string; backgroundColor: string } | null>(null);
  const profileCompletionPromptedUserRef = useRef(0);
  const [housingWelcomeFocusKey, setHousingWelcomeFocusKey] = useState(0);
  const [carpoolFocusKey, setCarpoolFocusKey] = useState(0);
  const [rentalFocusKey, setRentalFocusKey] = useState(0);
  const [launchVisible, setLaunchVisible] = useState(true);
  const launchStartedAt = useRef(Date.now());
  const bootstrapGenerationRef = useRef(0);
  const launchOpacity = useRef(new Animated.Value(1)).current;
  const launchScale = useRef(new Animated.Value(0.94)).current;
  const launchCarOpacity = useRef(new Animated.Value(0)).current;
  const launchCarScale = useRef(new Animated.Value(0.56)).current;
  const launchCarOffset = useRef(new Animated.Value(24)).current;
  const launchPromiseOpacity = useRef(new Animated.Value(0)).current;
  const launchPromiseOffset = useRef(new Animated.Value(10)).current;
  const contentOpacity = useRef(new Animated.Value(0)).current;
  const pushTokenRef = useRef("");
  const pushRegistrationRunningRef = useRef(false);
  const latestLanguage = useRef(language);
  latestLanguage.current = language;
  const guestPushTokenRef = useRef("");
  const guestPushRegistrationRunningRef = useRef(false);
  const guestPushRegistrationCompleteRef = useRef(false);
  const lastPushRegistrationSyncRef = useRef(0);
  const notificationPermissionPromptShownRef = useRef(false);
  const startupChatKeyRegistrationRef = useRef({ userId: 0, running: false, registeredAt: 0 });

  useEffect(() => {
    const housingVisible = activeTab === "home" || activeTab === "housing";
    if (founderNoteHandledRef.current || launchVisible || !housingVisible || updatePolicy || loginOpen || signupCountryOpen || socialContinuation || listingOpen || searchOpen) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFounderNote = (handled: string | null = null) => {
      if (cancelled || handled || founderNoteHandledRef.current) return;
      timer = setTimeout(() => {
        if (cancelled) return;
        founderNoteHandledRef.current = true;
        setFounderNoteOpen(true);
      }, 5_000);
    };
    void AsyncStorage.getItem("fairfares:founder-housing-note:v2")
      .then(scheduleFounderNote)
      // The note is non-critical guidance. A damaged/unavailable preference
      // store must neither crash startup nor permanently suppress it.
      .catch(() => scheduleFounderNote());
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeTab, launchVisible, updatePolicy, loginOpen, signupCountryOpen, socialContinuation, listingOpen, searchOpen]);

  useEffect(() => {
    const housingVisible = activeTab === "home" || activeTab === "housing";
    const obstructed = launchVisible || !housingVisible || Boolean(updatePolicy) || loginOpen || signupCountryOpen || Boolean(socialContinuation) || listingOpen || searchOpen;
    if (!founderNoteOpen || !obstructed) return;
    // A required update, authentication continuation, or deep-link modal can
    // arrive after the note is already visible. Postpone the note instead of
    // stacking native modals or recording a dismissal the user never chose.
    setFounderNoteOpen(false);
    founderNoteHandledRef.current = false;
  }, [founderNoteOpen, activeTab, launchVisible, updatePolicy, loginOpen, signupCountryOpen, socialContinuation, listingOpen, searchOpen]);

  useEffect(() => {
    const userId = Number(data?.user?.id || 0);
    if (!userId) {
      startupChatKeyRegistrationRef.current = { userId: 0, running: false, registeredAt: 0 };
      return;
    }
    // Give each signed-in account its own registration state object. An
    // account-switch cleanup may finish after the next account starts; sharing
    // the mutable object allowed that older attempt to clear the new account's
    // running flag and start duplicate key registrations.
    if (startupChatKeyRegistrationRef.current.userId !== userId) {
      startupChatKeyRegistrationRef.current = { userId, running: false, registeredAt: 0 };
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const registerAtStartup = async (force = false) => {
      const state = startupChatKeyRegistrationRef.current;
      if (state.userId !== userId || state.running || (!force && Date.now() - state.registeredAt < 5 * 60_000)) return;
      state.running = true;
      try {
        await awaitChatIdentityRecovery(userId);
        const identity = await getOrCreateDeviceIdentity(userId);
        if (cancelled || authenticatedUserIdRef.current !== userId) return;
        await registerChatDeviceKey(identity.deviceId, identity.publicKey, identity.signingPublicKey || "");
        if (!cancelled && authenticatedUserIdRef.current === userId) state.registeredAt = Date.now();
      } catch {
        // Registration is safe and idempotent. Retry quietly so opening any
        // FairFares screen—not only Chitthi—makes this account reachable for
        // end-to-end encrypted private messages after a network interruption.
        if (!cancelled) retryTimer = setTimeout(() => void registerAtStartup(true), 5_000);
      } finally {
        if (startupChatKeyRegistrationRef.current === state) state.running = false;
      }
    };
    void registerAtStartup();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && !cancelled) void registerAtStartup();
    });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      subscription.remove();
    };
  }, [data?.user?.id]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    if (androidBackTargetRef.current === activeTab) {
      androidBackTargetRef.current = null;
      return;
    }
    const history = androidTabHistoryRef.current;
    if (history[history.length - 1] === activeTab) return;
    const existingIndex = history.lastIndexOf(activeTab);
    if (existingIndex >= 0) history.splice(existingIndex + 1);
    else history.push(activeTab);
    // Tab history is only needed for a short Android back trail. Bounding it
    // prevents a long-running session from retaining an ever-growing list.
    if (history.length > 20) history.splice(0, history.length - 20);
  }, [activeTab]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Native React Native modals consume Back through their onRequestClose
      // callbacks before this root handler. This branch handles tab/full-page
      // state, which otherwise causes Android to finish the activity.
      if (loading || launchVisible) return true;
      if (staffPickupOpen) {
        setStaffPickupOpen(false);
        return true;
      }
      if (activeTab === "messenger" && messengerThreadActiveRef.current) {
        setMessengerBackRequestToken((value) => value + 1);
        return true;
      }
      const history = androidTabHistoryRef.current;
      if (history.length > 1) {
        history.pop();
        const target = history[history.length - 1] || "community";
        androidBackTargetRef.current = target;
        setActiveTab(target);
        return true;
      }
      if (activeTab !== "community") {
        androidTabHistoryRef.current = ["community"];
        androidBackTargetRef.current = "community";
        setActiveTab("community");
        return true;
      }
      // At the true root, allow Android to background/finish the activity.
      return false;
    });
    return () => subscription.remove();
  }, [activeTab, bottomTabsHidden, launchVisible, loading, staffPickupOpen]);

  const listingIntent: ListingIntent = listingForm.roommateIntent
    ? "need_roommates"
    : listingForm.postMode === "HAVE_PLACE"
      ? "have_place"
      : "need_place";
  const listingIsHavePlace = listingIntent === "have_place";
  const listingIsNeedPlace = listingIntent === "need_place";
  const listingIsRoommateSearch = listingIntent === "need_roommates";
  const listingRoommateHasPlace = listingIsRoommateSearch && roommatePlaceChoice === true;
  const listingHasPropertyDetails = listingIsHavePlace || listingRoommateHasPlace;
  const listingNeedsContactDetails = !listingForm.contactName.trim()
    || !listingForm.contactEmail.trim()
    || !listingForm.contactPhone.trim();
  // An exact street address is useful, but it should never prevent someone
  // from posting a room. A neighbourhood is enough for initial discovery and
  // also avoids asking people to publish their home address.
  const listingLocationInput = listingHasPropertyDetails
    ? (listingForm.primaryNeighborhood || listingForm.apartmentName || listingForm.streetAddress)
    : listingForm.area;
  const housingSuccessSearchNeed: ListingIntent = housingListingSuccess?.roommateIntent
    ? "need_roommates"
    : housingListingSuccess?.mode === "HAVE_PLACE"
      ? "need_place"
      : "have_place";
  const housingSuccessSearchLabel = housingListingSuccess?.roommateIntent
    ? "View matching roommates"
    : housingListingSuccess?.mode === "HAVE_PLACE"
      ? "View matching renters"
      : "View matching places";
  const housingSuccessShareLabel = housingListingSuccess?.mode === "HAVE_PLACE" ? "↗ Share listing" : "↗ Share request";
  const housingSuccessCopy = housingListingSuccess?.roommateIntent
    ? "Your request is live. Search matching roommates nearby, and replies will arrive in Chitthi."
    : housingListingSuccess?.mode === "HAVE_PLACE"
      ? "Your listing is live. Search matching renters nearby, and replies will arrive in Chitthi."
      : "Your request is live. Search matching rooms and places nearby, and replies will arrive in Chitthi.";
  const refreshPushLanguage = useRef(() => enableMobileNotifications(false));
  refreshPushLanguage.current = () => enableMobileNotifications(false);
  async function enableMobileNotifications(requestPermission = true) {
    if (Platform.OS === "web") {
      return false;
    }
    if (pushRegistrationRunningRef.current) return false;
    const registrationUserId = authenticatedUserIdRef.current;
    pushRegistrationRunningRef.current = true;
    try {
      let androidChannels: Array<Notifications.NotificationChannel | null> = [];
      if (Platform.OS === "android") {
        androidChannels = await Promise.all([
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.chitthi, {
            name: language === "te" ? "చిట్టి మెసేజ్‌లు" : "Chitthi messages",
            importance: Notifications.AndroidImportance.HIGH,
            sound: "default",
            vibrationPattern: [0, 250, 150, 250],
            lightColor: "#4f7cff"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.carpool, {
            name: language === "te" ? "కార్‌పూల్ అప్‌డేట్లు" : "Carpool activity",
            importance: Notifications.AndroidImportance.HIGH,
            sound: "default",
            vibrationPattern: [0, 250, 150, 250],
            lightColor: "#22c55e"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.housing, {
            name: language === "te" ? "ఇళ్లు, రూములు" : "Housing matches",
            importance: Notifications.AndroidImportance.HIGH,
            sound: "default",
            vibrationPattern: [0, 250, 150, 250],
            lightColor: "#10b981"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.rentals, {
            name: language === "te" ? "కారు బుకింగ్‌లు" : "Rental bookings",
            importance: Notifications.AndroidImportance.HIGH,
            sound: "default",
            vibrationPattern: [0, 250, 150, 250],
            lightColor: "#f59e0b"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.support, {
            name: language === "te" ? "సపోర్ట్ రిప్లైలు" : "Support replies",
            importance: Notifications.AndroidImportance.DEFAULT,
            sound: "default"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.updates, {
            name: language === "te" ? "ఇతర FairFares అప్‌డేట్లు" : "Other FairFares updates",
            importance: Notifications.AndroidImportance.DEFAULT,
            sound: "default"
          }),
          Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.marketing, {
            name: language === "te" ? "FairFares ఆఫర్లు" : "FairFares ideas and deals",
            importance: Notifications.AndroidImportance.DEFAULT,
            sound: "default",
            vibrationPattern: [0, 180],
            lightColor: "#4f7cff"
          })
        ]);
      }
      let permission = await Notifications.getPermissionsAsync();
      if (permission.status !== "granted" && requestPermission) {
        permission = await Notifications.requestPermissionsAsync({
          ios: {
            allowAlert: true,
            allowBadge: true,
            allowSound: true
          }
        });
      }
      if (permission.status !== "granted") {
        if (requestPermission && !notificationPermissionPromptShownRef.current) {
          notificationPermissionPromptShownRef.current = true;
          Alert.alert(
            language === "te" ? "నోటిఫికేషన్లు ఆన్ చేయండి" : "Turn on notifications",
            language === "te" ? "చిట్టి మెసేజ్‌లు, ఇళ్లు, కార్‌పూల్, రెంటల్ అప్‌డేట్ల కోసం ఫోన్ సెట్టింగ్స్‌లో నోటిఫికేషన్లు ఆన్ చేయండి." : "Enable notifications in Settings to hear Chitthi messages and receive housing matches, carpool, and rental updates.",
            [
              { text: language === "te" ? "ఇప్పుడు వద్దు" : "Not now", style: "cancel" },
              { text: language === "te" ? "సెట్టింగ్స్ తెరవండి" : "Open Settings", onPress: () => void Linking.openSettings() }
            ]
          );
        }
        return false;
      }
      const iosPresentationHidden = Platform.OS === "ios" && Boolean(permission.ios) && !(
        permission.ios?.allowsAlert
        || permission.ios?.allowsDisplayInNotificationCenter
        || permission.ios?.allowsDisplayOnLockScreen
      );
      const androidAppPresentationHidden = Platform.OS === "android"
        && typeof permission.android?.importance === "number"
        && permission.android.importance <= Notifications.AndroidImportance.NONE;
      const blockedAndroidChannels = Platform.OS === "android"
        ? androidChannels.filter((channel) => channel && channel.importance <= Notifications.AndroidImportance.NONE)
        : [];
      const systemPresentationHidden = iosPresentationHidden
        || androidAppPresentationHidden
        || blockedAndroidChannels.length > 0;
      const showPresentationSettingsPrompt = () => {
        if (!requestPermission || !systemPresentationHidden || notificationPermissionPromptShownRef.current) return;
        notificationPermissionPromptShownRef.current = true;
        const detail = Platform.OS === "ios"
          ? "FairFares can update its badge, but banners or Notification Center alerts are turned off. Enable Alerts, Sounds, Lock Screen, and Notification Center in Settings."
          : blockedAndroidChannels.length
            ? "One or more FairFares notification categories are turned off. Enable Chitthi messages, Carpool activity, Housing matches, Rental bookings, and FairFares ideas and deals in Settings."
            : "FairFares notifications are blocked at the system level. Enable notifications in Settings.";
        Alert.alert(
          language === "te" ? "నోటిఫికేషన్లు కనిపించడం లేదు" : "Notifications are hidden",
          language === "te" ? "ఫోన్ సెట్టింగ్స్‌లో FairFares తెరిచి మీకు కావాల్సిన అలర్ట్‌లు ఆన్ చేయండి." : detail,
          [
            { text: language === "te" ? "ఇప్పుడు వద్దు" : "Not now", style: "cancel" },
            { text: language === "te" ? "సెట్టింగ్స్ తెరవండి" : "Open Settings", onPress: () => void Linking.openSettings() }
          ]
        );
      };
      // Expo supports push testing on Android emulators with Google Play
      // services and on current iOS simulators. Attempt registration on each
      // platform; the existing catch below keeps unsupported environments
      // from affecting the rest of the app.
      const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
      if (!projectId) throw new Error("Expo project ID is unavailable.");
      const token = await Notifications.getExpoPushTokenAsync({ projectId });
      if (!token.data) throw new Error("A push token could not be created.");
      if (authenticatedUserIdRef.current !== registrationUserId) return false;
      const userId = registrationUserId;
      // Password login may be restoring the historical Chitthi identity.
      // Never let push registration create a competing key first; doing so
      // makes old text recoverable only intermittently and old photos fail
      // their device-scoped download authorization.
      if (userId) await awaitChatIdentityRecovery(userId);
      if (authenticatedUserIdRef.current !== registrationUserId) return false;
      const deviceId = userId ? (await getOrCreateDeviceIdentity(userId)).deviceId : "";
      if (authenticatedUserIdRef.current !== registrationUserId) return false;
      await registerMobilePushToken(token.data, Platform.OS, Device.modelName || Device.deviceName || "Mobile device", true, deviceId);
      pushTokenRef.current = token.data;
      showPresentationSettingsPrompt();
      return true;
    } catch (error) {
      console.warn("[FairFares notifications] Push registration failed", error);
      return false;
    } finally {
      pushRegistrationRunningRef.current = false;
      if (language !== latestLanguage.current && authenticatedUserIdRef.current === registrationUserId && registrationUserId) {
        void refreshPushLanguage.current();
      }
    }
  }

  async function unregisterNotificationsForLogout() {
    if (Platform.OS !== "web") {
      await Notifications.setBadgeCountAsync(0).catch(() => false);
    }
    if (!pushTokenRef.current || !data?.user) return;
    try {
      const deviceId = (await getOrCreateDeviceIdentity(Number(data.user.id))).deviceId;
      await registerMobilePushToken(pushTokenRef.current, Platform.OS, Device.modelName || Device.deviceName || "Mobile device", false, deviceId);
    } catch {
      // Logout must still succeed if the device is temporarily offline.
    }
    pushTokenRef.current = "";
  }

  async function enableGuestCommunityNotifications() {
    // Ask only after a guest has posted a comment. Browsing Ask Community must
    // remain possible without a permission prompt, and a guest is never given
    // the normal member-message capability.
    if (Platform.OS === "web" || authenticatedUserIdRef.current || guestPushRegistrationRunningRef.current || guestPushRegistrationCompleteRef.current) return false;
    guestPushRegistrationRunningRef.current = true;
    try {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.updates, {
          name: language === "te" ? "FairFares అప్‌డేట్లు" : "FairFares updates",
          importance: Notifications.AndroidImportance.HIGH,
          sound: "default",
          vibrationPattern: [0, 250, 150, 250],
          lightColor: "#10b981"
        });
      }
      let permission = await Notifications.getPermissionsAsync();
      if (permission.status !== "granted") {
        permission = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: true, allowSound: true }
        });
      }
      if (permission.status !== "granted") {
        // Do not repeatedly prompt after an intentional refusal. A later app
        // reinstall or Settings change creates a fresh app session.
        guestPushRegistrationCompleteRef.current = true;
        return false;
      }
      const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
      if (!projectId) throw new Error("Expo project ID is unavailable.");
      const token = await Notifications.getExpoPushTokenAsync({ projectId });
      if (!token.data || authenticatedUserIdRef.current) return false;
      guestPushTokenRef.current = token.data;
      await registerCommunityGuestPushToken(token.data, Platform.OS, Device.modelName || Device.deviceName || "Guest mobile device");
      guestPushRegistrationCompleteRef.current = true;
      return true;
    } catch (error) {
      // A guest comment is already saved. Push setup is intentionally
      // best-effort and never interrupts the public discussion flow.
      console.warn("[FairFares notifications] Guest reply registration failed", error);
      return false;
    } finally {
      guestPushRegistrationRunningRef.current = false;
    }
  }

  async function resolveInitialDeviceCity() {
    if (Platform.OS === "web") return "";
    try {
      const cached = await readCachedDeviceCity();
      if (cached?.city) return cached.city;
      const result = await resolveCurrentDeviceCity({ allowCachedFallback: true });
      return result?.city || "";
    } catch {
      return "";
    }
  }

  async function load(showLoader = true, requestedCity = city) {
    const generation = bootstrapGenerationRef.current + 1;
    bootstrapGenerationRef.current = generation;
    if (showLoader) setLoading(true);
    try {
      // Start the independent rent graph request while bootstrap is loading.
      // Housing can then paint verified data from its cache on first open.
      if (requestedCity.trim()) void getHousingAreaStats(requestedCity);
      const payload = await getBootstrap(requestedCity);
      if (bootstrapGenerationRef.current !== generation) return;
      setData(payload);
      setDiscoveryLocation((current) => current || payload.location.city || requestedCity);
      if (payload.location.city && payload.location.city.trim() !== requestedCity.trim()) void getHousingAreaStats(payload.location.city);
      setVisiblePosts(payload.housing);
      // Bootstrap deliberately carries a small housing page so the app can
      // paint quickly. Refresh the complete metro page after that first paint;
      // otherwise a member who opens Housing without touching a filter can
      // only ever see the first twelve listings.
      const housingCity = payload.location.city || requestedCity;
      if (housingCity.trim()) {
        const housingGeneration = ++housingRequestGenerationRef.current;
        setTimeout(() => {
          void getHousing(housingCity, "", "", "", "", "", "", {})
            .then((posts) => {
              if (bootstrapGenerationRef.current !== generation || housingRequestGenerationRef.current !== housingGeneration) return;
              setVisiblePosts(posts);
              setData((current) => current ? { ...current, housing: posts } : current);
            })
            .catch(() => undefined);
        }, 600);
      }
      // The home screen has enough verified data to render once bootstrap
      // returns. Car inventory and site services are independent extras, so
      // never keep the launch screen visible while either slow request runs.
      void (async () => {
        const [carResult, serviceResult] = await Promise.allSettled([getCars(), getSiteServices()]);
        if (bootstrapGenerationRef.current !== generation) return;
        if (carResult.status === "fulfilled") {
          setCars(carResult.value);
        } else {
          // Inventory is independent of bootstrap. Keep the last usable list on
          // a transient request failure and refresh it shortly instead of
          // making rental cars disappear until the next app reload.
          setTimeout(() => {
            void getCars().then(setCars).catch(() => undefined);
          }, 1_500);
        }
        setServices(serviceResult.status === "fulfilled" ? serviceResult.value : []);
      })();
    } catch (error) {
      if (bootstrapGenerationRef.current !== generation) return;
      if (isAuthenticationRejection(error)) {
        await setAuthToken("");
        setData((current) => current ? { ...current, user: null, chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] } } : current);
        setAuthMode("login");
        setLoginOpen(true);
      }
      Alert.alert("FairFares", error instanceof Error ? error.message : "Unable to load FairFares.");
    } finally {
      if (showLoader && bootstrapGenerationRef.current === generation) setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    // The first screen must not be held behind a location lookup or the full
    // authenticated bootstrap. Both are useful refinements, but neither is
    // required to render the usable community shell. In particular, bootstrap
    // includes message badge and marketplace work that can occasionally take
    // several seconds on a busy database. Keep the launch illustration brief,
    // then let the shell paint while that request completes in the background.
    const startupEscapeHatch = setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, 2_400);
    async function restoreSessionAndCheckout() {
      await hydrateAuthToken().catch(() => "");
      if (cancelled) return;
      // Start bootstrap immediately with the persisted/default city. Location
      // resolves independently and can refresh results afterward when it
      // supplies a more precise city.
      const initialCity = city;
      void resolveInitialDeviceCity().then((deviceCity) => {
        if (cancelled || !deviceCity || deviceCity.trim().toLowerCase() === initialCity.trim().toLowerCase()) return;
        setCity(deviceCity);
        setSearchCity(deviceCity);
        setDiscoveryLocation(deviceCity);
        setChitthiSuggestionCity(deviceCity);
        void load(false, deviceCity);
      });
      await load(true, initialCity);
      if (Platform.OS === "web" || cancelled) return;
      const saved = await SecureStore.getItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => null);
      if (!saved || cancelled) return;
      try {
        const pending = JSON.parse(saved) as PendingRentalCheckout;
        if (pending.url && Number(pending.expiresAt) > Date.now()) {
          setPaymentUrl(pending.url);
          setPaymentMessage("Your Stripe payment window is still active. Continue securely before the timer expires.");
        } else {
          await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY);
        }
      } catch {
        await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY);
      }
    }
    void restoreSessionAndCheckout();
    return () => {
      cancelled = true;
      clearTimeout(startupEscapeHatch);
    };
  }, []);

  useEffect(() => {
    const firstVisibleImages = [
      ...(data?.housing || []).slice(0, 12).flatMap((post) => post.images?.length ? post.images.slice(0, 2) : post.imageUrl ? [post.imageUrl] : []),
      ...cars.slice(0, 12).map((car) => car.image_url)
    ]
      .map((value) => absoluteAssetUrl(String(value || "")))
      .filter((uri) => /^https?:\/\//i.test(uri));
    if (!firstVisibleImages.length) return;
    const task = InteractionManager.runAfterInteractions(() => {
      void Promise.allSettled([...new Set(firstVisibleImages)].map((uri) => Image.prefetch(uri)));
    });
    return () => task.cancel();
  }, [data?.housing, cars]);

  useEffect(() => {
    if (!languageReady) return;
    setNotificationLanguage(language);
    // Only update already-authorized devices. Changing language never asks for permission.
    if (data?.user) {
      guestPushTokenRef.current = "";
      void enableMobileNotifications(false);
    } else if (guestPushTokenRef.current && !authenticatedUserIdRef.current) {
      void registerCommunityGuestPushToken(guestPushTokenRef.current, Platform.OS,
        Device.modelName || Device.deviceName || "Guest mobile device").catch(() => undefined);
    }
  }, [data?.user?.id, languageReady, language]);

  useEffect(() => {
    if (Platform.OS === "web" || !data?.user || loading || launchVisible || loginOpen || signupCountryOpen || profileCompletionOpen || listingOpen || searchOpen || staffPickupOpen || paymentUrl || paymentStatus || bottomTabsHidden) return;
    const timer = setTimeout(() => {
      void enableMobileNotifications(true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [bottomTabsHidden, data?.user?.id, launchVisible, listingOpen, loading, loginOpen, paymentStatus, paymentUrl, profileCompletionOpen, searchOpen, signupCountryOpen, staffPickupOpen]);

  useEffect(() => {
    if (!data?.user) {
      setSentCardPostIds([]);
      setSentCardRideIds([]);
      setSentCardOwnerUserId(0);
      return;
    }
    setSentCardPostIds(data.chat.messagedPostIds || []);
    setSentCardRideIds(data.chat.messagedRideIds || []);
    setSentCardOwnerUserId(Number(data.user.id || 0));
  }, [data?.user?.id, data?.chat.messagedPostIds, data?.chat.messagedRideIds]);

  useEffect(() => {
    if (Platform.OS === "web" || !data?.user) return;
    const retry = setInterval(() => {
      if (!pushTokenRef.current) void enableMobileNotifications(false);
    }, 60_000);
    return () => clearInterval(retry);
  }, [data?.user?.id]);

  useEffect(() => {
    if (Platform.OS === "web" || !data?.user) return;
    let cancelled = false;
    const syncGrantedNotificationToken = async (force = false) => {
      if (cancelled || !authenticatedUserIdRef.current) return;
      const now = Date.now();
      if (!force && now - lastPushRegistrationSyncRef.current < 15 * 60_000) return;
      try {
        const permission = await Notifications.getPermissionsAsync();
        if (cancelled || permission.status !== "granted") return;
        if (await enableMobileNotifications(false)) {
          lastPushRegistrationSyncRef.current = now;
        }
      } catch (error) {
        console.warn("[FairFares notifications] Permission sync failed", error);
      }
    };
    void syncGrantedNotificationToken(true);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void syncGrantedNotificationToken();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [data?.user?.id]);

  useEffect(() => {
    const user = data?.user;
    const userId = Number(user?.id || 0);
    const profileIncomplete = Boolean(userId && (
      // Character avatars are represented by their seed and do not require a
      // separately stored photo URL.
      (!user?.profilePhotoUrl?.trim() && !user?.avatarSeed?.trim())
      || !user?.name?.trim()
      || !user?.email?.trim()
      || !user?.phone?.trim()
      || user?.consentPending
    ));
    if (!profileIncomplete) {
      setProfileCompletionOpen(false);
      return;
    }
    if (
      profileCompletionPromptedUserRef.current === userId
      || loading
      || launchVisible
      || loginOpen
      || searchOpen
      || listingOpen
      || paymentUrl
      || paymentStatus
      || bottomTabsHidden
    ) return;
    const timer = setTimeout(() => {
      profileCompletionPromptedUserRef.current = userId;
      setProfileCompletionOpen(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [bottomTabsHidden, data?.user, launchVisible, listingOpen, loading, loginOpen, paymentStatus, paymentUrl, searchOpen]);

  useEffect(() => {
    setProfileCompletionName(data?.user?.name || "");
    setProfileCompletionEmail(data?.user?.email || "");
    setProfileCompletionPhone(data?.user?.phone || "");
  }, [data?.user?.id, data?.user?.name, data?.user?.email, data?.user?.phone]);

  useEffect(() => {
    setCharacterAvatarChoice(null);
    setCharacterAvatarPickerOpen(false);
  }, [data?.user?.id]);

  useEffect(() => {
    if (Platform.OS === "web" || !data?.user) return;
    const subscription = Notifications.addPushTokenListener(() => {
      // Expo push tokens can rotate after the underlying APNs/FCM token changes.
      // Re-fetch and register the current Expo token immediately.
      void enableMobileNotifications(false);
    });
    return () => subscription.remove();
  }, [data?.user?.id]);


  useEffect(() => {
    if (googleResponse?.type !== "success") return;
    const response = googleResponse as typeof googleResponse & {
      authentication?: { idToken?: string } | null;
      params?: { id_token?: string };
    };
    const identityToken = response.authentication?.idToken || response.params?.id_token || "";
    if (!identityToken) {
      setAuthMessage("Google did not return a secure identity token. Please try again.");
      return;
    }
    const responseKey = identityToken.slice(-48);
    if (handledGoogleResponseRef.current === responseKey) return;
    handledGoogleResponseRef.current = responseKey;
    void finishSocialProvider("google", identityToken);
  }, [googleResponse]);

  useEffect(() => () => {
    if (socialModalTimerRef.current) clearTimeout(socialModalTimerRef.current);
  }, []);

  useEffect(() => {
    const userId = data?.user?.id;
    if (!userId) return;
    let cancelled = false;
    let refreshRunning = false;
    let appActive = AppState.currentState === "active";
    const refreshUnread = async () => {
      if (!appActive || refreshRunning) return;
      refreshRunning = true;
      try {
        const conversations = await getChatConversations();
        if (cancelled) return;
        const unreadCount = conversations.reduce((total, conversation) => total + Math.max(0, Number(conversation.unread) || 0), 0);
        setData((current) => {
          if (current?.user?.id !== userId) return current;
          // The full inbox belongs to MessengerScreen and is refreshed when
          // that tab mounts. Updating the bootstrap conversation list here
          // re-rendered whichever image-heavy tab was open every 12 seconds,
          // even where no unread state changed.
          if (current.chat.unreadCount === unreadCount && current.dashboard.messages === unreadCount) return current;
          return {
            ...current,
            chat: { ...current.chat, unreadCount },
            dashboard: { ...current.dashboard, messages: unreadCount }
          };
        });
        // Android derives launcher badges from posted notifications. Expo's
        // zero badge calls cancelAll(), including ride and rental alerts.
        // Keep the explicit count on iOS and the in-app count on both.
        if (Platform.OS === "ios") {
          await Notifications.setBadgeCountAsync(unreadCount).catch(() => false);
        }
      } catch {
        // Keep the last confirmed count during short network interruptions.
      } finally {
        refreshRunning = false;
      }
    };
    void refreshUnread();
    const interval = setInterval(() => void refreshUnread(), 12_000);
    const subscription = AppState.addEventListener("change", (state) => {
      appActive = state === "active";
      if (appActive) void refreshUnread();
    });
    return () => {
      cancelled = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [data?.user?.id]);

  function navigateFromNotification(response: Notifications.NotificationResponse | null, force = false) {
    if (!response) return;
    const responseKey = `${response.notification.request.identifier}:${response.actionIdentifier}`;
    if (!force && !appReadyForContentLinksRef.current) {
      pendingNotificationResponseRef.current = response;
      return;
    }
    if (handledNotificationResponseRef.current === responseKey) return;
    handledNotificationResponseRef.current = responseKey;
    const type = String(response?.notification.request.content.data?.type || "");
    const diagnosticNotification = Boolean(response?.notification.request.content.data?.diagnosticId);
    if (type === "COMMUNITY_GUEST_MESSAGE") {
      // Guest comment threads live in the scoped Ask Community inbox, not in
      // the authenticated Chitthi transport. Never turn this notification
      // into a login request.
      setNotificationConversationId("");
      setNotificationMessageId(0);
      setPendingPost(null);
      setPendingRide(null);
      setActiveTab("messenger");
    } else if (type === "CHITTHI_MESSAGE" || type === "FCHAT_MESSAGE" || type === "CHITTHI_REACTION") {
      setNotificationConversationId(diagnosticNotification ? "" : String(response?.notification.request.content.data?.conversationId || ""));
      setNotificationMessageId(diagnosticNotification ? 0 : Number(response?.notification.request.content.data?.messageId || 0));
      setPendingPost(null);
      setPendingRide(null);
      setActiveTab("messenger");
    } else if (type === "COMMUNITY_ANSWER" || type === "COMMUNITY_ACCEPTED") {
      setPendingPost(null);
      setPendingRide(null);
      setLinkedCommunityPostId(String(response?.notification.request.content.data?.postId || ""));
      setActiveTab("community");
    } else if (type === "CARPOOL_MATCH") {
      const rideId = String(response?.notification.request.content.data?.rideId || "");
      setPendingPost(null);
      setPendingRide(null);
      setSelectedNeed("ride_need");
      setActiveTab("housing");
      if (rideId) {
        void getRideListing(rideId).then((ride) => {
          if (ride && !ride.isExpired) setLinkedCarpoolRide(ride);
          else Alert.alert("Ride unavailable", "This matching ride is no longer available.");
        }).catch(() => Alert.alert("Ride unavailable", "Could not open this ride. Please try again."));
      }
    } else if (type === "CARPOOL_REQUEST") {
      const rideId = diagnosticNotification ? "" : String(response?.notification.request.content.data?.rideId || "");
      setPendingPost(null);
      setPendingRide(null);
      setRideOwnerFocusId(rideId);
      // This needs a driver decision, so send the driver straight to their
      // actionable Requests surface rather than the read-only activity feed.
      setRideOwnerOpenTarget("requests");
      setRideOwnerReturnTab("activity");
      setSelectedNeed("ride_offer");
      setActiveTab("housing");
      setRideOwnerOpenToken((value) => value + 1);
    } else if (type === "CARPOOL_STATUS" || type === "CARPOOL_ETA" || type === "CARPOOL_DRIVER_ARRIVAL_CHECK" || type === "CARPOOL_RATING" || type === "CARPOOL_INSTANT_BOOKING") {
      // Status and rating notifications describe an existing trip. Activity
      // is the canonical timeline for accepted, en-route, arrived, completed,
      // cancelled, and review-ready rides.
      setPendingPost(null);
      setPendingRide(null);
      setRideOwnerOpenToken(0);
      setRideOwnerFocusId("");
      setRideOwnerReturnTab(null);
      setActiveTab("activity");
    } else if (type.startsWith("HOUSING_")) {
      const listingId = String(response?.notification.request.content.data?.listingId || response?.notification.request.content.data?.postId || "");
      const diagnosticId = String(response?.notification.request.content.data?.diagnosticId || "");
      setPendingPost(null);
      setPendingRide(null);
      setRideOwnerOpenToken(0);
      setRideOwnerReturnTab(null);
      setSelectedNeed("need_place");
      setActiveTab("housing");
      setHousingWelcomeFocusKey((current) => current + 1);
      if (listingId && !diagnosticId) {
        void getHousingListing(listingId).then((post) => {
          if (!post) {
            Alert.alert("Listing unavailable", "This housing listing is no longer available.");
            return;
          }
          setVisiblePosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
          setLinkedHousingPost(post);
        }).catch(() => Alert.alert("Listing unavailable", "This housing listing is no longer available."));
      }
    } else if (type === "RENTAL_BOOKING") {
      const bookingId = diagnosticNotification ? "" : String(response?.notification.request.content.data?.bookingId || "");
      const event = String(response?.notification.request.content.data?.event || "").toUpperCase();
      const paymentStatus = String(response?.notification.request.content.data?.paymentStatus || "").toUpperCase();
      const depositStatus = String(response?.notification.request.content.data?.depositStatus || "").toUpperCase();
      const extensionPaymentStatus = String(response?.notification.request.content.data?.extensionPaymentStatus || "").toUpperCase();
      const rentalAction = event.includes("PICKUP_ACCEPTANCE") || event.includes("PICKUP_CONDITION")
        ? "pickup"
        : event.includes("RETURN_REVIEW")
        ? "returnReview"
        : extensionPaymentStatus === "PENDING" || (event.includes("EXTENSION") && !event.endsWith("_PAID"))
        ? "extension"
        : paymentStatus === "HOLD_PAID"
          ? "balance"
          : paymentStatus === "PAID" && depositStatus !== "AUTHORIZED" && !event.includes("DEPOSIT_RELEASED")
            ? "deposit"
            : "manage";
      setPendingPost(null);
      setPendingRide(null);
      setRentalEditBookingId(bookingId);
      setRentalEditBookingAction(rentalAction);
      setSelectedService("cars");
      setActiveTab("services");
    } else if (type === "FAIRFARES_PROMO") {
      const target = String(response?.notification.request.content.data?.target || "");
      setPendingPost(null);
      setPendingRide(null);
      if (target === "rentals") {
        setSelectedNeed("rental_cars");
        setRentalFocusKey((value) => value + 1);
        setActiveTab("housing");
      } else if (target === "carpool" || target === "carpool-offer") {
        setRideOwnerOpenToken(0);
        setLinkedCarpoolRide(null);
        setSelectedNeed(target === "carpool-offer" ? "ride_offer" : "ride_need");
        setCarpoolFocusKey((value) => value + 1);
        setActiveTab("housing");
      } else {
        setSelectedNeed("need_place");
        setActiveTab("home");
        setHousingWelcomeFocusKey((current) => current + 1);
      }
    } else if (type === "USER_RATING") {
      // Ratings are part of a member's conversation history.  Opening
      // Chitthi keeps the destination useful even when the originating trip
      // has since expired.
      setPendingPost(null);
      setPendingRide(null);
      setActiveTab("messenger");
    } else if (type === "NOTIFICATION_TEST" || type.startsWith("SUPPORT_")) {
      // Support replies and the self-test have no deeper object screen.  The
      // Account screen is the stable destination for both notification
      // settings and support history.
      setPendingPost(null);
      setPendingRide(null);
      setActiveTab("profile");
    }
  }

  useEffect(() => {
    const foregroundSubscription = Notifications.addNotificationReceivedListener((notification) => {
      const type = String(notification.request.content.data?.type || "");
      if (type === "CARPOOL_STATUS" || type === "CARPOOL_ETA" || type === "CARPOOL_DRIVER_ARRIVAL_CHECK" || type === "CARPOOL_INSTANT_BOOKING") {
        // Keep the current ride workspace synchronized while the app is open.
        // The Activity API remains the source of truth; this only triggers a
        // targeted refresh path and does not depend on the user tapping push.
        setRideOwnerOpenToken((value) => value + 1);
      }
    });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(navigateFromNotification);
    void Notifications.getLastNotificationResponseAsync()
      .then(async (response) => {
        navigateFromNotification(response);
        if (response) await Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => undefined);
    return () => {
      foregroundSubscription.remove();
      responseSubscription.remove();
    };
  }, []);

  useEffect(() => {
    if (notificationConversationId && data && !data.user) setLoginOpen(true);
  }, [data, notificationConversationId]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(launchCarOpacity, {
        toValue: 1,
        duration: 300,
        delay: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true
      }),
      Animated.spring(launchCarScale, {
        toValue: 1,
        delay: 120,
        friction: 7,
        tension: 52,
        useNativeDriver: true
      }),
      Animated.timing(launchCarOffset, {
        toValue: 0,
        duration: 760,
        delay: 120,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true
      }),
      Animated.timing(launchPromiseOpacity, {
        toValue: 1,
        duration: 520,
        delay: 720,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true
      }),
      Animated.timing(launchPromiseOffset, {
        toValue: 0,
        duration: 520,
        delay: 720,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true
      })
    ]).start();
  }, [launchCarOffset, launchCarOpacity, launchCarScale, launchPromiseOffset, launchPromiseOpacity]);

  useEffect(() => {
    if (loading || !launchVisible) return;
    const minimumLaunchTime = 1650;
    const delay = Math.max(0, minimumLaunchTime - (Date.now() - launchStartedAt.current));
    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(contentOpacity, {
          toValue: 1,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }),
        Animated.timing(launchOpacity, {
          toValue: 0,
          duration: 460,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true
        }),
        Animated.timing(launchScale, {
          toValue: 1.04,
          duration: 460,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        })
      ]).start(() => setLaunchVisible(false));
    }, delay);
    return () => clearTimeout(timer);
  }, [contentOpacity, launchOpacity, launchScale, launchVisible, loading]);

  useEffect(() => {
    // Messenger owns tab visibility while it is active. Resetting here when
    // entering Chitthi can run after the thread's hide callback and expose the
    // global navbar over the composer. Include the visibility flag so a late
    // callback from an unmounting thread cannot leave other screens without
    // navigation.
    if (activeTab !== "messenger" && bottomTabsHidden) setBottomTabsHidden(false);
  }, [activeTab, bottomTabsHidden]);

  function handleAppUrl(url: string | null, force = false) {
    if (!url) return;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.replace(/^www\./i, "");
      const notificationDiagnosticCategory = parsed.protocol === "fairfares:" && host === "notification-test"
        ? String(parsed.searchParams.get("category") || "").toLowerCase()
        : "";
      if (!Device.isDevice && notificationDiagnosticCategory) {
        const diagnosticPayloads: Record<string, Record<string, unknown>> = {
          general: { type: "NOTIFICATION_TEST", target: "account" },
          chitthi: { type: "CHITTHI_MESSAGE", conversationId: "notification-test", messageId: Date.now(), senderName: "FairFares", isGroup: false },
          carpool: { type: "CARPOOL_STATUS", rideId: "diagnostic-ride", status: "TEST", target: "activity" },
          housing: { type: "HOUSING_MATCH", listingId: "diagnostic-listing", target: "housing" },
          rentals: { type: "RENTAL_BOOKING", bookingId: "diagnostic-booking", event: "TEST", target: "manage" },
          support: { type: "SUPPORT_REPLY", supportId: "diagnostic-support", target: "account" },
          marketing: { type: "FAIRFARES_PROMO", campaign: "diagnostic-marketing", target: "home" }
        };
        const diagnosticData = diagnosticPayloads[notificationDiagnosticCategory];
        if (diagnosticData) {
          navigateFromNotification({
            actionIdentifier: Notifications.DEFAULT_ACTION_IDENTIFIER,
            notification: {
              request: {
                identifier: `simulator-${notificationDiagnosticCategory}-${Date.now()}`,
                content: { data: { ...diagnosticData, diagnosticId: `simulator-${notificationDiagnosticCategory}` } }
              }
            }
          } as unknown as Notifications.NotificationResponse, true);
        }
        return;
      }
      const communityPath = parsed.pathname.match(/^\/community\/([^/]+)$/i);
      const opensChitthiThread = parsed.protocol === "fairfares:" && (host === "chitthi" || host === "fchat");
      if (opensChitthiThread) {
        const conversationId = parsed.searchParams.get("conversationId") || parsed.searchParams.get("conversation_id") || "";
        const messageId = Number(parsed.searchParams.get("messageId") || parsed.searchParams.get("message_id") || 0);
        if (conversationId) {
          setNotificationConversationId(conversationId);
          setNotificationMessageId(messageId);
          setPendingPost(null);
          setPendingRide(null);
          setActiveTab("messenger");
          return;
        }
      }
      const opensCommunity = (host === "fairfare.space" && (parsed.pathname === "/community" || parsed.pathname === "/community/open" || Boolean(communityPath))) || (parsed.protocol === "fairfares:" && host === "community");
      const opensHousing = (host === "fairfare.space" && (parsed.pathname === "/accommodations" || parsed.pathname === "/accommodations/open")) || (parsed.protocol === "fairfares:" && host === "housing");
      const opensCarpool = (host === "fairfare.space" && (parsed.pathname === "/carpool" || parsed.pathname === "/carpool/open")) || (parsed.protocol === "fairfares:" && host === "carpool");
      const invitePathMatch = parsed.pathname.match(/\/(?:chitthi|fchat)\/invite\/([^/]+)/i);
      const groupCommunity = parsed.searchParams.get("community_id") || "";
      const groupInvite = parsed.searchParams.get("group_invite") || parsed.searchParams.get("token") || (invitePathMatch?.[1] ? decodeURIComponent(invitePathMatch[1]) : "") || (groupCommunity ? `community:${groupCommunity}` : "");
      const opensContentLink = opensCommunity || opensHousing || opensCarpool || Boolean(groupInvite);
      if (opensContentLink && !force && !appReadyForContentLinksRef.current) {
        pendingContentLinkRef.current = url;
        return;
      }
      if (opensCommunity) {
        const communityPostId = parsed.pathname === "/community/open"
          ? parsed.searchParams.get("postId") || ""
          : communityPath?.[1] ? decodeURIComponent(communityPath[1]) : parsed.searchParams.get("postId") || "";
        if (communityPostId) setContentLinkOpening(true);
        setLinkedCommunityPostId(communityPostId);
        setActiveTab("community");
        return;
      }
      if (opensHousing) {
        const postId = parsed.searchParams.get("ad_id") || parsed.searchParams.get("postId") || "";
        setSelectedNeed("need_place");
        setActiveTab("housing");
        if (postId) {
          setContentLinkOpening(true);
          void getHousingListing(postId).then((post) => {
            if (!post) {
              Alert.alert("Listing unavailable", "This housing listing has expired or is no longer available.");
              return;
            }
            setVisiblePosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
            setLinkedHousingPost(post);
          }).catch(() => Alert.alert("Listing unavailable", "This housing listing is no longer available."))
            .finally(() => setContentLinkOpening(false));
        }
        return;
      }
      if (opensCarpool) {
        const rideId = parsed.searchParams.get("rideId") || parsed.searchParams.get("ride_id") || "";
        setRideOwnerOpenTarget("workspace");
        setRideOwnerEditId("");
        setRideOwnerReturnTab(null);
        setRideOwnerOpenToken(0);
        setSelectedNeed("ride_need");
        setActiveTab("housing");
        if (rideId) {
          setContentLinkOpening(true);
          void getRideListing(rideId).then((ride) => {
            if (!ride) {
              Alert.alert("Ride unavailable", "This carpool listing has expired or is no longer available.");
              return;
            }
            setLinkedCarpoolRide(ride);
          }).catch(() => Alert.alert("Ride unavailable", "This carpool listing is no longer available."))
            .finally(() => setContentLinkOpening(false));
        }
        return;
      }
      if (groupInvite) {
        setPendingPost(null);
        setPendingRide(null);
        setPendingGroupInvite(groupInvite);
        setActiveTab("messenger");
        setContentLinkOpening(false);
        return;
      }
    } catch {
      // Ignore malformed external URLs.
    }
    if (url.includes("payment/success")) {
      void trackProductEvent("rental_booking_completed", { source: "stripe_deep_link" });
      setPaymentUrl("");
      setPaymentMessage("");
      void SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY);
      setPaymentStatus({
        title: "Payment completed",
        body: "Stripe confirmed your payment. Your FairFares booking is being refreshed now. You can return to your rental whenever you are ready.",
        action: "Back to rentals"
      });
      void load();
    }
    if (url.includes("payment/cancel")) {
      void returnToRentalCars();
    }
  }

  useEffect(() => {
    appReadyForContentLinksRef.current = !loading && Boolean(data);
    if (!loading && data && pendingNotificationResponseRef.current) {
      const pendingResponse = pendingNotificationResponseRef.current;
      pendingNotificationResponseRef.current = null;
      navigateFromNotification(pendingResponse, true);
    }
    if (!loading && data && pendingContentLinkRef.current) {
      const pendingUrl = pendingContentLinkRef.current;
      pendingContentLinkRef.current = null;
      handleAppUrl(pendingUrl, true);
    }
  }, [data, loading]);

  useEffect(() => {
    function handleIncomingUrl(url: string | null) {
      handleAppUrl(url);
    }
    Linking.getInitialURL().then(handleIncomingUrl).catch(() => undefined);
    const subscription = Linking.addEventListener("url", (event) => handleIncomingUrl(event.url));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!searchOpen) { setDistanceOpen(false); return; }
    let cancelled = false;
    const cleanCity = normalizeCityInput(searchCity);
    setSearchSuggestionsLoading(true);
    const timer = setTimeout(() => {
      getAccommodationLocationOptions(cleanCity, searchArea)
        .then((options) => {
          if (cancelled) return;
          const selectedCity = selectedCitySuggestionRef.current.trim().toLowerCase();
          setSearchCitySuggestions(
            selectedCity && selectedCity === cleanCity.trim().toLowerCase()
              ? []
              : (options?.cities || []).filter(Boolean).slice(0, 8)
          );
          const suggested = (options?.suggested || []).filter(Boolean).slice(0, 8);
          setSearchSuggestions(suggested);
        })
        .catch(() => {
          if (cancelled) return;
          setSearchCitySuggestions([]);
          setSearchSuggestions([]);
        })
        .finally(() => { if (!cancelled) setSearchSuggestionsLoading(false); });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchOpen, searchCity, searchArea]);

  function openMessage(post: HousingPost) {
    setPendingPost(post);
    setPendingRide(null);
    setActiveTab("messenger");
    if (!data?.user) {
      setLoginOpen(true);
    }
  }

  async function openPostConversation(post: HousingPost) {
    if (!data?.user) {
      setLoginOpen(true);
      return;
    }
    if (Number(post.posterUserId || 0) === Number(data.user.id || 0)) return;
    try {
      const opened = post.sourceKind === "ASK_COMMUNITY"
        ? await openChatWithPerson(Number(post.posterUserId || 0))
        : await openChatForPost(post.id);
      setData((current) => current ? {
        ...current,
        chat: {
          ...current.chat,
          conversations: [opened.conversation, ...current.chat.conversations.filter((item) => item.id !== opened.conversation.id)]
        }
      } : current);
      setPendingPost(null);
      setPendingRide(null);
      setNotificationConversationId(String(opened.conversation.id));
      setNotificationMessageId(0);
      setActiveTab("messenger");
    } catch (error) {
      Alert.alert("Conversation unavailable", error instanceof Error ? error.message : "Could not open this conversation.");
    }
  }

  function openRideMessage(ride: RidePost) {
    setPendingRide(ride);
    setPendingPost(null);
    setActiveTab("messenger");
    if (!data?.user) {
      setLoginOpen(true);
    }
  }

  async function sendPostMessageInline(post: HousingPost, message: string) {
    const userId = Number(data?.user?.id || 0);
    if (!userId) {
      setLoginOpen(true);
      throw new Error("Sign in to message this seller.");
    }
    if (Number(post.posterUserId || 0) === userId) throw new Error("You cannot message your own listing.");
    try {
      await awaitChatIdentityRecovery(userId);
      const identity = await getOrCreateDeviceIdentity(userId);
      await registerChatDeviceKey(identity.deviceId, identity.publicKey, identity.signingPublicKey || "");
      const opened = post.sourceKind === "ASK_COMMUNITY"
        ? await openChatWithPerson(Number(post.posterUserId || 0))
        : await openChatForPost(post.id);
      const keys = await getChatDeviceKeys(opened.conversation.id);
      if (!(keys.canSend ?? keys.ready) || !keys.keys.length) throw new Error(keys.warning || "The seller's encrypted chat is not ready yet.");
      const envelopes = encryptForDevices(message, identity, keys.keys);
      await sendEncryptedChatMessage(
        opened.conversation.id,
        envelopes,
        undefined,
        false,
        0,
        post.sourceKind === "ASK_COMMUNITY" ? "" : post.id,
      );
      markCardMessageSent({ postId: post.id, name: post.posterName, photoUrl: post.photoUrl, listingTitle: post.title });
    } catch (error) {
      Alert.alert("Message not sent", error instanceof Error ? error.message : "Could not send this message.");
      throw error;
    }
  }

  function markCardMessageSent(context: { postId?: string; rideId?: string; name?: string; photoUrl?: string; listingTitle?: string }) {
    const currentUserId = Number(data?.user?.id || 0);
    setSentCardOwnerUserId(currentUserId);
    if (context.postId) {
      recordStoreActivity(currentUserId, "housing:" + context.postId);
      setSentCardPostIds((current) => current.includes(context.postId!) ? current : [...current, context.postId!]);
    }
    if (context.rideId) {
      setSentCardRideIds((current) => current.includes(context.rideId!) ? current : [...current, context.rideId!]);
    }
    setData((current) => {
      if (!current?.user || Number(current.user.id || 0) !== currentUserId) return current;
      const postIds = context.postId && !current.chat.messagedPostIds.includes(context.postId)
        ? [...current.chat.messagedPostIds, context.postId]
        : current.chat.messagedPostIds;
      const rideIds = context.rideId && !current.chat.messagedRideIds.includes(context.rideId)
        ? [...current.chat.messagedRideIds, context.rideId]
        : current.chat.messagedRideIds;
      return { ...current, chat: { ...current.chat, messagedPostIds: postIds, messagedRideIds: rideIds } };
    });
  }


  async function openRentalCheckout(paymentOption: "hold" | "full", bookingId = "") {
    try {
      const webOrigin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "";
      const returnUrls = {
        successUrl: webOrigin ? `${webOrigin}/payment/success` : "fairfares://payment/success",
        cancelUrl: webOrigin ? `${webOrigin}/payment/cancel` : "fairfares://payment/cancel"
      };
      const payload = await startRentalCheckout(paymentOption, bookingId, returnUrls);
      if (payload.url) {
        if (Platform.OS !== "web") {
          const pending: PendingRentalCheckout = {
            url: payload.url,
            bookingId,
            paymentOption,
            expiresAt: Date.now() + RENTAL_CHECKOUT_WINDOW_MS
          };
          await SecureStore.setItemAsync(PENDING_RENTAL_CHECKOUT_KEY, JSON.stringify(pending));
        }
        setPaymentMessage("Opening secure Stripe checkout. If it does not open automatically, tap Open payment.");
        if (Platform.OS === "web" && typeof window !== "undefined") {
          window.location.href = payload.url;
          return true;
        }
        const canOpen = await Linking.canOpenURL(payload.url).catch(() => true);
        if (!canOpen) {
          setPaymentUrl(payload.url);
          setPaymentMessage("Stripe checkout is ready, but the device did not open it automatically. Tap Open payment to continue.");
          return false;
        }
        setPaymentUrl("");
        const browserResult = await WebBrowser.openAuthSessionAsync(payload.url, "fairfares://payment");
        if (browserResult.type === "success" && browserResult.url?.includes("payment/success")) {
          void trackProductEvent("rental_booking_completed", { source: `stripe_${paymentOption}` });
          setPaymentMessage("");
          await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => undefined);
          setPaymentStatus({
            title: "Payment completed",
            body: "Stripe confirmed your payment. Your FairFares booking is being refreshed now. You can return to your rental whenever you are ready.",
            action: "Back to rentals"
          });
          void load();
        } else if (browserResult.type !== "success" || browserResult.url?.includes("payment/cancel")) {
          // Includes Done, Cancel, swipe-down dismissal, and an explicit Stripe
          // cancel redirect. Every unpaid exit returns to a fresh rental screen.
          await returnToRentalCars();
        }
        return true;
      }
      Alert.alert("Payment unavailable", "Stripe did not return a checkout link.");
      return false;
    } catch (error) {
      Alert.alert("Payment unavailable", error instanceof Error ? error.message : "Unable to open Stripe checkout.");
      return false;
    }
  }

  async function resumePendingRentalCheckout() {
    const saved = await SecureStore.getItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => null);
    if (!saved) {
      Alert.alert("Payment window unavailable", "This checkout window has expired. Start payment again from the rental car checkout.");
      return;
    }
    try {
      const pending = JSON.parse(saved) as PendingRentalCheckout;
      if (!pending.url || Number(pending.expiresAt) <= Date.now()) {
        await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY);
        Alert.alert("Payment window expired", "Start payment again from the rental car checkout.");
        return;
      }
      setPaymentUrl("");
      const browserResult = await WebBrowser.openAuthSessionAsync(pending.url, "fairfares://payment");
      if (browserResult.type === "success" && browserResult.url?.includes("payment/success")) {
        void trackProductEvent("rental_booking_completed", { source: `stripe_${pending.paymentOption}_resumed` });
        await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => undefined);
        setPaymentStatus({
          title: "Payment completed",
          body: "Stripe confirmed your payment. Your FairFares booking is being refreshed now. You can return to your rental whenever you are ready.",
          action: "Back to rentals"
        });
        void load();
      } else if (browserResult.type !== "success" || browserResult.url?.includes("payment/cancel")) {
        await returnToRentalCars();
      }
    } catch {
      Alert.alert("Payment unavailable", "The saved Stripe checkout could not be reopened. Start payment again.");
    }
  }

  async function returnToRentalCars() {
    setPaymentUrl("");
    setPaymentMessage("");
    setPaymentStatus(null);
    setSelectedNeed("rental_cars");
    setActiveTab("housing");
    setRentalFocusKey((value) => value + 1);
    await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => undefined);
  }

  async function dismissRentalPayment(clearSavedCheckout = false) {
    // Deep-link return and the fallback UI are asynchronous. Clear both modal
    // states together so they can never overlap and leave a touch-blocking view.
    setPaymentUrl("");
    setPaymentMessage("");
    setPaymentStatus(null);
    if (clearSavedCheckout) {
      await SecureStore.deleteItemAsync(PENDING_RENTAL_CHECKOUT_KEY).catch(() => undefined);
    }
  }

  async function bookCar(car: Car, details?: Partial<RentalSearchInput>, paymentOption?: "hold" | "full") {
    if (!data?.user) {
      setActiveTab("profile");
      setLoginOpen(true);
      return;
    }
    try {
      void trackProductEvent("rental_booking_started", { carId: car.id, source: "rental_checkout" });
      const payload = await bookRentalCar(Number(car.id), details);
      if (paymentOption) {
        await openRentalCheckout(paymentOption, String(payload.booking.id || ""));
        return;
      } else {
        Alert.alert(
          "Rental checkout started",
          `${payload.booking.carName || car.name}\nHold due: $${payload.booking.holdAmount}\nPickup: ${payload.booking.pickupLocation}`,
          [
            { text: "Pay 10%", onPress: () => openRentalCheckout("hold", String(payload.booking.id || "")) },
            { text: "Pay full", onPress: () => openRentalCheckout("full", String(payload.booking.id || "")) },
            { text: "Later", style: "cancel" }
          ]
        );
      }
      const [payloadData, carRows] = await Promise.all([getBootstrap(city), getCars()]);
      setData(payloadData);
      setCars(carRows);
    } catch (error) {
      Alert.alert("Rental booking failed", error instanceof Error ? error.message : "Unable to start this booking.");
    }
  }

  async function selectNeed(need: string) {
    if (need === "ride_need" || need === "ride_offer" || need === "rental_cars") {
      setSelectedNeed(need);
      setActiveTab("housing");
      return;
    }
    setSelectedNeed(need);
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const posts = await getHousing(city, area, need, selectedCategory, selectedGender, selectedBudget, searchRadius, housingSearchCoordinates);
      if (housingRequestGenerationRef.current === requestGeneration) setVisiblePosts(posts);
    } catch (error) {
      Alert.alert("Housing search", error instanceof Error ? error.message : "Unable to update listings.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  async function selectArea(nextArea: string) {
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const options = await getAccommodationLocationOptions(city, nextArea, true);
      if (housingRequestGenerationRef.current !== requestGeneration) return;
      // Preserve the locality chosen in the current city; backend location
      // records only provide the search center and do not replace the choice.
      const resolvedArea = nextArea;
      const resolvedCity = !nextArea ? normalizeCityInput(options?.selectedLocation || city) : city;
      const nextCoordinates = { lat: options?.lat ?? null, lng: options?.lng ?? null };
      setArea(resolvedArea);
      setCity(resolvedCity);
      setChitthiSuggestionCity(resolvedCity);
      setHousingSearchCoordinates(nextCoordinates);
      const posts = await getHousing(resolvedCity, resolvedArea, selectedNeed, selectedCategory, selectedGender, selectedBudget, searchRadius, nextCoordinates);
      if (housingRequestGenerationRef.current !== requestGeneration) return;
      setVisiblePosts(posts);
      setHasSearchedHousingLocation(true);
      setHousingResultsFocusKey((value) => value + 1);
      setData((current) =>
        current
          ? {
              ...current,
              location: {
                ...current.location,
                city: resolvedCity,
                selected: resolvedArea ? `${resolvedCity} · ${resolvedArea}` : resolvedCity,
                suggested: options?.selectedLocation || current.location.suggested,
                suggestedAreas: options?.suggested?.filter(Boolean).slice(0, 12) || current.location.suggestedAreas
              },
              housing: posts
            }
          : current
      );
      Alert.alert("Location updated", `Showing listings around ${resolvedArea || resolvedCity}.`);
    } catch (error) {
      Alert.alert("Location search", error instanceof Error ? error.message : "Unable to search this area.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  const [findingHomes, setFindingHomes] = useState(false);

  async function findNearbyHomes() {
    if (findingHomes) return;
    setFindingHomes(true);
    try {
      const permission = await DeviceLocation.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(language === "te" ? "లొకేషన్ అనుమతి అవసరం" : "Location permission needed",
          language === "te" ? "నగరం లేదా ఏరియా పేరుతో కూడా వెతకవచ్చు." : "You can still search by city or locality.");
        return;
      }
      const gps = await resolveCurrentDeviceCity({ lastKnownMaxAgeMs: 60000, maxAccuracyMeters: 250, allowCachedFallback: false });
      if (!gps || locationCountryCodeFromLabel(gps.city) !== "IN") {
        Alert.alert(language === "te" ? "నగరం లేదా ఏరియా ఎంచుకోండి" : "Choose a city or locality",
          language === "te" ? "ప్రస్తుత లొకేషన్ గుర్తించలేకపోయాం." : "We couldn't confirm your current location in India.");
        return;
      }
      setSelectedSort("distanceAsc");
      await runSearch(gps.city, "", searchRadius || String(5 / 1.609344), searchNeed,
        { lat: Number(gps.latitude.toFixed(3)), lng: Number(gps.longitude.toFixed(3)) });
    } catch {
      Alert.alert(language === "te" ? "లొకేషన్ దొరకలేదు" : "Location unavailable");
    } finally {
      setFindingHomes(false);
    }
  }

  async function runSearch(nextCity = searchCity, nextArea = searchArea, nextRadius = searchRadius, nextNeed = searchNeed, gps?: { lat: number; lng: number }) {
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const cleanCity = normalizeCityInput(nextCity);
      const requestedArea = nextArea.trim();
      const cityRegion = cleanCity.match(/,\s*([A-Za-z]{2})(?:\s*,|\s*$)/)?.[1]?.toUpperCase() || "";
      const areaRegion = requestedArea.match(/,\s*([A-Za-z]{2})(?:\s*,|\s*$)/)?.[1]?.toUpperCase() || "";
      // An area chosen under a previous city must not determine coordinates for
      // a newly entered city in another state.
      const cleanArea = cityRegion && areaRegion && cityRegion !== areaRegion ? "" : requestedArea;
      const cleanRadius = nextRadius
        ? String(Math.max(1 / 1.609344, Math.min(Number(nextRadius) || 10, 100)))
        : "";
      const options = gps ? null : await getAccommodationLocationOptions(cleanCity, cleanArea, true);
      if (housingRequestGenerationRef.current !== requestGeneration) return;
      if (!gps && !options) {
        Alert.alert(language === "te" ? "నగరాన్ని చెక్ చేయలేకపోయాం. మళ్లీ ప్రయత్నించండి." : "Couldn’t check the city. Please try again.");
        return;
      }
      if (!gps && options && (options.cityResolved === false ||
          (!cleanArea && !options.lat && !options.lng && options.cityResolved !== true))) {
        setSearchCitySuggestions(options.cities.slice(0, 8));
        Alert.alert(language === "te" ? "ఈ నగరం దొరకలేదు" : "We couldn’t find this city",
          language === "te" ? "పేరు సరిగ్గా ఉందో చూసుకోండి లేదా దగ్గర్లోని ఇంకో నగరం ఎంచుకోండి." : "Check the spelling or try a nearby city.");
        return;
      }
      // Keep the place the user typed or selected; backend records do not
      // replace a specific search with a broader location.
      if (!gps && indiaHousing && cleanRadius && (!options?.lat || !options?.lng)) {
        Alert.alert(language === "te" ? "లొకేషన్ దొరకలేదు" : "Location unavailable",
          language === "te" ? "దూరం లెక్కించలేకపోయాం. అన్నీ ఎంచుకుని మళ్లీ వెతకండి." : "We can’t measure distance here. Choose All to search by name.");
        return;
      }
      const resolvedArea = cleanArea;
      const hasExplicitRegion = /^[^,]+,\s*[A-Za-z]{2}(?:\s*,\s*(?:US|USA|United States))?$/i.test(cleanCity);
      const selectedSuggestion = selectedCitySuggestionRef.current.trim().toLowerCase();
      const preserveSelectedCity = hasExplicitRegion || selectedSuggestion === cleanCity.trim().toLowerCase();
      const resolvedCity = cleanArea || preserveSelectedCity
        ? cleanCity
        : normalizeCityInput(options?.selectedLocation || cleanCity);
      const nextCoordinates = gps || { lat: options?.lat ?? null, lng: options?.lng ?? null };
      setCity(resolvedCity);
      setArea(resolvedArea);
      setChitthiSuggestionCity(resolvedCity);
      setSearchRadius(cleanRadius);
      setSelectedNeed(nextNeed);
      setHousingSearchCoordinates(nextCoordinates);
      setSearchOpen(false);
      const posts = await getHousing(resolvedCity, resolvedArea, nextNeed, selectedCategory, selectedGender, selectedBudget, cleanRadius, nextCoordinates);
      if (housingRequestGenerationRef.current !== requestGeneration) return;
      // Product analytics intentionally records only the completed search and
      // result count. It never stores the city, area, address, or search text.
      void trackProductEvent("housing_search", { resultCount: posts.length, source: "housing_search" });
      setVisiblePosts(posts);
      setHasSearchedHousingLocation(true);
      setActiveTab("housing");
      setHousingResultsFocusKey((value) => value + 1);
      setData((current) =>
        current
          ? {
              ...current,
              location: {
                ...current.location,
                city: resolvedCity,
                selected: gps ? (language === "te" ? "మీ ప్రస్తుత లొకేషన్" : "Current location") : resolvedArea ? `${resolvedCity} · ${resolvedArea}` : resolvedCity,
                suggested: options?.selectedLocation || current.location.suggested,
                suggestedAreas: options?.suggested?.filter(Boolean).slice(0, 12) || current.location.suggestedAreas
              },
              housing: posts
            }
          : current
      );
    } catch (error) {
      Alert.alert("Search failed", error instanceof Error ? error.message : "Unable to search this location.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  function resolveListingIntent(intent = selectedNeed): ListingIntent {
    if (intent === "have_place") return "have_place";
    if (intent === "need_roommates") return "need_roommates";
    return "need_place";
  }

  function listingFormFingerprint(form: MobileHousingPostInput, roommateChoice: boolean | null) {
    return JSON.stringify({ form, roommateChoice });
  }

  function closeListingForm() {
    setListingOpen(false);
    setListingValidation({});
    setListingOptionalDetailsOpen(false);
    setListingIntentPickerOpen(false);
    setListingStatePickerOpen(false);
    setListingCountry("US");
    setListingAddressSuggestions([]);
    setListingAddressLoading(false);
  }

  function requestListingClose() {
    if (listingSubmittingRef.current) return;
    const changed = Boolean(listingFormBaselineRef.current)
      && listingFormFingerprint(listingForm, roommatePlaceChoice) !== listingFormBaselineRef.current;
    if (!changed) {
      closeListingForm();
      return;
    }
    Alert.alert(
      listingForm.listingId ? "Discard listing changes?" : "Discard this draft?",
      listingForm.listingId
        ? "Your unsaved edits will be lost."
        : "Your unfinished post will be lost.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: closeListingForm }
      ]
    );
  }

  function openListingFormForUser(user: BootstrapPayload["user"], intent = selectedNeed) {
    const resolvedIntent = resolveListingIntent(intent);
    const nextMode: MobileHousingPostInput["postMode"] =
      resolvedIntent === "have_place" ? "HAVE_PLACE" : "NEED_PLACE";
    const initialForm: MobileHousingPostInput = {
      ...emptyListingForm,
      postMode: nextMode,
      roommateIntent: resolvedIntent === "need_roommates",
      category: resolvedIntent === "need_roommates" ? "shared_room" : emptyListingForm.category,
      city,
      contactName: user?.name || "",
      contactEmail: user?.email || "",
      contactPhone: user?.phone || ""
    };
    listingFormBaselineRef.current = listingFormFingerprint(initialForm, null);
    setListingForm(initialForm);
    setListingValidation({});
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
    setRoommatePlaceChoice(null);
    setListingOptionalDetailsOpen(false);
    setListingIntentPickerOpen(false);
    setListingStatePickerOpen(false);
    setListingCountry(listingCountryCode(initialForm.city) || "US");
    setListingOpen(true);
  }

  function postNeed(intent = selectedNeed || "need_place") {
    setSelectedNeed(intent);
    if (!data?.user) {
      setPendingListingAfterLogin(true);
      setLoginOpen(true);
      return;
    }
    openListingFormForUser(data.user, intent);
  }

  function dismissFounderNote() {
    founderNoteHandledRef.current = true;
    setFounderNoteOpen(false);
    void AsyncStorage.setItem("fairfares:founder-housing-note:v2", "dismissed").catch(() => undefined);
  }

  function followFounderNoteLink(intent: ListingIntent) {
    dismissFounderNote();
    // Let the transparent native modal finish dismissing before presenting
    // the listing form. Stacking both in the same frame can freeze touches on
    // iOS and briefly flash the previous modal on Android.
    setTimeout(() => postNeed(intent), 180);
  }

  function editHousingListing(post: HousingPost) {
    const havePlace = post.mode === "HAVE_PLACE";
    const initialForm: MobileHousingPostInput = {
      ...emptyListingForm,
      listingId: post.id,
      postMode: havePlace ? "HAVE_PLACE" : "NEED_PLACE",
      category: post.category || "single_room",
      title: post.title || "",
      description: post.description || "",
      city: post.city || post.location || city,
      streetAddress: post.streetAddress || "",
      zipCode: post.zipCode || "",
      area: havePlace ? "" : post.area || "",
      primaryNeighborhood: post.primaryNeighborhood || (havePlace ? post.area : ""),
      apartmentName: post.apartmentName || "",
      workSchoolLocation: post.workLocation || "",
      radiusMiles: String(post.radiusMiles || 10),
      moveInDate: post.moveIn || "",
      rentMin: String(post.rentMin || post.rentValue || ""),
      rentMax: post.rentMax ? String(post.rentMax) : "",
      rentPeriod: post.rentPeriod || "MONTH",
      accommodates: post.accommodates ? String(post.accommodates) : "",
      roommateCount: post.roommateCount ? String(post.roommateCount) : "",
      aboutYou: post.aboutYou || "",
      bathroomType: post.bathroomTypeValue || "shared",
      genderPreference: post.genderPreferenceValue || "open",
      commutePreference: post.commutePreference || "",
      leaseTerm: post.leaseTermValue || "flexible",
      deposit: post.deposit ? String(post.deposit) : "",
      daysAvailable: post.daysAvailable || "",
      vegetarianPreference: post.vegetarianPreference || "",
      smokingPolicy: post.smokingPolicy || "",
      petFriendly: post.petFriendly || "",
      amenities: (post.amenities || []).join(", "),
      furnished: Boolean(post.furnished),
      privateBath: Boolean(post.privateBath),
      parking: Boolean(post.parking),
      utilitiesIncluded: Boolean(post.utilitiesIncluded),
      socialFacebook: post.socialFacebook || "",
      socialX: post.socialX || "",
      socialInstagram: post.socialInstagram || "",
      socialYoutube: post.socialYoutube || "",
      contactName: post.contactName || data?.user?.name || "",
      contactEmail: post.contactEmail || data?.user?.email || "",
      contactPhone: post.contactPhone || data?.user?.phone || "",
      roommateIntent: Boolean(post.roommateIntent),
      images: post.images || []
    };
    const initialRoommatePlaceChoice = post.roommateIntent ? havePlace : null;
    listingFormBaselineRef.current = listingFormFingerprint(initialForm, initialRoommatePlaceChoice);
    setListingForm(initialForm);
    setListingValidation({});
    setRoommatePlaceChoice(initialRoommatePlaceChoice);
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(true);
    setListingValidatedLabel(post.streetAddress || post.area || post.location || "Saved location");
    setHousingListingSuccess(null);
    setListingOptionalDetailsOpen(true);
    setListingIntentPickerOpen(false);
    setListingStatePickerOpen(false);
    setListingCountry(listingCountryCode(initialForm.city) || "US");
    setListingOpen(true);
  }

  async function openHousingListingEditor(postId: string) {
    const existing = visiblePosts.find((post) => post.id === postId);
    if (existing) {
      editHousingListing(existing);
      return;
    }
    try {
      const post = await getHousingListing(postId);
      if (!post) {
        Alert.alert("Listing unavailable", "This listing is no longer available.");
        return;
      }
      editHousingListing(post);
    } catch (error) {
      Alert.alert("Listing unavailable", error instanceof Error ? error.message : "This listing could not be loaded. Please try again.");
    }
  }

  function updateListingForm<K extends keyof MobileHousingPostInput>(key: K, value: MobileHousingPostInput[K]) {
    setListingForm((current) => ({ ...current, [key]: value }));
    setListingValidation((current) => {
      const next = { ...current };
      delete next[String(key)];
      if (key === "zipCode") delete next.location;
      return next;
    });
    if (key === "postMode" && value !== listingForm.postMode) {
      setListingAddressSuggestions([]);
      setListingAddressValidated(false);
      setListingValidatedLabel("");
    }
  }

  function updateListingIntent(intent: ListingIntent) {
    setListingValidation({});
    setListingIntentPickerOpen(false);
    setListingForm((current) => {
      const isHavePlace = intent === "have_place";
      const isRoommateSearch = intent === "need_roommates";
      return {
        ...current,
        postMode: isHavePlace ? "HAVE_PLACE" : "NEED_PLACE",
        roommateIntent: isRoommateSearch,
        category: isRoommateSearch ? "shared_room" : current.category || "single_room",
        streetAddress: isHavePlace ? current.streetAddress : "",
        area: isHavePlace ? "" : current.area,
        primaryNeighborhood: isHavePlace ? current.primaryNeighborhood : "",
        apartmentName: isHavePlace ? current.apartmentName : "",
        commutePreference: isHavePlace ? "" : current.commutePreference,
        deposit: isHavePlace ? current.deposit : "",
        daysAvailable: isHavePlace ? current.daysAvailable : "",
        furnished: isHavePlace ? current.furnished : false,
        privateBath: isHavePlace ? current.privateBath : false,
        parking: isHavePlace ? current.parking : false,
        utilitiesIncluded: isHavePlace ? current.utilitiesIncluded : false
      };
    });
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
    setRoommatePlaceChoice(null);
  }

  function updateRoommatePlaceStatus(hasPlace: boolean) {
    setRoommatePlaceChoice(hasPlace);
    setListingValidation({});
    setListingForm((current) => ({
      ...current,
      postMode: hasPlace ? "HAVE_PLACE" : "NEED_PLACE",
      roommateIntent: true,
      category: "shared_room",
      streetAddress: hasPlace ? current.streetAddress : "",
      area: hasPlace ? "" : current.area,
      primaryNeighborhood: hasPlace ? current.primaryNeighborhood : "",
      apartmentName: hasPlace ? current.apartmentName : "",
      commutePreference: hasPlace ? "" : current.commutePreference,
      deposit: hasPlace ? current.deposit : "",
      daysAvailable: hasPlace ? current.daysAvailable : "",
      furnished: hasPlace ? current.furnished : false,
      privateBath: hasPlace ? current.privateBath : false,
      parking: hasPlace ? current.parking : false,
      utilitiesIncluded: hasPlace ? current.utilitiesIncluded : false
    }));
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
  }

  function updateListingLocationField(key: "city" | "streetAddress" | "area" | "primaryNeighborhood", value: string) {
    setListingForm((current) => ({ ...current, [key]: value }));
    setListingValidation((current) => {
      const next = { ...current };
      delete next[key];
      delete next.location;
      return next;
    });
    if (key === "city") {
      setListingCitySuggestions([]);
      setListingAddressSuggestions([]);
    }
    setListingAddressValidated(false);
    setListingValidatedLabel("");
  }

  function clearListingLocality() {
    setListingLocalities([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
    setListingForm(current => ({
      ...current, primaryNeighborhood: "", streetAddress: "", apartmentName: "", area: "", zipCode: "",
    }));
  }

  function updateListingCityName(value: string) {
    // Starting a new city clears the prior state. This prevents a Denver, CO
    // selection from turning a later "Hou" query into the invalid "Hou, CO".
    const nextCity = value.replace(/,/g, "").trimStart();
    if (nextCity !== listingForm.city) clearListingLocality();
    setListingForm((current) => ({ ...current, city: nextCity }));
    setListingValidation((current) => {
      const next = { ...current };
      delete next.city;
      delete next.location;
      return next;
    });
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
  }

  function selectListingCountry(country: "US" | "IN") {
    if (country !== listingCountry) clearListingLocality();
    setListingCountry(country);
    setListingStatePickerOpen(false);
    setListingForm((current) => {
      const currentCountry = listingCountryCode(current.city);
      return currentCountry && currentCountry !== country
        ? { ...current, city: listingCityName(current.city) }
        : current;
    });
    setListingValidation((current) => {
      const next = { ...current };
      delete next.city;
      delete next.location;
      return next;
    });
  }

  function selectListingState(state: string, country: "US" | "IN") {
    const cityName = listingCityName(listingForm.city);
    if (!cityName) return;
    if (listingStateCode(listingForm.city) !== state || country !== listingCountry) clearListingLocality();
    setListingForm((current) => ({
      ...current,
      city: country === "IN"
        ? `${listingCityName(current.city)}, ${state}, IN`
        : `${listingCityName(current.city)}, ${state}`
    }));
    setListingValidation((current) => {
      const next = { ...current };
      delete next.city;
      delete next.location;
      return next;
    });
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
    setListingStatePickerOpen(false);
  }

  function selectListingCity(value: string) {
    const selectedCity = normalizeCityInput(value);
    if (selectedCity !== listingForm.city) clearListingLocality();
    setListingForm((current) => ({ ...current, city: selectedCity }));
    setListingCountry(listingCountryCode(selectedCity) || listingCountry);
    setListingValidation((current) => {
      const next = { ...current };
      delete next.city;
      delete next.location;
      return next;
    });
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(false);
    setListingValidatedLabel("");
  }

  function selectListingAddress(suggestion: RidePlaceSuggestion) {
    const parts = suggestion.label.split(",").map((part) => part.trim()).filter(Boolean);
    const stateZip = parts.at(-1)?.match(/^([A-Z]{2}|[A-Za-z]+(?:\s+[A-Za-z]+)*)(?:\s+(\d{5}(?:-\d{4})?))?$/);
    const stateLabel = stateZip?.[1].length === 2 ? stateZip[1].toUpperCase() : stateZip?.[1];
    const suggestedCity = stateZip && parts.length >= 2
      ? `${parts.length === 2 ? parts[0] : parts.at(-2)}, ${stateLabel}`
      : listingForm.city;
    const streetParts = stateZip && parts.length >= 3 ? parts.slice(0, -2) : parts;
    const streetAddress = streetParts.join(", ") || suggestion.main || suggestion.label;
    const zipCode = stateZip?.[2] || suggestion.label.match(/\b\d{5}(?:-\d{4})?\b/)?.[0] || listingForm.zipCode;
    setListingForm((current) => current.postMode === "HAVE_PLACE"
      ? { ...current, streetAddress, city: suggestedCity, zipCode }
      : { ...current, area: suggestion.label, city: suggestedCity, zipCode });
    setListingCitySuggestions([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(true);
    setListingValidatedLabel(suggestion.label);
    setListingValidation((current) => {
      const next = { ...current };
      for (const key of ["city", "zipCode", "primaryNeighborhood", "area", "location"]) delete next[key];
      return next;
    });
  }

  function useEnteredListingLocation(selection?: string) {
    const location = selection || listingLocationInput.trim();
    const normalizedCity = normalizeCityInput(listingForm.city).trim();
    const zipCode = listingForm.zipCode.trim();
    if (!location || !normalizedCity) {
      setListingValidation((current) => ({
        ...current,
        ...(location ? {} : { location: "Enter a neighborhood, address, or preferred area." }),
        ...(normalizedCity ? {} : { city: "Enter the city and state." }),
      }));
      return;
    }
    setListingForm((current) => ({ ...current, city: normalizedCity, ...(selection ? { primaryNeighborhood: selection } : {}) }));
    setListingLocalities([]);
    setListingAddressSuggestions([]);
    setListingAddressValidated(true);
    setListingValidatedLabel([location, normalizedCity, zipCode].filter(Boolean).join(", "));
    setListingValidation((current) => {
      const next = { ...current };
      delete next.location;
      delete next.city;
      delete next.zipCode;
      return next;
    });
  }

  useEffect(() => {
    if (!listingOpen) {
      setListingCitySuggestions([]);
      setListingCityLoading(false);
      return;
    }
    const query = listingCityName(listingForm.city);
    if (query.length < 2) {
      setListingCitySuggestions([]);
      setListingCityLoading(false);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setListingCityLoading(true);
      void getAccommodationLocationOptions(query)
        .then((options) => {
          if (!active) return;
          const typedCity = query.split(",", 1)[0]?.trim().toLocaleLowerCase() || "";
          const exactCityAndRegion = /^[^,]+,\s*[A-Za-z]{2}(?:\s*,\s*(?:US|USA|United States))?$/i.test(query);
          const suggestions = (options?.cities || [])
            .map((value) => normalizeCityInput(value))
            .filter((value) => value && (!typedCity || (listingCountry === "IN" && (options?.selectedLocation === value || /,\s*(IN|India)$/i.test(value))) || value.split(",", 1)[0]?.trim().toLocaleLowerCase().startsWith(typedCity)))
            .filter((value) => !exactCityAndRegion || value.toLocaleLowerCase() !== query.toLocaleLowerCase())
            .filter((value, index, values) => values.findIndex((candidate) => candidate.toLocaleLowerCase() === value.toLocaleLowerCase()) === index)
            .slice(0, 6);
          setListingCitySuggestions(suggestions);
        })
        .catch(() => { if (active) setListingCitySuggestions([]); })
        .finally(() => { if (active) setListingCityLoading(false); });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [listingOpen, listingForm.city, listingCountry]);

  useEffect(() => {
    setListingLocalities([]);
    if (!listingOpen || listingAddressValidated) {
      setListingAddressSuggestions([]);
      setListingAddressLoading(false);
      return;
    }
    const useLocalities = listingCountry === "IN" && listingHasPropertyDetails;
    const query = (useLocalities ? listingForm.primaryNeighborhood : listingLocationInput).trim();
    if (query.length < (listingCountry === "IN" ? 2 : 3) || (listingCountry === "IN" && !listingStateCode(listingForm.city))) {
      setListingAddressSuggestions([]);
      setListingAddressLoading(false);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setListingAddressLoading(true);
      if (useLocalities) {
        setListingAddressSuggestions([]);
        void getAccommodationLocationOptions(listingForm.city, query)
          .then(options => {
            if (active && options && ["offline-catalogue", "geoapify", "geoapify-cache"].includes(options.source) && options.metro?.trim().toLowerCase() === listingForm.city.trim().toLowerCase()) setListingLocalities((options.suggested || []).slice(0, 6));
          })
          .finally(() => { if (active) setListingAddressLoading(false); });
        return;
      }
      void getRidePlaceSuggestions(listingForm.city, query)
        .then((suggestions) => {
          if (active) setListingAddressSuggestions(suggestions.filter((item) => item.label).slice(0, 6));
        })
        .catch(() => {
          if (active) setListingAddressSuggestions([]);
        })
        .finally(() => {
          if (active) setListingAddressLoading(false);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [listingOpen, listingForm.area, listingForm.city, listingForm.streetAddress, listingForm.primaryNeighborhood, listingAddressValidated, listingLocationInput, listingCountry, listingHasPropertyDetails]);

  async function submitListing() {
    if (listingSubmittingRef.current) return;
    const generatedTitle = listingForm.title.trim() || (
      listingIsHavePlace
        ? `Place available in ${listingForm.primaryNeighborhood.trim() || listingForm.city.trim()}`
        : listingIsRoommateSearch
          ? `Looking for roommates in ${listingForm.area.trim() || listingForm.city.trim()}`
          : `Looking for a place in ${listingForm.area.trim() || listingForm.city.trim()}`
    );
    const validation: Record<string, string> = {};
    if (listingIsRoommateSearch && roommatePlaceChoice === null) validation.roommatePlaceChoice = "Choose whether you already have the place.";
    if (!listingForm.city.trim()) validation.city = "Enter the city and state.";
    if (listingCountry === "IN" && listingHasPropertyDetails && listingCountryCode(listingForm.city) !== "IN") {
      validation.city = language === "te" ? "నగరం, రాష్ట్రం ఎంచుకోండి." : "Select your city and state.";
    }
    if (!listingForm.description.trim()) validation.description = "Add a description so members understand the listing.";
    if (!listingForm.moveInDate.trim()) validation.moveInDate = listingHasPropertyDetails ? "Select when the place is available." : "Select your move-in date.";
    if (!listingForm.rentMin.trim()) validation.rentMin = listingHasPropertyDetails ? "Enter the monthly rent." : "Enter your monthly budget.";
    if (listingHasPropertyDetails && !listingForm.primaryNeighborhood.trim()) validation.primaryNeighborhood = "Enter the neighborhood or locality.";
    if (listingHasPropertyDetails && !(listingForm.images || []).length) validation.images = "Add at least one clear room or property photo.";
    if (!listingForm.contactName.trim()) validation.contactName = "Enter a contact name.";
    if (!listingForm.contactEmail.trim()) validation.contactEmail = "Enter a contact email.";
    if (!listingForm.contactPhone.trim()) validation.contactPhone = "Enter a contact phone number.";
    const canUseEnteredLocation = Boolean(
      listingLocationInput.trim().length >= 3
      && normalizeCityInput(listingForm.city).trim()
    );
    if (!listingAddressValidated && !canUseEnteredLocation) {
      validation.location = listingHasPropertyDetails
        ? "Select or use the property location with its city."
        : "Select or use your preferred location with its city.";
    }
    if (Object.keys(validation).length) {
      setListingValidation(validation);
      return;
    }
    if (!listingForm.listingId) {
      if (!moveCurrentCity.includes(",")) {
        Alert.alert("Add your current city", "Enter city and state, such as Houston, TX.");
        return;
      }
      if (listingMovesCity && !listingMoveAnswer) {
        Alert.alert("Confirm your move", "Choose whether you are moving to the listing city.");
        return;
      }
      if (listingMoveAnswer === "YES" && listingMoveMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(listingMoveMonth)) {
        Alert.alert("Check move month", "Use YYYY-MM or leave it blank.");
        return;
      }
    }
    const listingPayload: MobileHousingPostInput = {
      housingLocation: listingForm.listingId ? undefined : {
        currentCity: normalizeCityInput(moveCurrentCity),
        moving: listingMovesCity && listingMoveAnswer === "YES",
        moveMonth: listingMoveMonth,
        showOnMap: listingMovesCity && listingMoveAnswer === "YES" && listingMoveVisible,
        showCurrentOnMap: !listingMovesCity && listingMoveVisible ? true : undefined,
      },
      ...listingForm,
      title: generatedTitle,
      description: listingForm.description.trim(),
      city: normalizeCityInput(listingForm.city),
      postMode: listingHasPropertyDetails ? "HAVE_PLACE" : "NEED_PLACE",
      streetAddress: listingHasPropertyDetails ? listingForm.streetAddress.trim() : "",
      zipCode: listingForm.zipCode.trim(),
      area: listingHasPropertyDetails ? listingForm.primaryNeighborhood.trim() : listingForm.area.trim(),
      primaryNeighborhood: listingHasPropertyDetails ? listingForm.primaryNeighborhood.trim() : "",
      apartmentName: listingHasPropertyDetails ? listingForm.apartmentName.trim() : "",
      workSchoolLocation: listingHasPropertyDetails ? "" : listingForm.workSchoolLocation.trim(),
      roommateIntent: listingIsRoommateSearch,
      category: listingIsRoommateSearch ? "shared_room" : listingForm.category,
      accommodates: listingRoommateHasPlace || !listingIsRoommateSearch ? listingForm.accommodates.trim() : "",
      roommateCount: (listingHasPropertyDetails || listingIsRoommateSearch) ? listingForm.roommateCount.trim() : "",
      commutePreference: listingHasPropertyDetails ? "" : listingForm.commutePreference.trim(),
      deposit: listingHasPropertyDetails ? listingForm.deposit.trim() : "",
      daysAvailable: listingHasPropertyDetails ? listingForm.daysAvailable.trim() : "",
      amenities: listingForm.amenities.trim(),
      aboutYou: listingForm.aboutYou.trim(),
      furnished: listingHasPropertyDetails ? listingForm.furnished : false,
      privateBath: listingHasPropertyDetails ? listingForm.privateBath : false,
      parking: listingHasPropertyDetails ? listingForm.parking : false,
      utilitiesIncluded: listingHasPropertyDetails ? listingForm.utilitiesIncluded : false,
      socialFacebook: listingForm.socialFacebook.trim(),
      socialX: listingForm.socialX.trim(),
      socialInstagram: listingForm.socialInstagram.trim(),
      socialYoutube: listingForm.socialYoutube.trim(),
      contactName: listingForm.contactName.trim(),
      contactEmail: listingForm.contactEmail.trim(),
      contactPhone: listingForm.contactPhone.trim(),
      images: listingIsNeedPlace ? [] : listingForm.images
    };
    listingSubmittingRef.current = true;
    setListingSubmitting(true);
    try {
      const payload = await createMobileHousingPost(listingPayload);
      if (payload.user) updateLocalUser(payload.user);
      if (!listingPayload.listingId) {
        const eventName = payload.post.mode === "HAVE_PLACE"
          ? "housing_have_place_listed"
          : listingPayload.roommateIntent
            ? "housing_need_roommates_posted"
            : "housing_need_place_posted";
        void trackProductEvent(eventName, { source: "housing_post" });
      }
      setListingOpen(false);
      // Carry this request's maximum budget into the success-card match
      // search. A previous browser filter must not decide its results.
      if (!listingPayload.listingId && !listingHasPropertyDetails) {
        setSelectedBudget(listingPayload.rentMax.trim() || listingPayload.rentMin.trim());
      }
      setHousingListingSuccess(payload.post);
      setVisiblePosts((current) => current.map((post) => post.id === payload.post.id ? payload.post : post));
      setData((current) =>
        current
          ? {
              ...current,
              // Update an already-visible edited card immediately, but do not
              // inject a new listing until the active server filter includes it.
              housing: current.housing.map((post) => post.id === payload.post.id ? payload.post : post),
              dashboard: { ...current.dashboard, housingPosts: current.dashboard.housingPosts + (listingPayload.listingId ? 0 : 1) }
            }
          : current
      );
      try {
        const posts = await getHousing(city, area, selectedNeed, selectedCategory, selectedGender, selectedBudget, searchRadius, housingSearchCoordinates);
        // The saved listing may belong to another city or may not satisfy the
        // active filters. Trust the authoritative filtered response instead of
        // force-inserting it into an unrelated feed.
        setVisiblePosts(posts);
        setData((current) => current ? { ...current, housing: posts } : current);
      } catch (refreshError) {
        Alert.alert(
          listingPayload.listingId ? "Changes saved" : "Listing posted",
          `Your listing was saved, but this feed could not refresh. Pull to refresh or reopen Housing. ${refreshError instanceof Error ? refreshError.message : ""}`.trim()
        );
      }
    } catch (error) {
      Alert.alert("Post failed", error instanceof Error ? error.message : "Unable to post this listing.");
    } finally {
      listingSubmittingRef.current = false;
      setListingSubmitting(false);
    }
  }

  async function pickListingPhotos() {
    const currentImages = listingForm.images || [];
    const remaining = 4 - currentImages.length;
    if (remaining <= 0) {
      Alert.alert("Photo limit reached", "You can upload up to 4 photos for one post.");
      return;
    }
    try {
      const picked = await pickCompressedImages(remaining);
      if (picked.length) {
        setListingForm((current) => ({ ...current, images: [...(current.images || []), ...picked].slice(0, 4) }));
        setListingValidation((current) => {
          const next = { ...current };
          delete next.images;
          return next;
        });
      }
    } catch (error) {
      Alert.alert("Photos not added", error instanceof Error ? error.message : "Could not add photos.");
    }
  }

  function removeListingPhoto(index: number) {
    setListingForm((current) => ({ ...current, images: (current.images || []).filter((_image, imageIndex) => imageIndex !== index) }));
  }

  async function selectCategory(category: string) {
    setSelectedCategory(category);
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const posts = await getHousing(city, area, selectedNeed, category, selectedGender, selectedBudget, searchRadius, housingSearchCoordinates);
      if (housingRequestGenerationRef.current === requestGeneration) setVisiblePosts(posts);
    } catch (error) {
      Alert.alert("Room type", error instanceof Error ? error.message : "Unable to filter room type.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  async function selectGender(gender: string) {
    setSelectedGender(gender);
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const posts = await getHousing(city, area, selectedNeed, selectedCategory, gender, selectedBudget, searchRadius, housingSearchCoordinates);
      if (housingRequestGenerationRef.current === requestGeneration) setVisiblePosts(posts);
    } catch (error) {
      Alert.alert("Gender preference", error instanceof Error ? error.message : "Unable to filter by preference.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  async function selectBudget(budget: string) {
    setSelectedBudget(budget);
    const requestGeneration = ++housingRequestGenerationRef.current;
    setHousingSearchLoading(true);
    try {
      const posts = await getHousing(city, area, selectedNeed, selectedCategory, selectedGender, budget, searchRadius, housingSearchCoordinates);
      if (housingRequestGenerationRef.current === requestGeneration) setVisiblePosts(posts);
    } catch (error) {
      Alert.alert("Budget", error instanceof Error ? error.message : "Unable to filter by budget.");
    } finally {
      if (housingRequestGenerationRef.current === requestGeneration) setHousingSearchLoading(false);
    }
  }

  function renderChoiceGroup<K extends keyof MobileHousingPostInput>(
    field: K,
    options: Array<[MobileHousingPostInput[K] & string, string]>
  ) {
    return (
      <View style={styles.choiceRow}>
        {options.map(([value, label]) => (
          <TouchableOpacity
            key={value}
            style={[styles.choicePill, listingForm[field] === value && styles.choicePillActive]}
            onPress={() => updateListingForm(field, value as MobileHousingPostInput[K])}
          >
            <Text style={[styles.choiceText, listingForm[field] === value && styles.choiceTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    );
  }

  function listingFieldError(key: string) {
    return listingValidation[key] ? <Text style={styles.listingFieldError}>{listingValidation[key]}</Text> : null;
  }

  function renderListingField(
    label: string,
    child: React.ReactNode,
    options: { required?: boolean; hint?: string; errorKey?: string } = {},
  ) {
    return (
      <View style={styles.listingField}>
        <Text style={styles.listingFieldLabel}>
          {label}{options.required ? <Text style={styles.listingFieldRequired}> *</Text> : null}
        </Text>
        {options.hint ? <Text style={styles.listingFieldHint}>{options.hint}</Text> : null}
        {child}
        {options.errorKey ? listingFieldError(options.errorKey) : null}
      </View>
    );
  }

  function renderListingIntentChoices() {
    return (
      <View style={styles.listingIntentList}>
        {listingIntentChoices.map(({ value, title, description }) => {
          const localized = value === "need_place"
            ? { title: t("needPlace"), description: t("findRoomsHomes") }
            : value === "have_place"
              ? { title: t("havePlace"), description: t("listRoomProperty") }
              : { title: t("needRoommates"), description: t("findPeopleShare") };
          return (
          <TouchableOpacity
            key={value}
            style={[styles.listingIntentCard, listingIntent === value && styles.listingIntentCardActive]}
            onPress={() => updateListingIntent(value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: listingIntent === value }}
          >
            <View style={[styles.listingIntentRadio, listingIntent === value && styles.listingIntentRadioActive]}>
              {listingIntent === value ? <View style={styles.listingIntentRadioDot} /> : null}
            </View>
            <View style={styles.listingIntentCopy}>
              <Text style={[styles.listingIntentTitle, listingIntent === value && styles.listingIntentTitleActive]}>{localized.title}</Text>
              <Text style={styles.listingIntentDescription}>{localized.description}</Text>
            </View>
          </TouchableOpacity>
        ); })}
      </View>
    );
  }

  function renderFormSection(title: string, children: React.ReactNode) {
    return (
      <View style={styles.formSection}>
        <Text style={styles.formSectionTitle}>{title}</Text>
        {children}
      </View>
    );
  }

  function normalizeCityInput(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return discoveryLocation || data?.location.city || city || "";
    const known: Record<string, string> = {
      denver: "Denver, CO",
      aurora: "Aurora, CO",
      englewood: "Englewood, CO",
      littleton: "Littleton, CO",
      dayton: "Dayton, OH",
      chicago: "Chicago, IL",
      austin: "Austin, TX",
      dallas: "Dallas, TX"
    };
    return known[trimmed.toLowerCase()] || trimmed;
  }

  function searchSuggestionChips() {
    return searchSuggestions
      .map((value) => value.replace(/,\s*(USA|United States)$/i, "").trim())
      .filter((value) => value && value.length <= 48 && !/department|public works|network|stadium|urgent care|health center|convention center|airport|car rental|hertz|tavern|market|mural|city council|mayor|office|pavilion|city o' city|cuernavaca|comedy works|hilton|hotel|improper city/i.test(value))
      .slice(0, 6);
  }

  function runPostLoginTasks(userId: number, recovery?: Promise<void>) {
    // Let the modal close and the authenticated screen paint before any key
    // recovery work. InteractionManager also prevents the transition itself
    // from competing with crypto and bootstrap network updates.
    InteractionManager.runAfterInteractions(() => {
      setTimeout(() => {
        void load(false);
        void recovery?.catch(() => undefined);
      }, 250);
    });
  }

  function completeSocialLogin(user: BootstrapPayload["user"]) {
    if (!user) return;
    if (socialModalTimerRef.current) clearTimeout(socialModalTimerRef.current);
    socialModalTimerRef.current = null;
    pendingSocialContinuationRef.current = "";
    bootstrapGenerationRef.current += 1;
    setLoading(false);
    setData((current) => current ? { ...current, user, chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] } } : current);
    setSocialContinuation("");
    setSocialConsentAccepted(false);
    setSocialRecoveryEmailHint("");
    setShowSocialRecoveryEmail(false);
    setLoginOpen(false);
    setAuthMessage("");
    if (activeTab === "profile") setActiveTab("community");
    if (pendingListingAfterLogin) {
      setPendingListingAfterLogin(false);
      openListingFormForUser(user, selectedNeed || "need_place");
    }
    runPostLoginTasks(Number(user.id || 0));
  }

  function acceptSocialAuth(payload: MobileSocialAuthPayload) {
    if (payload.accountCreated) {
      void trackProductEvent("signup_completed", { source: "social_signup" });
    }
    if ((payload.phoneRequired || payload.consentOnly) && payload.continuationToken) {
      setSocialConsentOnly(payload.consentOnly === true);
      setSignupPhone("");
      setSocialConsentAccepted(false);
      pendingSocialContinuationRef.current = payload.continuationToken;
      setSocialContinuation("");
      setSocialRecoveryEmailHint("");
      setShowSocialRecoveryEmail(false);
      setLoginOpen(false);
      setAuthMessage("");
      if (socialModalTimerRef.current) clearTimeout(socialModalTimerRef.current);
      // iOS must finish dismissing the provider/login modal before another
      // native Modal is presented, otherwise the UI can retain a frozen
      // invisible backdrop. Android benefits from the same deterministic handoff.
      socialModalTimerRef.current = setTimeout(() => {
        const continuation = pendingSocialContinuationRef.current;
        pendingSocialContinuationRef.current = "";
        if (continuation) setSocialContinuation(continuation);
        socialModalTimerRef.current = null;
      }, Platform.OS === "ios" ? 450 : 120);
      return;
    }
    if (payload.token && payload.user) {
      completeSocialLogin(payload.user);
      return;
    }
    throw new Error("Social sign-in could not be completed.");
  }

  async function finishSocialProvider(provider: "google" | "apple", identityToken: string, name = "") {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthMessage(`Signing in with ${provider === "google" ? "Google" : "Apple"}...`);
    try {
      acceptSocialAuth(await withAuthTimeout(
        mobileSocialLogin(provider, identityToken, name, false),
        35000,
        `${provider === "google" ? "Google" : "Apple"} sign-in took too long. Please try again.`
      ));
    } catch (error) {
      if (provider === "google") handledGoogleResponseRef.current = "";
      setAuthMessage(error instanceof Error ? error.message : "Social sign-in failed. Please try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function startGoogleSignIn() {
    if (IS_EXPO_GO && Platform.OS !== "web") {
      setAuthMessage("Google sign-in cannot run inside Expo Go. Install the FairFares development build, start Metro with npm run start:dev, and try again there.");
      return;
    }
    if (!GOOGLE_AUTH_CONFIGURED) {
      setAuthMessage("Google sign-in is not configured for this build yet.");
      return;
    }
    setAuthMessage("");
    if (Platform.OS === "android") {
      try {
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const response = await GoogleSignin.signIn();
        if (!isSuccessResponse(response)) return;
        if (!response.data.idToken) {
          setAuthMessage("Google did not return a secure identity token. Please try again.");
          return;
        }
        await finishSocialProvider("google", response.data.idToken, response.data.user.name || "");
      } catch (error) {
        setAuthMessage(error instanceof Error ? error.message : "Google sign-in failed. Please try again.");
      }
      return;
    }
    await promptGoogleSignIn();
  }

  function withAuthTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms);
      promise.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); }
      );
    });
  }

  async function startAppleSignIn() {
    if (authBusy) return;
    setAuthMessage("");
    try {
      const credential = await withAuthTimeout(
        AppleAuthentication.signInAsync({
          requestedScopes: [
            AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
            AppleAuthentication.AppleAuthenticationScope.EMAIL
          ]
        }),
        60000,
        "Sign in with Apple did not respond. Please close the sheet and try again."
      );
      if (!credential.identityToken) throw new Error("Apple did not return a secure identity token.");
      const name = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(" ");
      await finishSocialProvider("apple", credential.identityToken, name);
    } catch (error) {
      if ((error as { code?: string })?.code === "ERR_REQUEST_CANCELED") return;
      setAuthMessage(error instanceof Error ? error.message : "Apple sign-in failed. Please try again.");
    }
  }

  async function saveSocialPhone() {
    if (authBusy || !socialContinuation) return;
    if (!socialConsentAccepted) {
      setAuthMessage("Agree to the Terms, Community Guidelines, and acknowledge the Privacy Policy to continue.");
      return;
    }
    const nationalPhone = signupPhone.replace(/\D/g, "").replace(/^0+/, "");
    const e164Phone = `${signupCallingCode}${nationalPhone}`;
    if (!socialConsentOnly && !/^\+[1-9]\d{7,14}$/.test(e164Phone)) {
      setAuthMessage("Choose your country code and enter a valid mobile number.");
      return;
    }
    setAuthBusy(true);
    setAuthMessage(socialConsentOnly ? "Saving your agreement..." : "Saving phone number...");
    try {
      const payload = await completeSocialPhone(socialContinuation, nationalPhone, signupCallingCode, socialConsentAccepted, socialConsentOnly);
      completeSocialLogin(payload.user);
    } catch (error) {
      const recovery = (error as Error & { fairFaresPayload?: { recoveryEmailHint?: string } })?.fairFaresPayload;
      setSocialRecoveryEmailHint(String(recovery?.recoveryEmailHint || ""));
      setShowSocialRecoveryEmail(false);
      setAuthMessage(error instanceof Error ? error.message : "Could not save the phone number.");
    } finally {
      setAuthBusy(false);
    }
  }

  function showEmailActivation(message: string) {
    Alert.alert(language === "te" ? "మీ ఇమెయిల్‌ను వెరిఫై చేయండి" : "Verify your email", message);
  }

  async function submitLogin() {
    if (authBusy) return;
    setAuthMessage("");
    if (!identifier.trim() || !password) {
      setAuthMessage("Enter your email/phone and password.");
      return;
    }
    setAuthBusy(true);
    setAuthMessage("Signing in...");
    try {
      const payload = await mobileLogin(identifier, password);
      const authenticatedPassword = password;
      // Start recovery before mounting authenticated Chitthi. Messenger waits
      // on this promise and cannot create a competing temporary device key.
      // Registration is a background readiness task, not part of the login
      // transition. The delay is especially important in Expo Go, where the
      // native PBKDF worker is intentionally unavailable.
      const chatRecovery = beginChatIdentityRecovery(Number(payload.user?.id || 0), authenticatedPassword, 1_500);
      bootstrapGenerationRef.current += 1;
      setLoading(false);
      setData((current) => current ? { ...current, user: payload.user, chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] } } : current);
      setAuthMessage("Login successful.");
      setLoginOpen(false);
      setIdentifier("");
      setPassword("");
      if (activeTab === "profile") setActiveTab("community");
      if (pendingListingAfterLogin) {
        setPendingListingAfterLogin(false);
        openListingFormForUser(payload.user, selectedNeed || "need_place");
      }
      // Authentication is complete at this point. Refreshing the dashboard and
      // preparing Chitthi encryption must not keep the login modal blocked.
      runPostLoginTasks(Number(payload.user?.id || 0), chatRecovery);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Login failed. Please try again.";
      setAuthMessage(message);
      if ((error as { fairFaresPayload?: { activationRequired?: boolean } } | null)?.fairFaresPayload?.activationRequired === true) {
        showEmailActivation(message);
      }
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitSignup() {
    if (authBusy) return;
    setAuthMessage("");
    setSignupRetryAfterSeconds(null);
    setSignupPendingMessage("");
    const cleanName = signupName.trim().replace(/\s+/g, " ");
    const cleanEmail = identifier.trim().toLowerCase();
    const nationalPhone = signupPhone.replace(/\D/g, "").replace(/^0+/, "");
    const callingCodeDigits = signupCallingCode.replace(/\D/g, "");
    const e164Phone = `+${callingCodeDigits}${nationalPhone}`;
    if (cleanName.length < 2) {
      setAuthMessage("Enter your full name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setAuthMessage("Enter a valid email address.");
      return;
    }
    if (!/^\+[1-9]\d{7,14}$/.test(e164Phone)) {
      setAuthMessage("Choose your country code and enter a valid mobile number.");
      return;
    }
    if (password.length < 8) {
      setAuthMessage("Create a password with at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setAuthMessage("Passwords do not match. Enter the same password in both fields.");
      return;
    }
    if (!signupConsentAccepted) {
      setAuthMessage("You must agree to the Terms of Service and Community Guidelines and acknowledge the Privacy Policy.");
      return;
    }
    setAuthBusy(true);
    setAuthMessage("Creating account...");
    try {
      const payload = await mobileSignup(cleanName, cleanEmail, nationalPhone, password, signupCallingCode, signupConsentAccepted, signupCompany.trim());
      void trackProductEvent("signup_completed", { source: "email_signup" });
      const authenticatedPassword = password;
      const message = payload.message || "Open the verification link in your email, then sign in.";
      setAuthMessage(message);
      setSignupName("");
      setSignupPhone("");
      setIdentifier(payload.activationRequired ? cleanEmail : "");
      setPassword("");
      setConfirmPassword("");
      setSignupConsentAccepted(false);
      if (payload.activationRequired) {
        setAuthMode("login");
        showEmailActivation(message);
      }
      if (!payload.activationRequired && payload.token) {
        const chatRecovery = beginChatIdentityRecovery(Number(payload.user?.id || 0), authenticatedPassword, 1_500);
        if (payload.user) {
          bootstrapGenerationRef.current += 1;
          setLoading(false);
          setData((current) => current ? { ...current, user: payload.user || null, chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] } } : current);
        }
        setLoginOpen(false);
        if (activeTab === "profile") setActiveTab("community");
        if (pendingListingAfterLogin) {
          setPendingListingAfterLogin(false);
          openListingFormForUser(payload.user || data?.user || null, selectedNeed || "need_place");
        }
        runPostLoginTasks(Number(payload.user?.id || 0), chatRecovery);
      }
    } catch (error) {
      const payload = (error as Error & { fairFaresPayload?: { activationPending?: boolean; retryAfterSeconds?: number } })?.fairFaresPayload;
      if (payload?.activationPending && Number(payload.retryAfterSeconds) > 0) {
        setSignupRetryAfterSeconds(Math.ceil(Number(payload.retryAfterSeconds)));
        setSignupPendingMessage((error as Error).message);
        setAuthMessage("");
      } else {
        setSignupPendingMessage("");
        setAuthMessage(error instanceof Error ? error.message : "Signup failed. Please try again.");
      }
    } finally {
      setAuthBusy(false);
    }
  }

  async function logoutProfile() {
    if (authBusy) return;
    setAuthBusy(true);
    // Cancel all account-scoped crypto/network work before the global auth
    // token can be cleared or replaced by another account.
    invalidateChatIdentityRecovery();
    bootstrapGenerationRef.current += 1;
    setLoading(false);
    // Reset account-scoped UI immediately. Network cleanup must not leave the
    // old Profile screen mounted or permit a second login while logout can
    // still clear the token.
    setData((current) => (current ? { ...current, user: null, chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] } } : current));
    setPendingPost(null);
    setPendingRide(null);
    setBottomTabsHidden(false);
    setActiveTab("community");
    try {
      await unregisterNotificationsForLogout();
      await mobileLogout();
      void load(false);
    } catch (error) {
      Alert.alert("Logout failed", error instanceof Error ? error.message : "Could not log out.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function continueProfileCompletion() {
    const user = data?.user;
    if (!user) return;
    const name = profileCompletionName.trim();
    const email = profileCompletionEmail.trim();
    const phone = profileCompletionPhone.trim();
    const selectedCharacter = characterAvatarChoice;
    if (!name || !email || !phone) {
      setProfileCompletionValidationError("Add your full name, email, and phone number to continue.");
      return;
    }
    if (!user.profilePhotoUrl?.trim() && !selectedCharacter) {
      setCharacterAvatarPickerOpen(true);
      setProfileCompletionValidationError("Choose a FairFares character to continue.");
      return;
    }
    if (user.consentPending && !profileConsentAccepted) {
      setProfileCompletionValidationError("Accept the FairFares policies to continue.");
      return;
    }
    setProfileCompletionValidationError("");
    if (profileConsentBusy) return;
    setProfileConsentBusy(true);
    let nextUser = user;
    try {
      if (name !== user.name || email !== user.email || phone !== user.phone) {
        const profile = await updateMobileProfile({ name, email, phone });
        if (profile.user) {
          nextUser = profile.user;
          updateLocalUser(profile.user);
        }
      }
      // New members see a useful starter character immediately. Save it with
      // the rest of the profile after they explicitly choose it.
      if (!nextUser.profilePhotoUrl?.trim()) {
        const avatarPayload = await updateDiceBearAvatar(selectedCharacter!);
        if (avatarPayload.user) {
          nextUser = avatarPayload.user;
          updateLocalUser(avatarPayload.user);
        }
      }
      if (nextUser.consentPending) {
        const payload = await acceptCurrentPolicies();
        if (payload.user) {
          nextUser = payload.user;
          updateLocalUser(payload.user);
        }
        setProfileConsentAccepted(false);
      }
      const stillIncomplete = !nextUser.profilePhotoUrl?.trim() || !nextUser.name?.trim() || !nextUser.email?.trim() || !nextUser.phone?.trim() || nextUser.consentPending;
      if (stillIncomplete) {
        setProfileCompletionValidationError("Complete every required item before continuing.");
        return;
      }
      setProfileCompletionOpen(false);
    } catch (error) {
      Alert.alert("Could not save your profile", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setProfileConsentBusy(false);
    }
  }

  function characterAvatarPreview(seed: string, backgroundColor: string) {
    return `/api/mobile/profile/avatar/preview?seed=${encodeURIComponent(seed)}&backgroundColor=${encodeURIComponent(backgroundColor)}`;
  }

  async function selectCharacterAvatar(seed: string, backgroundColor: string) {
    if (characterAvatarBusy) return;
    setCharacterAvatarBusy(true);
    try {
      const payload = await updateDiceBearAvatar({ seed, backgroundColor });
      if (payload.user) {
        updateLocalUser(payload.user);
        setProfileCompletionValidationError("");
        setCharacterAvatarChoice(null);
        setCharacterAvatarPickerOpen(false);
      }
    } catch (error) {
      Alert.alert("Character not saved", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setCharacterAvatarBusy(false);
    }
  }

  function updateLocalUser(user: BootstrapPayload["user"]) {
    if (!user) return;
    const userId = Number(user.id || 0);
    const profilePhotoUrl = user.profilePhotoUrl || "";
    setData((current) => current ? {
      ...current,
      user,
      housing: current.housing.map((post) => Number(post.posterUserId || 0) === userId
        ? { ...post, posterName: user.name, photoUrl: profilePhotoUrl }
        : post),
      testimonials: current.testimonials.map((testimonial) => Number(testimonial.userId || 0) === userId
        ? { ...testimonial, name: user.name, photoUrl: profilePhotoUrl }
        : testimonial),
      chat: {
        ...current.chat,
        conversations: current.chat.conversations.map((conversation) => Number(conversation.otherUserId || 0) === userId
          ? { ...conversation, otherName: user.name, otherPhotoUrl: profilePhotoUrl }
          : conversation),
      },
    } : current);
    // Replace any projections not already present in the local bootstrap
    // payload (including newly published testimonials and paginated chats)
    // with one authoritative post-save refresh. Starting a new generation
    // also prevents an older in-flight bootstrap from restoring stale fields.
    void load(false);
  }

  function changeTab(tab: TabKey) {
    setBottomTabsCompact(false);
    if (tab === "home" || tab === "housing") {
      setRideOwnerOpenToken(0);
      setRideOwnerReturnTab(null);
      setSelectedNeed("need_place");
    }
    setActiveTab(tab);
  }

  const messengerScreen = (
    <MessengerScreen
      key={`messenger-${Number(data?.user?.id || 0)}`}
      data={data}
      isVisible={activeTab === "messenger"}
      preferredSuggestionCity={chitthiSuggestionCity}
      pendingPost={pendingPost}
      pendingRide={pendingRide}
      onBookRide={(ride) => {
        setPendingRide(null);
        setPendingPost(null);
        setLinkedCarpoolRide(ride);
        setActiveTab("home");
      }}
      pendingGroupInvite={pendingGroupInvite}
      notificationConversationId={notificationConversationId}
      notificationMessageId={notificationMessageId}
      androidBackRequestToken={messengerBackRequestToken}
      onRequireLogin={() => setLoginOpen(true)}
      onRequireSignup={() => { setAuthMessage(""); setAuthMode("signup"); setLoginOpen(true); }}
      onClearPendingPost={() => setPendingPost(null)}
      onClearPendingRide={() => setPendingRide(null)}
      onClearPendingGroupInvite={() => setPendingGroupInvite("")}
      onClearNotificationConversation={() => {
        setNotificationConversationId("");
        setNotificationMessageId(0);
      }}
      onThreadModeChange={(active) => {
        messengerThreadActiveRef.current = active;
        if (activeTab === "messenger") setBottomTabsHidden(active);
      }}
      onMediaTransferActiveChange={setMessengerMediaTransferActive}
      onUnreadCountChange={(unreadCount) => setData((current) => current ? {
        ...current,
        chat: { ...current.chat, unreadCount },
        dashboard: { ...current.dashboard, messages: unreadCount }
      } : current)}
      onCardMessageSent={markCardMessageSent}
      onOpenCommunityPost={(postId) => {
        setLinkedCommunityPostId(postId);
        setBottomTabsHidden(false);
        setActiveTab("community");
      }}
    />
  );

  const blockStoreReview = Boolean(loading || launchVisible || loginOpen || signupCountryOpen ||
    socialContinuation || authBusy || contentLinkOpening || listingOpen || searchOpen || staffPickupOpen ||
    paymentUrl || paymentStatus || bottomTabsHidden || founderNoteOpen ||
    profileCompletionOpen || updatePolicy || characterAvatarPickerOpen);
  const selectedScreen = staffPickupOpen ? (
      <StaffPickupScreen onClose={() => setStaffPickupOpen(false)} />
    ) : activeTab === "messenger" ? (
      null
    ) : activeTab === "gas" ? (
      <GasStationsScreen
        onBack={() => {
          setGasPriceRefreshKey((value) => value + 1);
          setActiveTab("community");
        }}
      />
    ) : activeTab === "community" ? (
      <CommunityScreen
        onRideMessage={openRideMessage}
        blockStoreReview={blockStoreReview}
        appearance={effectiveColorScheme === "light" ? "light" : "dark"}
        user={data?.user || null}
        city={hasSearchedHousingLocation ? city : (discoveryLocation || data?.location.city || city)}
        testimonials={data?.testimonials || []}
        onRequireLogin={() => setLoginOpen(true)}
        onRequireSignup={() => { setAuthMessage(""); setAuthMode("signup"); setLoginOpen(true); }}
        onRequestGuestNotifications={() => { void enableGuestCommunityNotifications(); }}
        onOpenHousing={(postId = "") => {
          if (postId) {
            const openResolvedListing = (post: HousingPost) => {
              setVisiblePosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
              setHousingDetailReturnTab("community");
              setLinkedHousingPost(post);
              setActiveTab("housing");
            };
            const existing = visiblePosts.find((post) => post.id === postId);
            if (existing) {
              openResolvedListing(existing);
              return;
            }
            void getHousingListing(postId).then((post) => {
              if (!post) {
                Alert.alert("Listing unavailable", "This housing listing has expired or is no longer available.");
                return;
              }
              openResolvedListing(post);
            }).catch(() => Alert.alert("Listing unavailable", "This housing listing is no longer available."));
            return;
          }
          setSelectedNeed("need_place");
          setHousingWelcomeFocusKey((value) => value + 1);
          // The Ask Housing topic is a navigation shortcut, not a completed
          // housing search. Open the same discovery home as the Housing tab;
          // listing results appear only after the member searches.
          setActiveTab("home");
        }}
        onOpenRides={(target = "ride", rideId = "") => {
          // Ride-status notices (for example, “Your rider is at pickup”) are
          // timeline updates. They belong in the primary Activity tab, never
          // in the driver decision queue.
          if (target === "activity") {
            setRentalFocusKey(0);
            setRideOwnerOpenToken(0);
            setRideOwnerOpenTarget("workspace");
            setRideOwnerEditId("");
            setRideOwnerFocusId("");
            setRideOwnerReturnTab(null);
            setActiveTab("activity");
            return;
          }
          const opensFocusedActivity = target === "requests" || target === "listings";
          setRentalFocusKey(0);
          setRideOwnerOpenTarget(target === "listings" ? "listings" : opensFocusedActivity ? "requests" : "workspace");
          setRideOwnerEditId("");
          setRideOwnerFocusId(rideId);
          // Carpool is opened from Ask. Its modal back action must restore the
          // same Ask context instead of leaving the member on the marketplace.
          setRideOwnerReturnTab("community");
          setSelectedNeed(opensFocusedActivity ? "ride_offer" : "ride_need");
          if (opensFocusedActivity) setRideOwnerOpenToken((value) => value + 1);
          else setCarpoolFocusKey((value) => value + 1);
          setActiveTab("housing");
        }}
        onOpenRideSearch={(target) => {
          setRideSearchTarget(target);
          setRideOwnerReturnTab("community");
          setSelectedNeed("ride_need");
          setActiveTab("housing");
        }}
        onOpenRentalCars={() => {
          setCarpoolFocusKey(0);
          setSelectedService("cars");
          setSelectedNeed("rental_cars");
          setRentalFocusKey((value) => value + 1);
          setActiveTab("housing");
        }}
        onOpenRentalBooking={(bookingId, action = "manage") => {
          setRentalEditBookingId(bookingId);
          setRentalEditBookingAction(action);
          setSelectedService("cars");
          setActiveTab("services");
        }}
        onOpenGas={() => setActiveTab("gas")}
        gasPriceRefreshKey={gasPriceRefreshKey}
        onOpenCommunity={(communityId) => {
          setPendingPost(null);
          setPendingRide(null);
          setPendingGroupInvite(`community:${communityId}`);
          setActiveTab("messenger");
        }}
        onProfileUpdated={updateLocalUser}
        onOpenUserChat={(userId) => {
          void (async () => {
            try {
              const opened = await openChatWithPerson(userId);
              setData((current) => current ? { ...current, chat: { ...current.chat, conversations: [opened.conversation, ...current.chat.conversations.filter((item) => item.id !== opened.conversation.id)] } } : current);
              setPendingPost(null);
              setPendingRide(null);
              setNotificationConversationId(String(opened.conversation.id));
              setNotificationMessageId(0);
              setActiveTab("messenger");
            } catch (error) {
              Alert.alert("Chitthi unavailable", error instanceof Error ? error.message : "Could not open this connection.");
            }
          })();
        }}
        onBottomTabsHiddenChange={setBottomTabsHidden}
        onBottomTabsCompactChange={setBottomTabsCompact}
        bottomTabsCompact={bottomTabsCompact}
        initialPostId={linkedCommunityPostId}
        onInitialPostOpened={() => { setLinkedCommunityPostId(""); setContentLinkOpening(false); }}
        initialHousingMatchRequest={communityHousingMatchRequest}
        onInitialHousingMatchOpened={() => setCommunityHousingMatchRequest(null)}
      />
    ) : activeTab === "activity" ? (
      <DashboardScreen
        blockStoreReview={blockStoreReview}
        data={data}
        onReserveRide={() => {
          setRideOwnerOpenTarget("workspace");
          setRideOwnerEditId("");
          setRideOwnerReturnTab(null);
          setRideOwnerOpenToken(0);
          setActiveTab("housing");
          setSelectedNeed("ride_need");
        }}
        onRideMessage={openRideMessage}
        onOpenHousing={(postId = "") => {
          if (postId) {
            const openListing = (post: HousingPost) => {
              setVisiblePosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
              setHousingDetailReturnTab("activity");
              setLinkedHousingPost(post);
              setActiveTab("housing");
            };
            const existing = visiblePosts.find((post) => post.id === postId);
            if (existing) { openListing(existing); return; }
            void getHousingListing(postId).then((post) => post ? openListing(post) : Alert.alert("Listing unavailable", "This listing is no longer available."));
            return;
          }
          setRideOwnerOpenToken(0);
          setRideOwnerReturnTab(null);
          setSelectedNeed("need_place");
          setActiveTab("housing");
          setHousingWelcomeFocusKey((value) => value + 1);
        }}
        onEditHousing={openHousingListingEditor}
        onOpenServices={(bookingId = "") => {
          setRentalEditBookingId(bookingId);
          setRentalEditBookingAction("manage");
          setSelectedService("cars");
          setActiveTab("services");
        }}
        onOpenRideOwner={(target = "workspace", rideId = "") => {
          setRideOwnerOpenTarget(target);
          setRideOwnerEditId("");
          setRideOwnerFocusId(rideId);
          setRideOwnerReturnTab("activity");
          setSelectedNeed("ride_offer");
          setActiveTab("housing");
          setRideOwnerOpenToken((value) => value + 1);
        }}
        onRequireLogin={() => setLoginOpen(true)}
      />
    ) : activeTab === "profile" ? (
      <ProfileScreen
        key={`profile-${effectiveColorScheme}-${systemColorScheme || "unset"}`}
        data={data}
        onLogin={() => setLoginOpen(true)}
        onLogout={logoutProfile}
        onProfileUpdated={updateLocalUser}
        onOpenHousing={() => {
          setRideOwnerOpenToken(0);
          setRideOwnerReturnTab(null);
          setSelectedNeed("need_place");
          setActiveTab("housing");
          setHousingWelcomeFocusKey((value) => value + 1);
        }}
        onEditHousing={openHousingListingEditor}
        onOpenRide={(target = "workspace", rideId = "", edit = false) => {
          setRideOwnerOpenTarget(target);
          setRideOwnerEditId(edit ? rideId : "");
          setRideOwnerFocusId(edit ? "" : rideId);
          setRideOwnerReturnTab("profile");
          setSelectedNeed("ride_offer");
          setActiveTab("housing");
          setRideOwnerOpenToken((value) => value + 1);
        }}
        onOpenServices={(bookingId = "") => {
          setRentalEditBookingId(bookingId);
          setRentalEditBookingAction("manage");
          setSelectedService("cars");
          setActiveTab("services");
        }}
        getPushToken={() => pushTokenRef.current}
        onOpenMessenger={() => setActiveTab("messenger")}
        onOpenStaffPickup={() => setStaffPickupOpen(true)}
      />
    ) : activeTab === "services" ? (
      <ServicesScreen
        cars={cars}
        services={services}
        user={data?.user || null}
        selected={selectedService}
        onSelect={setSelectedService}
        onOpenHousing={() => {
          setRideOwnerOpenToken(0);
          setRideOwnerReturnTab(null);
          setSelectedNeed("need_place");
          setActiveTab("housing");
          setHousingWelcomeFocusKey((value) => value + 1);
        }}
        onOpenRide={() => {
          setRideOwnerOpenTarget("workspace");
          setRideOwnerEditId("");
          setRideOwnerReturnTab(null);
          setRideOwnerOpenToken(0);
          setSelectedNeed("ride_need");
          setActiveTab("housing");
        }}
        onOpenMessenger={() => setActiveTab("messenger")}
        onOpenActivity={() => setActiveTab("activity")}
        onOpenProfile={() => setActiveTab("profile")}
        onRequireLogin={() => setLoginOpen(true)}
        onBookCar={bookCar}
        editBookingId={rentalEditBookingId}
        editBookingAction={rentalEditBookingAction}
        onEditBookingOpened={() => { setRentalEditBookingId(""); setRentalEditBookingAction("manage"); }}
      />
    ) : activeTab === "housing" || activeTab === "home" ? (
      <HousingScreen
        key={`housing-${rentalFocusKey}`}
        data={data}
        posts={visiblePosts}
        cars={cars}
        selectedNeed={selectedNeed}
        selectedCategory={selectedCategory}
        selectedGender={selectedGender}
        selectedBudget={selectedBudget}
        selectedSort={selectedSort}
        onMessage={openMessage}
        onRideMessage={openRideMessage}
        sentPostIds={sentCardOwnerUserId === Number(data?.user?.id || 0) ? sentCardPostIds : []}
        sentRideIds={sentCardOwnerUserId === Number(data?.user?.id || 0) ? sentCardRideIds : []}
        onSendPostMessage={sendPostMessageInline}
        onOpenPostConversation={(post) => void openPostConversation(post)}
        onOpenMessenger={() => setActiveTab("messenger")}
        onNeedSelect={selectNeed}
        onAreaSelect={selectArea}
        onOpenSearch={() => {
          setSearchCity(city);
          setSearchArea(area);
          setSearchRadius(searchRadius);
          setSearchNeed(selectedNeed || "need_place");
          setSearchOpen(true);
        }}
        hasExactLocationSearch={hasSearchedHousingLocation}
        isSearchRefreshing={housingSearchLoading}
        discoveryLocation={discoveryLocation}
        showSearchResults={activeTab === "housing"}
        onCategorySelect={selectCategory}
        onGenderSelect={selectGender}
        onBudgetSelect={selectBudget}
        onSortSelect={setSelectedSort}
        onPostNeed={postNeed}
        onRequireLogin={() => setLoginOpen(true)}
        onBookCar={bookCar}
        onBottomTabsHiddenChange={setBottomTabsHidden}
        onBottomTabsCompactChange={setBottomTabsCompact}
        focusWelcomeKey={housingWelcomeFocusKey}
        focusListingResultsKey={housingResultsFocusKey}
        carpoolFocusKey={carpoolFocusKey}
        rentalFocusKey={rentalFocusKey}
        rideOwnerOpenToken={rideOwnerOpenToken}
        rideOwnerOpenTarget={rideOwnerOpenTarget}
        rideOwnerEditId={rideOwnerEditId}
        rideOwnerFocusId={rideOwnerFocusId}
        linkedHousingPost={linkedHousingPost}
        linkedCarpoolRide={linkedCarpoolRide}
        rideSearchTarget={rideSearchTarget}
        onLinkedHousingPostOpened={() => setLinkedHousingPost(null)}
        onHousingDetailClosed={() => {
          if (housingDetailReturnTab) setActiveTab(housingDetailReturnTab);
          setHousingDetailReturnTab(null);
        }}
        onManageHousingListing={editHousingListing}
        onGoHome={() => setActiveTab("home")}
        onOpenAskCommunity={() => setActiveTab("community")}
        onLinkedCarpoolRideOpened={() => setLinkedCarpoolRide(null)}
        onRideSearchTargetOpened={() => setRideSearchTarget(null)}
        onRideOwnerClosed={() => {
          if (rideOwnerReturnTab) setActiveTab(rideOwnerReturnTab);
          setRideOwnerOpenTarget("workspace");
          setRideOwnerOpenToken(0);
          setRideOwnerEditId("");
          setRideOwnerFocusId("");
          setRideOwnerReturnTab(null);
        }}
      />
    ) : (
      <HousingScreen
        key={`housing-fallback-${rentalFocusKey}`}
        data={data}
        posts={visiblePosts}
        cars={cars}
        selectedNeed={selectedNeed}
        selectedCategory={selectedCategory}
        selectedGender={selectedGender}
        selectedBudget={selectedBudget}
        selectedSort={selectedSort}
        onMessage={openMessage}
        onRideMessage={openRideMessage}
        sentPostIds={sentCardOwnerUserId === Number(data?.user?.id || 0) ? sentCardPostIds : []}
        sentRideIds={sentCardOwnerUserId === Number(data?.user?.id || 0) ? sentCardRideIds : []}
        onSendPostMessage={sendPostMessageInline}
        onOpenPostConversation={(post) => void openPostConversation(post)}
        onOpenMessenger={() => setActiveTab("messenger")}
        onNeedSelect={selectNeed}
        onAreaSelect={selectArea}
        onOpenSearch={() => {
          setSearchCity(city);
          setSearchArea(area);
          setSearchRadius(searchRadius);
          setSearchNeed(selectedNeed || "need_place");
          setSearchOpen(true);
        }}
        hasExactLocationSearch={hasSearchedHousingLocation}
        isSearchRefreshing={housingSearchLoading}
        discoveryLocation={discoveryLocation}
        showSearchResults={activeTab === "housing"}
        onCategorySelect={selectCategory}
        onGenderSelect={selectGender}
        onBudgetSelect={selectBudget}
        onSortSelect={setSelectedSort}
        onPostNeed={postNeed}
        onRequireLogin={() => setLoginOpen(true)}
        onBookCar={bookCar}
        onBottomTabsHiddenChange={setBottomTabsHidden}
        onBottomTabsCompactChange={setBottomTabsCompact}
        focusWelcomeKey={housingWelcomeFocusKey}
        focusListingResultsKey={housingResultsFocusKey}
        carpoolFocusKey={carpoolFocusKey}
        rentalFocusKey={rentalFocusKey}
        rideOwnerOpenToken={rideOwnerOpenToken}
        rideOwnerOpenTarget={rideOwnerOpenTarget}
        rideOwnerEditId={rideOwnerEditId}
        rideOwnerFocusId={rideOwnerFocusId}
        linkedHousingPost={linkedHousingPost}
        linkedCarpoolRide={linkedCarpoolRide}
        rideSearchTarget={rideSearchTarget}
        onLinkedHousingPostOpened={() => setLinkedHousingPost(null)}
        onHousingDetailClosed={() => {
          if (housingDetailReturnTab) setActiveTab(housingDetailReturnTab);
          setHousingDetailReturnTab(null);
        }}
        onManageHousingListing={editHousingListing}
        onGoHome={() => setActiveTab("home")}
        onOpenAskCommunity={() => setActiveTab("community")}
        onLinkedCarpoolRideOpened={() => setLinkedCarpoolRide(null)}
        onRideSearchTargetOpened={() => setRideSearchTarget(null)}
        onRideOwnerClosed={() => {
          if (rideOwnerReturnTab) setActiveTab(rideOwnerReturnTab);
          setRideOwnerOpenTarget("workspace");
          setRideOwnerOpenToken(0);
          setRideOwnerEditId("");
          setRideOwnerFocusId("");
          setRideOwnerReturnTab(null);
        }}
      />
    );
  const screenContent = (
    <>
      {activeTab === "messenger" ? null : selectedScreen}
      {(activeTab === "messenger" || messengerMediaTransferActive) ? (
        <View key="retained-messenger" style={activeTab === "messenger" ? styles.retainedMessengerVisible : styles.retainedMessengerHidden}>
          {messengerScreen}
        </View>
      ) : null}
    </>
  );
  const screen = (
    <React.Suspense fallback={(
      <View style={styles.lazyScreenFallback}>
        <ActivityIndicator size="large" color={theme.colors.brand} />
      </View>
    )}>
      {__DEV__ ? <React.Profiler
        id={`screen-${activeTab}`}
        onRender={(id, phase, actualDuration, baseDuration) => {
          if (actualDuration >= 50) logDevelopmentPerformance("slow-react-commit", {
            screen: id,
            phase,
            actualMs: Math.round(actualDuration),
            baseMs: Math.round(baseDuration),
          }, actualDuration >= 250);
        }}
      >
        {screenContent}
      </React.Profiler> : screenContent}
    </React.Suspense>
  );

  const marketplaceFullBleedTop = (activeTab === "housing" || activeTab === "home")
    && selectedNeed !== "rental_cars"
    && !bottomTabsHidden
    && !pendingPost
    && !pendingRide
    && !loginOpen
    && !signupCountryOpen
    && !listingOpen
    && !searchOpen
    && !staffPickupOpen
    && !paymentUrl
    && !paymentStatus;
  // Keep Ask visually full-bleed while scrolling, but let the screen itself
  // provide its resting safe-area padding. Otherwise SafeAreaView leaves a
  // stationary black band above the moving feed.
  const communityFullBleedTop = activeTab === "community" && !bottomTabsHidden;
  const fullBleedTop = marketplaceFullBleedTop || communityFullBleedTop || (activeTab === "messenger" && bottomTabsHidden);

  const searchRightEdgeBackResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponderCapture: (_event, gesture) => {
      const horizontalSwipe = Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25;
      return gesture.x0 >= viewportWidth - 34 && horizontalSwipe;
    },
    onPanResponderRelease: (_event, gesture) => {
      const horizontalSwipe = Math.abs(gesture.dx) > 42 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.15;
      if (horizontalSwipe) setSearchOpen(false);
    },
    onPanResponderTerminationRequest: () => true
  }), [viewportWidth]);

  return (
    <NearbyRelayProvider user={data?.user || null}>
    <SafeAreaView
      style={[styles.safe, { backgroundColor: effectiveColorScheme === "light" ? "#f3f4f6" : activeTab === "community" ? "#050706" : "#101010" }, activeTab === "messenger" && (effectiveColorScheme === "light" ? styles.chittiSafeLight : styles.chittiSafe), activeTab === "messenger" && bottomTabsHidden && styles.chittiThreadSafe, launchVisible && { backgroundColor: "#020817" }]}
      edges={fullBleedTop ? ["right", "left"] : ["top", "right", "left"]}
    >
      {activeTab === "messenger" && !bottomTabsHidden && effectiveColorScheme !== "light" ? (
        <LinearGradient
          pointerEvents="none"
          colors={["#292929", "#171717", "#000000"]}
          locations={[0, 0.48, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={[styles.chittiStatusGradient, { height: safeAreaInsets.top }]}
        />
      ) : null}
      <StatusBar
        style={launchVisible ? "light" : activeTab === "messenger" && bottomTabsHidden ? "dark" : effectiveColorScheme === "light" ? "dark" : "light"}
        backgroundColor={launchVisible ? "#020817" : marketplaceFullBleedTop ? "#dff3ff" : activeTab === "messenger" ? (bottomTabsHidden ? "#C4D9CE" : effectiveColorScheme === "light" ? "#f3f4f6" : "#292929") : effectiveColorScheme === "light" ? "#f3f4f6" : activeTab === "community" ? "#050706" : "#101010"}
        translucent
      />
      <CriticalBrandAssetPreloader />
      <Animated.View style={[styles.appContent, { opacity: contentOpacity }]}>
        {loading ? (
          <View style={styles.loader}>
            <ActivityIndicator color={theme.colors.text} />
            <Text style={styles.loaderText}>Loading FairFares</Text>
          </View>
        ) : screen}
        {contentLinkOpening && !loading ? (
          <View style={styles.contentLinkOpeningOverlay} pointerEvents="auto">
            <View style={styles.contentLinkOpeningCard}>
              <ActivityIndicator color={theme.colors.brand} />
              <Text style={styles.contentLinkOpeningText}>Opening shared link…</Text>
            </View>
          </View>
        ) : null}
        <BottomTabs
          key={`tabs-${effectiveColorScheme}-${systemColorScheme || "unset"}`}
          active={activeTab}
          unreadCount={data?.chat.unreadCount || 0}
          user={data?.user || null}
          appearance={effectiveColorScheme === "light" ? "light" : "dark"}
          onChange={changeTab}
          hidden={staffPickupOpen || bottomTabsHidden || (activeTab === "messenger" && Boolean(pendingPost || pendingRide))}
          compact={bottomTabsCompact}
        />
      </Animated.View>
      {launchVisible ? (
        <Animated.View pointerEvents="none" style={styles.launchOverlay}>
          <Image
            source={require("./assets/launch-cityscape-v2.jpg")}
            style={styles.launchBackdrop}
            resizeMode="cover"
          />
          <View style={styles.launchBackdropShade} />
          <Animated.View
            style={[
              styles.launchBrand,
              wideLaunchLayout ? styles.launchBrandWide : styles.launchBrandPortrait,
              { transform: [{ scale: launchScale }] }
            ]}
          >
            <View style={styles.launchLogoFrame}>
              <Image source={require("./assets/fairfares-logo-mobile.png")} style={styles.launchLogo} resizeMode="contain" />
            </View>
            <View style={styles.launchTaglineGroup}>
              <Animated.Text
                style={[
                  styles.launchPromise,
                  { opacity: launchPromiseOpacity, transform: [{ translateY: launchPromiseOffset }] }
                ]}
              >
                Your Personal Mobility Partner
              </Animated.Text>
              <Text style={styles.launchTagline}>Stay · Ride · Rent · Explore</Text>
            </View>
          </Animated.View>
          <View style={[styles.launchCarStage, wideLaunchLayout ? styles.launchCarStageWide : styles.launchCarStagePortrait]}>
            <View style={styles.launchCarGlow} />
            <Animated.Image
              source={require("./assets/launch-car-mobile.png")}
              resizeMode="contain"
              style={[
                styles.launchCar,
                {
                  opacity: launchCarOpacity,
                  transform: [{ translateY: launchCarOffset }, { scale: launchCarScale }]
                }
              ]}
            />
          </View>
          {languageReady ? <View style={[styles.launchRoadOffer, wideLaunchLayout && styles.launchRoadOfferWide]}>
            <Text style={[styles.launchRoadOfferLead, language === "te" && styles.rentalPromoTeluguLead]} numberOfLines={1} adjustsFontSizeToFit>{t("rentalPromoLead")}</Text>
            <Text style={[styles.launchRoadOfferEarn, language === "te" && styles.rentalPromoTeluguEnd]} numberOfLines={1} adjustsFontSizeToFit>{t("rentalPromoEnd")}</Text>
          </View> : null}
          <ActivityIndicator style={styles.launchSpinner} color={theme.colors.blue} size="small" />
        </Animated.View>
      ) : null}
      <Modal
        visible={founderNoteOpen}
        transparent
        animationType="fade"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={dismissFounderNote}
      >
        <View style={styles.founderNoteBackdrop}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={dismissFounderNote} accessibilityLabel="Close founder's note" />
          <BlurView intensity={62} tint={effectiveColorScheme === "light" ? "light" : "dark"} style={[styles.founderNoteGlass, Platform.OS === "android" && styles.founderNoteGlassAndroid]}>
            {Platform.OS === "android" ? <View style={styles.founderNoteAndroidTint} pointerEvents="none" /> : null}
            <View style={styles.founderNoteGlow} pointerEvents="none" />
            <ScrollView contentContainerStyle={styles.founderNoteContent} showsVerticalScrollIndicator={false} bounces={false}>
            <View style={styles.founderNoteHeader}>
              <View style={styles.founderNoteMark}><Text style={styles.founderNoteMarkText}>F</Text></View>
              <View style={styles.founderNoteHeadingCopy}>
                <Text style={styles.founderNoteEyebrow}>A NOTE FROM THE FOUNDER</Text>
                <Text style={styles.founderNoteTitle}>Help the right people find you</Text>
              </View>
              <TouchableOpacity style={styles.founderNoteClose} onPress={dismissFounderNote} accessibilityRole="button" accessibilityLabel="Close founder's note">
                <Text style={styles.founderNoteCloseText}>×</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.founderNoteBody}>To increase your chances of matching, list exactly what you need:</Text>
            <View style={styles.founderNoteLinks}>
              <View style={styles.founderNoteRow}>
                <Text style={styles.founderNoteRowCopy}>I need accommodation</Text>
                <Text style={styles.founderNoteArrow}>→</Text>
                <TouchableOpacity onPress={() => followFounderNoteLink("need_place")} accessibilityRole="link" accessibilityLabel="Create an I need a place listing">
                  <Text style={styles.founderNoteLink}>I need a place</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.founderNoteRow}>
                <Text style={styles.founderNoteRowCopy}>I have a place and need a roommate</Text>
                <Text style={styles.founderNoteArrow}>→</Text>
                <TouchableOpacity onPress={() => followFounderNoteLink("need_roommates")} accessibilityRole="link" accessibilityLabel="Create an I need a roommate listing">
                  <Text style={styles.founderNoteLink}>I need a roommate</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.founderNoteRow}>
                <Text style={styles.founderNoteRowCopy}>I have a property for rent</Text>
                <Text style={styles.founderNoteArrow}>→</Text>
                <TouchableOpacity onPress={() => followFounderNoteLink("have_place")} accessibilityRole="link" accessibilityLabel="Create an I have a place listing">
                  <Text style={styles.founderNoteLink}>I have a place</Text>
                </TouchableOpacity>
              </View>
            </View>
            <Text style={styles.founderNoteFootnote}>Choose one to start your listing.</Text>
            </ScrollView>
          </BlurView>
        </View>
      </Modal>
      <Modal
        visible={Boolean(updatePolicy)}
        transparent
        animationType="fade"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={() => { if (!updatePolicy?.required) void dismissRecommendedUpdate(); }}
      >
        <View style={styles.updateBackdrop}>
          <View style={styles.updateCard} accessibilityRole="alert">
            <View style={styles.updateIcon}><Text style={styles.updateIconText}>↑</Text></View>
            <Text style={styles.updateEyebrow}>{updatePolicy?.required ? "UPDATE REQUIRED" : "UPDATE AVAILABLE"}</Text>
            <Text style={styles.updateTitle}>A newer FairFares is ready</Text>
            <Text style={styles.updateBody}>{updatePolicy?.message || "Update for the latest fixes and improvements."}</Text>
            <Text style={styles.updateVersion}>Version {updatePolicy?.latestVersion}</Text>
            <TouchableOpacity style={styles.updatePrimary} accessibilityRole="button" onPress={() => void openStoreUpdate()}>
              <Text style={styles.updatePrimaryText}>Update now</Text>
            </TouchableOpacity>
            {!updatePolicy?.required ? (
              <TouchableOpacity style={styles.updateLater} accessibilityRole="button" onPress={() => void dismissRecommendedUpdate()}>
                <Text style={styles.updateLaterText}>Later</Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.updateRequiredNote}>This version is no longer supported.</Text>
            )}
          </View>
        </View>
      </Modal>
      <Modal visible={loginOpen} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => setLoginOpen(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <ScrollView
            style={styles.authModalScroll}
            contentContainerStyle={styles.authModalCard}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.authHeader}>
              <Image source={appAssets.appIcon} style={styles.authBrandLogo} resizeMode="contain" />
              <View style={styles.authHeaderCopy}>
                <Text style={styles.authTitle}>{authMode === "login" ? "Welcome back" : "Join FairFares"}</Text>
                <Text style={styles.authEyebrow}>{authMode === "login" ? "CONTINUE TO YOUR COMMUNITY" : "YOUR LOCAL COMMUNITY, IN ONE PLACE"}</Text>
              </View>
              <TouchableOpacity style={styles.authClose} onPress={() => setLoginOpen(false)} accessibilityRole="button" accessibilityLabel="Close sign up">
                <Text style={styles.authCloseText}>×</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.authIntro}>
              {authMode === "login"
                ? "Sign in to message people, join groups, and manage your listings."
                : "Create an account to post, reply, join groups, and message securely."}
            </Text>
            <View style={styles.authModeTabs} accessibilityRole="tablist">
              {(["login", "signup"] as const).map((mode) => (
                <TouchableOpacity
                  key={mode}
                  style={[styles.authModeTab, authMode === mode && styles.authModeTabActive]}
                  onPress={() => { setAuthMessage(""); setAuthMode(mode); }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: authMode === mode }}
                >
                  <Text style={[styles.authModeTabText, authMode === mode && styles.authModeTabTextActive]}>{mode === "login" ? "Log in" : "Sign up"}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.socialAuthStack}>
              {Platform.OS === "ios" ? (
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                  buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE_OUTLINE}
                  cornerRadius={13}
                  style={styles.appleAuthButton}
                  onPress={() => void startAppleSignIn()}
                />
              ) : null}
              <TouchableOpacity
                style={[styles.googleAuthButton, authBusy && styles.disabledButton]}
                onPress={() => void startGoogleSignIn()}
                disabled={authBusy}
                accessibilityRole="button"
                accessibilityLabel="Continue with Google"
              >
                <View style={styles.googleMark}><Text style={styles.googleMarkText}>G</Text></View>
                <Text style={styles.googleAuthButtonText}>Continue with Google</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.authDivider}>
              <View style={styles.authDividerLine} />
              <Text style={styles.authDividerText}>or use email and password</Text>
              <View style={styles.authDividerLine} />
            </View>
            {authMode === "signup" ? (
              <TextInput
                value={signupName}
                onChangeText={setSignupName}
                placeholder="Full name"
                placeholderTextColor={theme.colors.muted}
                autoCapitalize="words"
                autoComplete="name"
                accessibilityLabel="Full name"
                style={[styles.input, styles.authInput]}
              />
            ) : null}
            {authMode === "signup" ? <TextInput accessibilityLabel="Company or school" value={signupCompany} onChangeText={setSignupCompany} placeholder="Company or school (optional)" placeholderTextColor={theme.colors.muted} style={[styles.input, styles.authInput]} /> : null}
            <TextInput
              value={identifier}
              onChangeText={setIdentifier}
              placeholder={authMode === "login" ? "Email or phone" : "Email"}
              placeholderTextColor={theme.colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={authMode === "signup" ? "email-address" : "default"}
              autoComplete={authMode === "signup" ? "email" : "username"}
              accessibilityLabel={authMode === "login" ? "Email or phone" : "Email address"}
              style={[styles.input, styles.authInput]}
            />
            {authMode === "signup" ? (
              <>
                <View style={styles.signupPhoneRow}>
                  <TouchableOpacity
                    style={styles.signupCallingCode}
                    onPress={() => setSignupCountryOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel={`Country calling code ${signupCallingCode}`}
                  >
                    <Text style={styles.signupCallingCodeText}>{signupCallingCode}</Text>
                    <Text style={styles.signupCallingCodeChevron}>⌄</Text>
                  </TouchableOpacity>
                  <TextInput
                    value={signupPhone}
                    onChangeText={setSignupPhone}
                    placeholder="Mobile number"
                    placeholderTextColor={theme.colors.muted}
                    keyboardType="phone-pad"
                    autoComplete="tel-national"
                    accessibilityLabel="Mobile number without country code"
                    style={[styles.input, styles.authInput, styles.signupPhoneInput]}
                  />
                </View>
                <Text style={styles.authHint}>Private and saved securely with your country code.</Text>
              </>
            ) : null}
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="Password"
              placeholderTextColor={theme.colors.muted}
              secureTextEntry
              autoComplete={authMode === "login" ? "current-password" : "new-password"}
              returnKeyType={authMode === "login" ? "done" : "next"}
              onSubmitEditing={() => {
                if (authMode === "login") void submitLogin();
              }}
              accessibilityLabel="Password"
              style={[styles.input, styles.authInput]}
            />
            {authMode === "signup" ? <TextInput
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Confirm password"
              placeholderTextColor={theme.colors.muted}
              secureTextEntry
              autoComplete="new-password"
              returnKeyType="done"
              accessibilityLabel="Confirm password"
              style={[styles.input, styles.authInput]}
            /> : null}
            {authMode === "signup" ? <Text style={styles.authHint}>Use 8+ characters. Activate your account from the email we send.</Text> : null}
            {authMode === "signup" ? (
              <View style={styles.signupConsentRow}>
                <TouchableOpacity
                  style={[styles.signupConsentBox, signupConsentAccepted && styles.signupConsentBoxChecked]}
                  onPress={() => setSignupConsentAccepted((accepted) => !accepted)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: signupConsentAccepted }}
                  accessibilityLabel="Agree to Terms of Service and Community Guidelines and acknowledge Privacy Policy"
                >
                  <Text style={styles.signupConsentCheck}>{signupConsentAccepted ? "✓" : ""}</Text>
                </TouchableOpacity>
                <Text style={styles.signupConsentText}>
                  I agree to the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/terms")}>Terms of Service</Text> and <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/community-guidelines")}>Community Guidelines</Text> and acknowledge the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/privacy")}>Privacy Policy</Text>.
                </Text>
              </View>
            ) : null}
            {authMessage || signupRetryAfterSeconds !== null ? <Text style={styles.authMessage}>{signupRetryAfterSeconds !== null ? `${signupPendingMessage} Try again in ${Math.max(1, Math.ceil(signupRetryAfterSeconds / 60))} minute${Math.ceil(signupRetryAfterSeconds / 60) === 1 ? "" : "s"}.` : authMessage}</Text> : null}
            <TouchableOpacity
              style={[styles.primaryButton, styles.authPrimaryButton, authBusy && styles.disabledButton]}
              onPress={authMode === "login" ? submitLogin : submitSignup}
              disabled={authBusy}
              accessibilityRole="button"
              accessibilityLabel={authMode === "login" ? "Log in" : "Create account"}
            >
              <View style={styles.buttonLoadingContent}>{authBusy ? <ActivityIndicator size="small" color="#fff" /> : null}<Text style={styles.primaryButtonText}>
                {authBusy ? (authMode === "login" ? "Signing in…" : "Creating…") : authMode === "login" ? "Login" : "Sign up"}
              </Text></View>
            </TouchableOpacity>
            {authMode === "login" ? (
              <TouchableOpacity style={styles.secondaryButton} onPress={() => void Linking.openURL("https://www.fairfare.space/forgot-password")}>
                <Text style={styles.secondaryButtonText}>Forgot password? Recover account</Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        visible={Boolean(socialContinuation)}
        transparent
        animationType="fade"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={() => {
          if (socialModalTimerRef.current) clearTimeout(socialModalTimerRef.current);
          socialModalTimerRef.current = null;
          pendingSocialContinuationRef.current = "";
          setSocialContinuation("");
          setSocialConsentAccepted(false);
          setSocialRecoveryEmailHint("");
          setShowSocialRecoveryEmail(false);
          setAuthMessage("");
        }}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <ScrollView
            style={styles.authModalScroll}
            contentContainerStyle={styles.socialPhoneCard}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            showsVerticalScrollIndicator={false}
          >
            {socialConsentOnly ? <>
              <Text style={styles.modalTitle}>{language === "te" ? "నిబంధనలు చదవండి" : "Review our terms"}</Text>
              <Text style={styles.modalCopy}>{language === "te" ? "కొనసాగడానికి కింద ఉన్న నిబంధనలు చదివి అంగీకరించండి." : "Please review and accept the current terms to continue."}</Text>
            </> : <>
            <Text style={styles.modalTitle}>Add your mobile number</Text>
            <Text style={styles.modalCopy}>Google or Apple verified your identity. Add a mobile number for booking updates and account contact. No verification code will be sent.</Text>
            <View style={styles.signupPhoneRow}>
              <TouchableOpacity
                style={styles.signupCallingCode}
                onPress={() => setSignupCountryOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={`Country calling code ${signupCallingCode}`}
              >
                <Text style={styles.signupCallingCodeText}>{signupCallingCode}</Text>
                <Text style={styles.signupCallingCodeChevron}>⌄</Text>
              </TouchableOpacity>
              <TextInput
                value={signupPhone}
                onChangeText={setSignupPhone}
                placeholder="Mobile number"
                placeholderTextColor={theme.colors.muted}
                keyboardType="phone-pad"
                autoComplete="tel-national"
                accessibilityLabel="Mobile number without country code"
                style={[styles.input, styles.signupPhoneInput]}
              />
            </View>
            </>}
            <View style={styles.signupConsentRow}>
              <TouchableOpacity
                style={[styles.signupConsentBox, socialConsentAccepted && styles.signupConsentBoxChecked]}
                onPress={() => setSocialConsentAccepted((accepted) => !accepted)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: socialConsentAccepted }}
                accessibilityLabel="Agree to Terms of Service and Community Guidelines and acknowledge Privacy Policy"
              >
                <Text style={styles.signupConsentCheck}>{socialConsentAccepted ? "✓" : ""}</Text>
              </TouchableOpacity>
              <Text style={styles.signupConsentText}>
                I agree to the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/terms")}>Terms of Service</Text> and <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/community-guidelines")}>Community Guidelines</Text> and acknowledge the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/privacy")}>Privacy Policy</Text>.
              </Text>
            </View>
            {authMessage ? <Text style={styles.authMessage}>{authMessage}</Text> : null}
            {socialRecoveryEmailHint ? (
              <View>
                <TouchableOpacity style={styles.secondaryButton} onPress={() => setShowSocialRecoveryEmail((current) => !current)}>
                  <Text style={styles.secondaryButtonText}>Forgot user email ID?</Text>
                </TouchableOpacity>
                {showSocialRecoveryEmail ? (
                  <Text style={styles.authMessage}>Account email hint: {socialRecoveryEmailHint}</Text>
                ) : null}
              </View>
            ) : null}
            <TouchableOpacity
              style={[styles.primaryButton, authBusy && styles.disabledButton]}
              onPress={saveSocialPhone}
              disabled={authBusy}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>{authBusy ? "Please wait..." : "Save and continue"}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => {
                if (socialModalTimerRef.current) clearTimeout(socialModalTimerRef.current);
                socialModalTimerRef.current = null;
                pendingSocialContinuationRef.current = "";
                setSocialContinuation("");
                setSocialConsentAccepted(false);
                setSocialRecoveryEmailHint("");
                setShowSocialRecoveryEmail(false);
                setAuthMessage("");
                setLoginOpen(true);
              }}
            >
              <Text style={styles.secondaryButtonText}>Cancel and return to login</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={signupCountryOpen} transparent animationType="fade" presentationStyle="overFullScreen" onRequestClose={() => setSignupCountryOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.countryPickerCard}>
            <Text style={styles.modalTitle}>Choose country code</Text>
            <Text style={styles.modalCopy}>This makes your phone number unambiguous for login and private Chitthi contact matching.</Text>
            {signupCallingCodes.map((country) => (
              <TouchableOpacity
                key={`${country.label}-${country.code}`}
                style={[styles.countryPickerOption, signupCallingCode === country.code && styles.countryPickerOptionActive]}
                onPress={() => { setSignupCallingCode(country.code); setSignupCountryOpen(false); }}
              >
                <Text style={styles.countryPickerFlag}>{country.flag}</Text>
                <Text style={styles.countryPickerLabel}>{country.label}</Text>
                <Text style={styles.countryPickerCode}>{country.code}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.secondaryButton} onPress={() => setSignupCountryOpen(false)}>
              <Text style={styles.secondaryButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(paymentUrl)} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => void dismissRentalPayment(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Secure payment</Text>
            <Text style={styles.modalCopy}>{paymentMessage || "Stripe checkout is ready."}</Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => void resumePendingRentalCheckout()}
            >
              <Text style={styles.primaryButtonText}>Open payment</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryButton} onPress={() => void dismissRentalPayment(true)}>
              <Text style={styles.secondaryButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(paymentStatus)} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => void dismissRentalPayment(true)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{paymentStatus?.title}</Text>
            <Text style={styles.modalCopy}>{paymentStatus?.body}</Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => {
                const shouldResumePayment = paymentStatus?.action === "Continue payment";
                if (shouldResumePayment) {
                  setPaymentStatus(null);
                  void resumePendingRentalCheckout();
                } else {
                  void returnToRentalCars();
                }
              }}
            >
              <Text style={styles.primaryButtonText}>{paymentStatus?.action || "Continue"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryButton} onPress={() => void dismissRentalPayment(true)}>
              <Text style={styles.secondaryButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={profileCompletionOpen} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => undefined}>
        <View style={[styles.profileCompletionBackdrop, { paddingTop: Math.max(16, safeAreaInsets.top + 8), paddingBottom: Math.max(16, safeAreaInsets.bottom + 8) }]}>
          <ScrollView style={styles.profileCompletionScroll} contentContainerStyle={styles.profileCompletionScrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.profileCompletionCard} accessibilityRole="alert">
            <View style={styles.profileCompletionIntro}>
              <Text style={styles.profileCompletionEyebrow}>One-minute setup</Text>
              <Text style={styles.profileCompletionTitle}>Finish your profile</Text>
              <Text style={styles.profileCompletionCopy}>Add the details members need to recognize and contact you.</Text>
            </View>
            <View style={styles.profileCompletionAvatarRow}>
              <AvatarMotion style={styles.profileCompletionQuickAvatar}>
                <UserAvatar
                  photoUrl={data?.user?.profilePhotoUrl || (characterAvatarChoice ? characterAvatarPreview(characterAvatarChoice.seed, characterAvatarChoice.backgroundColor) : "")}
                  imageStyle={styles.profileCompletionAvatarImage}
                  fallback={<Text style={styles.profileCompletionAvatarText}>{characterAvatarChoice || data?.user?.profilePhotoUrl ? Array.from(avatarInitials(data?.user?.name || "F"))[0] || "F" : "◌"}</Text>}
                />
              </AvatarMotion>
              <View style={styles.profileCompletionAvatarCopy}>
                <Text style={styles.profileCompletionAvatarTitle}>{characterAvatarChoice || data?.user?.profilePhotoUrl ? "Your FairFares character" : "Choose your FairFares character"}</Text>
                <Text style={styles.profileCompletionAvatarHint}>{characterAvatarChoice || data?.user?.profilePhotoUrl ? "You can change it any time." : "Pick the character members will recognize."}</Text>
              </View>
              <TouchableOpacity style={styles.profileCompletionAvatarChange} onPress={() => { setCharacterAvatarPickerTab("look"); setCharacterAvatarPickerOpen((open) => !open); }} accessibilityRole="button" accessibilityLabel="Choose your FairFares character">
                <Text style={styles.profileCompletionAvatarChangeText}>{characterAvatarPickerOpen ? "Done" : characterAvatarChoice || data?.user?.profilePhotoUrl ? "Change" : "Choose"}</Text>
              </TouchableOpacity>
            </View>
            {characterAvatarPickerOpen ? <View style={styles.characterAvatarPicker}>
              <Text style={styles.characterAvatarHint}>Pick one character. It will be saved when you finish setup.</Text>
              <View style={styles.characterAvatarGrid}>{Array.from({ length: 6 }, (_, index) => { const seed = `fairfares-${Number(data?.user?.id || 0)}-${characterAvatarSet}-${index}`; const backgroundColor = DICEBEAR_AVATAR_BACKGROUNDS[index % DICEBEAR_AVATAR_BACKGROUNDS.length]; const selected = characterAvatarChoice?.seed === seed; return <TouchableOpacity key={seed} style={[styles.characterAvatarOption, selected && styles.characterAvatarOptionSelected, characterAvatarBusy && styles.disabledButton]} disabled={characterAvatarBusy} onPress={() => setCharacterAvatarChoice({ seed, backgroundColor })} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={`Choose character ${index + 1}`}><UserAvatar photoUrl={characterAvatarPreview(seed, backgroundColor)} imageStyle={styles.characterAvatarImage} fallback={<Text style={styles.characterAvatarFallback}>◌</Text>} /></TouchableOpacity>; })}</View>
              <TouchableOpacity style={styles.characterAvatarShuffle} disabled={characterAvatarBusy} onPress={() => { setCharacterAvatarSet((current) => current + 1); setCharacterAvatarChoice(null); }} accessibilityRole="button"><Text style={styles.characterAvatarShuffleText}>Show more looks</Text></TouchableOpacity>
            </View> : null}
            {profileCompletionValidationError ? <Text style={styles.profileCompletionValidationError} accessibilityRole="alert">{profileCompletionValidationError}</Text> : null}
            {!data?.user?.name?.trim() || !data?.user?.email?.trim() || !data?.user?.phone?.trim() ? <View style={styles.profileCompletionDetails}>
              <Text style={styles.profileCompletionDetailsTitle}>Your contact details</Text>
              {!data?.user?.name?.trim() ? <TextInput value={profileCompletionName} onChangeText={setProfileCompletionName} placeholder="Full name" placeholderTextColor="#9fb0c7" style={styles.profileCompletionInput} autoCapitalize="words" /> : null}
              {!data?.user?.email?.trim() ? <TextInput value={profileCompletionEmail} onChangeText={setProfileCompletionEmail} placeholder="Email" placeholderTextColor="#9fb0c7" style={styles.profileCompletionInput} autoCapitalize="none" keyboardType="email-address" /> : null}
              {!data?.user?.phone?.trim() ? <TextInput value={profileCompletionPhone} onChangeText={setProfileCompletionPhone} placeholder="Phone number, including country code" placeholderTextColor="#9fb0c7" style={styles.profileCompletionInput} keyboardType="phone-pad" autoComplete="tel" /> : null}
            </View> : null}
            {data?.user?.consentPending ? (
              <View style={styles.signupConsentRow}>
                <TouchableOpacity
                  style={[styles.signupConsentBox, profileConsentAccepted && styles.signupConsentBoxChecked]}
                  onPress={() => setProfileConsentAccepted((accepted) => !accepted)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: profileConsentAccepted }}
                  accessibilityLabel="Accept current FairFares policies"
                >
                  <Text style={styles.signupConsentCheck}>{profileConsentAccepted ? "✓" : ""}</Text>
                </TouchableOpacity>
                <Text style={styles.signupConsentText}>
                  I agree to the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/terms")}>Terms of Service</Text> and <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/community-guidelines")}>Community Guidelines</Text> and acknowledge the <Text style={styles.signupConsentLink} onPress={() => void Linking.openURL("https://www.fairfare.space/privacy")}>Privacy Policy</Text>.
                </Text>
              </View>
            ) : null}
            <TouchableOpacity style={[styles.profileCompletionPrimary, profileConsentBusy && styles.disabledButton]} disabled={profileConsentBusy} onPress={() => void continueProfileCompletion()}>
              <Text style={styles.profileCompletionPrimaryText}>{profileConsentBusy ? "Saving..." : "Finish setup"}</Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        </View>
      </Modal>
      <Modal
        visible={Boolean(housingListingSuccess)}
        transparent
        animationType="fade"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={() => setHousingListingSuccess(null)}
      >
        <View style={styles.listingSuccessBackdrop}>
          <View style={styles.listingSuccessCard} accessibilityRole="alert">
            <View style={styles.listingSuccessIcon}><Text style={styles.listingSuccessCheck}>✓</Text></View>
            <Text style={styles.listingSuccessEyebrow}>Successfully posted</Text>
            <Text style={styles.listingSuccessTitle}>
              {housingListingSuccess?.roommateIntent
                ? "Your roommate request is live"
                : housingListingSuccess?.mode === "HAVE_PLACE"
                  ? "Your place is now listed"
                  : "Your housing request is live"}
            </Text>
            <Text style={styles.listingSuccessLocation} numberOfLines={2}>
              {housingListingSuccess?.area || housingListingSuccess?.location || city}
            </Text>
            <View style={styles.listingSuccessFacts}>
              <Text style={styles.listingSuccessFact}>{housingListingSuccess?.categoryLabel || "Housing"}</Text>
              {housingListingSuccess?.rent ? <Text style={styles.listingSuccessFact}>{housingListingSuccess.rent}</Text> : null}
              <Text style={styles.listingSuccessFact}>{housingListingSuccess?.expiryLabel || "30 days live"}</Text>
            </View>
            <Text style={styles.listingSuccessCopy}>
              {housingSuccessCopy}
            </Text>
            <TouchableOpacity
              style={styles.listingSuccessPrimary}
              onPress={() => {
                const successPost = housingListingSuccess;
                const matchRequest = {
                  key: Date.now(),
                  city: successPost?.city || city,
                  area: successPost?.area || "",
                  budget: selectedBudget,
                  kind: successPost?.roommateIntent
                    ? "roommates" as const
                    : successPost?.mode === "HAVE_PLACE"
                      ? "renters" as const
                      : "places" as const,
                };
                setHousingListingSuccess(null);
                setActiveTab("community");
                // Resolve before giving Ask the handoff.  Previously Ask had
                // to start this request during its mount, which could be lost
                // when the success modal and tab changed in the same render.
                void (async () => {
                  try {
                    const searchNeed = matchRequest.kind === "roommates"
                      ? "need_roommates"
                      : matchRequest.kind === "renters"
                        ? "have_place"
                        : "need_place";
                    let listings = await getHousing(matchRequest.city, matchRequest.area, searchNeed, "", "", matchRequest.budget);
                    const usedArea = matchRequest.area.trim() && listings.length ? matchRequest.area : "";
                    if (matchRequest.area.trim() && !listings.length) {
                      listings = await getHousing(matchRequest.city, "", searchNeed, "", "", matchRequest.budget);
                    }
                    const matches = listings
                      .filter((listing) => matchRequest.kind === "roommates"
                        ? listing.roommateIntent
                        : matchRequest.kind === "renters"
                          ? listing.mode === "NEED_PLACE" || listing.category === "NEED_PLACE"
                          : listing.mode === "HAVE_PLACE" || listing.category === "HAVE_PLACE")
                      .slice(0, 12);
                    setCommunityHousingMatchRequest({ ...matchRequest, area: usedArea, matches });
                  } catch (error) {
                    console.warn("Could not load housing matches", error);
                    setCommunityHousingMatchRequest({ ...matchRequest, matches: [] });
                  }
                })();
              }}
            >
              <Text style={styles.listingSuccessPrimaryText}>{housingSuccessSearchLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.listingSuccessShare}
              onPress={() => housingListingSuccess && void shareHousingListing(housingListingSuccess)}
              accessibilityRole="button"
              accessibilityLabel={housingListingSuccess?.mode === "HAVE_PLACE" ? "Share housing listing" : "Share housing request"}
            >
              <Text style={styles.listingSuccessShareText}>{housingSuccessShareLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.listingSuccessSecondary}
              onPress={() => {
                setHousingListingSuccess(null);
                setActiveTab("activity");
              }}
            >
              <Text style={styles.listingSuccessSecondaryText}>Edit in Activity</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={listingOpen} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={requestListingClose}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView style={[styles.modalCard, styles.listingModalCard]} contentContainerStyle={styles.listingForm} keyboardShouldPersistTaps="handled">
            <View style={styles.modalHeaderRow}>
              <TouchableOpacity style={styles.modalBackButton} onPress={requestListingClose} accessibilityRole="button" accessibilityLabel={t("back")}>
                <Text style={styles.modalBackGlyph}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.modalTitle}>
                {listingForm.listingId ? "Edit listing" : listingIsHavePlace ? "List your place" : listingIsRoommateSearch ? t("needRoommates") : t("findPlace")}
              </Text>
            </View>
            <Text style={styles.modalCopy}>{t("essentialsCopy")}</Text>
            <View style={styles.listingTypeSummary}>
              <View>
                <Text style={styles.listingTypeSummaryLabel}>{t("postType")}</Text>
                <Text style={styles.listingTypeSummaryValue}>{listingIntentChoices.find((choice) => choice.value === listingIntent)?.title || "Housing post"}</Text>
              </View>
              <TouchableOpacity onPress={() => setListingIntentPickerOpen((current) => !current)} accessibilityRole="button" accessibilityLabel={t("changePostType")}>
                <Text style={styles.listingTypeSummaryAction}>{listingIntentPickerOpen ? t("done") : t("change")}</Text>
              </TouchableOpacity>
            </View>
                {listingIntentPickerOpen ? renderFormSection(
              t("choosePostType"),
              <>
                {renderListingIntentChoices()}
                {listingIsRoommateSearch ? (
                  <View style={[styles.roommatePathBlock, listingValidation.roommatePlaceChoice && styles.listingValidationSection]}>
                    <Text style={styles.roommatePathQuestion}>{t("alreadyHavePlace")} *</Text>
                    <View style={styles.choiceRow}>
                      <TouchableOpacity
                        style={[styles.choicePill, styles.roommatePathChoice, roommatePlaceChoice === true && styles.choicePillActive]}
                        onPress={() => updateRoommatePlaceStatus(true)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: roommatePlaceChoice === true }}
                      >
                        <Text style={[styles.choiceText, roommatePlaceChoice === true && styles.choiceTextActive]}>{t("yesFillMyPlace")}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.choicePill, styles.roommatePathChoice, roommatePlaceChoice === false && styles.choicePillActive]}
                        onPress={() => updateRoommatePlaceStatus(false)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: roommatePlaceChoice === false }}
                      >
                        <Text style={[styles.choiceText, roommatePlaceChoice === false && styles.choiceTextActive]}>{t("noSearchTogether")}</Text>
                      </TouchableOpacity>
                    </View>
                    {listingFieldError("roommatePlaceChoice")}
                  </View>
                ) : null}
              </>
            ) : listingIsRoommateSearch ? renderFormSection(
              t("needRoommates"),
              <>
                <Text style={styles.listingFieldHint}>{t("alreadyHavePlace")}</Text>
                <View style={styles.choiceRow}>
                  <TouchableOpacity style={[styles.choicePill, styles.roommatePathChoice, roommatePlaceChoice === true && styles.choicePillActive]} onPress={() => updateRoommatePlaceStatus(true)}><Text style={[styles.choiceText, roommatePlaceChoice === true && styles.choiceTextActive]}>{t("yesFillMyPlace")}</Text></TouchableOpacity>
                  <TouchableOpacity style={[styles.choicePill, styles.roommatePathChoice, roommatePlaceChoice === false && styles.choicePillActive]} onPress={() => updateRoommatePlaceStatus(false)}><Text style={[styles.choiceText, roommatePlaceChoice === false && styles.choiceTextActive]}>{t("noSearchTogether")}</Text></TouchableOpacity>
                </View>
                {listingFieldError("roommatePlaceChoice")}
              </>
            ) : null}
            {renderFormSection(
              t("whereIsIt"),
              <>
                <View style={styles.listingCountryRow}>
                  <Text style={styles.listingFieldLabel}>{t("country")}</Text>
                  <View style={styles.listingCountryChoices}>
                    <TouchableOpacity style={[styles.listingCountryChoice, listingCountry === "US" && styles.listingCountryChoiceActive]} onPress={() => selectListingCountry("US")} accessibilityRole="radio" accessibilityState={{ checked: listingCountry === "US" }}><Text style={[styles.listingCountryChoiceText, listingCountry === "US" && styles.listingCountryChoiceTextActive]}>United States</Text></TouchableOpacity>
                    <TouchableOpacity style={[styles.listingCountryChoice, listingCountry === "IN" && styles.listingCountryChoiceActive]} onPress={() => selectListingCountry("IN")} accessibilityRole="radio" accessibilityState={{ checked: listingCountry === "IN" }}><Text style={[styles.listingCountryChoiceText, listingCountry === "IN" && styles.listingCountryChoiceTextActive]}>India</Text></TouchableOpacity>
                  </View>
                </View>
                <View style={styles.listingCityStateLabels}>
                  <View style={styles.listingCityStateLabelCity}><Text style={styles.listingFieldLabel}>{t("city")} <Text style={styles.listingFieldRequired}>*</Text></Text></View>
                  <View style={styles.listingCityStateLabelRight}><Text style={styles.listingFieldLabel}>{t("state")}</Text></View>
                  <View style={styles.listingCityStateLabelZip}><Text style={styles.listingFieldLabel}>ZIP</Text></View>
                </View>
                <View style={[styles.listingCityStateControl, (listingValidation.city || listingValidation.zipCode) && styles.listingInputInvalid]}>
                  <TextInput value={listingCityName(listingForm.city)} onChangeText={updateListingCityName} placeholder={listingCountry === "IN" ? "Kamareddy" : "Denver"} placeholderTextColor={theme.colors.muted} style={styles.listingCityStateCityInput} autoCorrect={false} autoCapitalize="words" />
                  <View style={styles.listingCityStateDivider} />
                  <TouchableOpacity style={[styles.listingCityStatePicker, !listingCityName(listingForm.city) && styles.listingStatePickerDisabled]} onPress={() => { Keyboard.dismiss(); setListingStatePickerOpen((open) => !open); }} disabled={!listingCityName(listingForm.city)} accessibilityRole="button" accessibilityLabel={t("chooseState")}><Text numberOfLines={1} style={[styles.listingStatePickerText, !listingStateCode(listingForm.city) && styles.listingStatePickerPlaceholder]}>{listingStateCode(listingForm.city) || t("chooseState")}</Text><Text style={styles.listingStatePickerChevron}>{listingStatePickerOpen ? "⌃" : "⌄"}</Text></TouchableOpacity>
                  <View style={styles.listingCityStateDivider} />
                  <TextInput value={listingForm.zipCode} onChangeText={(text) => updateListingForm("zipCode", text)} placeholder={t("optional")} placeholderTextColor={theme.colors.muted} style={styles.listingCityStateZipInput} keyboardType="number-pad" />
                </View>
                {listingFieldError("city")}
                {listingFieldError("zipCode")}
                {listingStatePickerOpen ? <View style={styles.listingStateDropdown}>
                  <Text style={styles.addressSuggestionTitle}>Choose a state in {listingCountry === "IN" ? "India" : "the United States"}</Text>
                  <ScrollView style={styles.listingStateDropdownList} contentContainerStyle={styles.listingStateDropdownListContent} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                    {(LISTING_REGION_GROUPS.find((group) => group.country === listingCountry) || LISTING_REGION_GROUPS[0]).regions.map((region) => <TouchableOpacity key={`${region.country}-${region.code}`} style={[styles.listingStateDropdownOption, listingCountryCode(listingForm.city) === region.country && listingStateCode(listingForm.city) === region.code && styles.countryPickerOptionActive]} onPress={() => selectListingState(region.code, region.country)}>
                      <Text style={styles.countryPickerLabel}>{region.name}</Text><Text style={styles.countryPickerCode}>{region.country === "US" ? region.code : "IN"}</Text>
                    </TouchableOpacity>)}
                  </ScrollView>
                </View> : null}
                {listingCityLoading ? <View style={styles.addressStatusRow}><ActivityIndicator size="small" color={theme.colors.blue} /><Text style={styles.addressStatusText}>Finding cities…</Text></View> : null}
                {listingCitySuggestions.length ? <View style={styles.addressSuggestionPanel}>
                  <Text style={styles.addressSuggestionTitle}>{t("chooseCity")}</Text>
                  {listingCitySuggestions.map((suggestion) => <TouchableOpacity key={suggestion} style={styles.addressSuggestion} onPress={() => selectListingCity(suggestion)}>
                    <Text style={styles.addressSuggestionPin}>⌖</Text>
                    <Text style={styles.addressSuggestionMain}>{suggestion}</Text>
                  </TouchableOpacity>)}
                </View> : null}
                {!listingForm.listingId ? <View style={{ gap: 10 }}>
                  {!data?.user?.localCity ? <>
                    <Text style={styles.addressSuggestionTitle}>{t("currentHomeCity")}</Text>
                    <TextInput accessibilityLabel={t("currentHomeCity")} value={moveCurrentCity} onChangeText={setMoveCurrentCity} placeholder="Houston, TX" placeholderTextColor={theme.colors.muted} style={styles.input} editable={!listingSubmitting} />
                  </> : <Text style={styles.addressStatusText}>Currently living in {moveCurrentCity}</Text>}
          {!listingMovesCity ? <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: listingMoveVisible }} onPress={() => setListingMoveVisible((value) => !value)}><Text style={styles.addressSuggestionMain}>{listingMoveVisible ? "☑" : "☐"} {t("showOnPeopleMap")}</Text></TouchableOpacity> : null}
                  {listingMovesCity ? <>
                    <Text style={styles.addressSuggestionTitle}>{listingHasPropertyDetails ? "Are you also moving" : "Are you moving"} from {moveCurrentCity} to {listingForm.city}?</Text>
                    {(["YES", "NO"] as const).map((answer) => <TouchableOpacity key={answer} disabled={listingSubmitting} accessibilityRole="radio" accessibilityState={{ checked: listingMoveAnswer === answer }} onPress={() => { setListingMoveAnswer(answer); setListingMoveVisible(false); }} style={styles.addressSuggestion}>
                      <Text style={styles.addressSuggestionMain}>{listingMoveAnswer === answer ? "● " : "○ "}{answer === "YES" ? "Yes, I’m moving there" : "No, this post doesn’t change where I live"}</Text>
                    </TouchableOpacity>)}
                    {listingMoveAnswer === "YES" ? <>
                      <TextInput accessibilityLabel="Move month" value={listingMoveMonth} onChangeText={setListingMoveMonth} placeholder="Move month (optional): YYYY-MM" placeholderTextColor={theme.colors.muted} style={styles.input} maxLength={7} editable={!listingSubmitting} />
                      <TouchableOpacity disabled={listingSubmitting} accessibilityRole="checkbox" accessibilityState={{ checked: listingMoveVisible }} onPress={() => setListingMoveVisible((value) => !value)}><Text style={styles.addressSuggestionMain}>{listingMoveVisible ? "☑" : "☐"} Show my move on the people map</Text></TouchableOpacity>
                      <Text style={styles.addressStatusText}>Shows your destination city and where you’re moving from. No address or live location.</Text>
                    </> : null}
                  </> : null}
                </View> : null}
                {listingHasPropertyDetails ? (
                  <>
                    {renderListingField(language === "te" ? "కాలనీ / ఏరియా" : "Neighborhood", <TextInput editable={listingCountry !== "IN" || listingCountryCode(listingForm.city) === "IN"} value={listingForm.primaryNeighborhood} onChangeText={(text) => updateListingLocationField("primaryNeighborhood", text)} placeholder={listingCountry !== "IN" ? "Capitol Hill, campus, or landmark" : listingCountryCode(listingForm.city) !== "IN" ? language === "te" ? "ముందు నగరం, రాష్ట్రం ఎంచుకోండి" : "Select city and state first" : language === "te" ? "కాలనీ లేదా ఏరియా పేరు" : "Colony or locality name"} placeholderTextColor={theme.colors.muted} style={[styles.input, listingAddressValidated && styles.validatedInput, listingValidation.primaryNeighborhood && styles.listingInputInvalid]} autoCorrect={false} />, { required: true, errorKey: "primaryNeighborhood" })}
                    {listingLocalities.length ? (
                      <View style={styles.chipRow}>
                        <Text style={styles.suggestionHint}>{language === "te" ? "మీ ఏరియా ఎంచుకోండి" : "Select your locality"}</Text>
                        {listingLocalities.map(name => (
                          <TouchableOpacity key={name} style={styles.chip} onPress={() => {
                            Keyboard.dismiss();
                            useEnteredListingLocation(name);
                          }}>
                            <Text style={styles.chipText}>{name}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}
                    {listingAddressLoading ? <View style={styles.addressStatusRow}><ActivityIndicator size="small" color={theme.colors.blue} /><Text style={styles.addressStatusText}>Checking location…</Text></View> : null}
                    {listingAddressSuggestions.length ? (
                      <View style={styles.addressSuggestionPanel}>
                        <Text style={styles.addressSuggestionTitle}>Select the correct location</Text>
                        {listingAddressSuggestions.map((suggestion) => (
                          <TouchableOpacity key={`${suggestion.label}-${suggestion.lat}-${suggestion.lng}`} style={styles.addressSuggestion} onPress={() => selectListingAddress(suggestion)}>
                            <Text style={styles.addressSuggestionPin}>⌖</Text>
                            <View style={styles.addressSuggestionCopy}>
                              <Text style={styles.addressSuggestionMain}>{suggestion.main}</Text>
                              <Text style={styles.addressSuggestionSecondary}>{suggestion.secondary}</Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}
                    {!listingAddressValidated && listingLocationInput.trim().length >= 2 ? (
                      <TouchableOpacity style={styles.addressManualAction} onPress={() => useEnteredListingLocation()}>
                        <Text style={styles.addressManualActionText}>{listingCountry === "IN"
                          ? language === "te" ? `“${listingLocationInput.trim()}” ఈ పేరే వాడండి` : `Use “${listingLocationInput.trim()}”`
                          : "Use this location"}</Text>
                      </TouchableOpacity>
                    ) : null}
                    {listingCountry === "IN" && listingForm.primaryNeighborhood.trim().length >= 2 ? <>
                      <Text style={styles.suggestionHint}>{language === "te" ? "కాలనీ పేరు మాత్రమే ఇవ్వండి. కొత్త ఏరియా అయితే పోస్ట్ చేశాక ఈ నగరంలో కనిపిస్తుంది." : "Enter just the locality, without a house number. New areas are added to this city when you publish."}</Text>
                    </> : null}
                    {listingAddressValidated ? <View style={styles.addressValidated}><Text style={styles.addressValidatedIcon}>✓</Text><Text style={styles.addressValidatedText}>Location set: {listingValidatedLabel}</Text></View> : null}
                    {listingFieldError("location")}
                  </>
                ) : (
                  <>
                    {renderListingField(listingIsRoommateSearch ? "Preferred area" : t("areaOrLandmark"), <TextInput value={listingForm.area} onChangeText={(text) => updateListingLocationField("area", text)} placeholder={listingIsRoommateSearch ? "Near CU Denver" : "Capitol Hill or DU"} placeholderTextColor={theme.colors.muted} style={[styles.input, listingAddressValidated && styles.validatedInput, listingValidation.location && styles.listingInputInvalid]} autoCorrect={false} />, { required: true, errorKey: "location" })}
                    {listingAddressLoading ? <View style={styles.addressStatusRow}><ActivityIndicator size="small" color={theme.colors.blue} /><Text style={styles.addressStatusText}>Checking location…</Text></View> : null}
                    {listingAddressSuggestions.length ? (
                      <View style={styles.addressSuggestionPanel}>
                        <Text style={styles.addressSuggestionTitle}>Select the correct preferred location</Text>
                        {listingAddressSuggestions.map((suggestion) => (
                          <TouchableOpacity key={`${suggestion.label}-${suggestion.lat}-${suggestion.lng}`} style={styles.addressSuggestion} onPress={() => selectListingAddress(suggestion)}>
                            <Text style={styles.addressSuggestionPin}>⌖</Text>
                            <View style={styles.addressSuggestionCopy}>
                              <Text style={styles.addressSuggestionMain}>{suggestion.main}</Text>
                              <Text style={styles.addressSuggestionSecondary}>{suggestion.secondary}</Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}
                    {!listingAddressValidated && listingLocationInput.trim().length >= 3 ? <TouchableOpacity style={styles.addressManualAction} onPress={() => useEnteredListingLocation()}><Text style={styles.addressManualActionText}>Use entered location</Text></TouchableOpacity> : null}
                    {listingAddressValidated ? <View style={styles.addressValidated}><Text style={styles.addressValidatedIcon}>✓</Text><Text style={styles.addressValidatedText}>Location set: {listingValidatedLabel}</Text></View> : null}
                  </>
                )}
              </>
            )}
            {renderFormSection(
              `${listingHasPropertyDetails ? "Place details" : listingIsRoommateSearch ? "Roommate search" : t("roomRequirements")}`,
              <>
                {renderListingField(t("description"), <TextInput value={listingForm.description} onChangeText={(text) => updateListingForm("description", text)} placeholder={listingHasPropertyDetails ? "Room, rent, and anything important to know" : listingIsRoommateSearch ? "What you need in a roommate and when" : "What you need and any must-haves"} placeholderTextColor={theme.colors.muted} style={[styles.input, styles.textArea, listingValidation.description && styles.listingInputInvalid]} multiline />, { required: true, errorKey: "description" })}
                {renderListingField(listingHasPropertyDetails ? "Available from" : t("moveInFrom"), <DateTimeField label={listingHasPropertyDetails ? "Available from" : t("moveInFrom")} hideLabel value={listingForm.moveInDate} mode="date" minimumDate={todayLocalIso()} onChange={(value) => updateListingForm("moveInDate", value)} style={listingValidation.moveInDate && styles.listingDateInvalid} />, { required: true, errorKey: "moveInDate" })}
                <View style={styles.twoCol}>
                  <View style={styles.twoColField}><Text style={styles.listingFieldLabel}>{listingHasPropertyDetails ? "Monthly rent" : t("budget")} <Text style={styles.listingFieldRequired}>*</Text></Text><TextInput value={listingForm.rentMin} onChangeText={(text) => updateListingForm("rentMin", text)} placeholder={listingHasPropertyDetails ? "$950" : "$800"} placeholderTextColor={theme.colors.muted} style={[styles.input, styles.twoColInput, listingValidation.rentMin && styles.listingInputInvalid]} keyboardType="number-pad" /></View>
                  <View style={styles.twoColField}><Text style={styles.listingFieldLabel}>{listingHasPropertyDetails ? "Up to" : t("maximum")}</Text><TextInput value={listingForm.rentMax} onChangeText={(text) => updateListingForm("rentMax", text)} placeholder="$1,100" placeholderTextColor={theme.colors.muted} style={[styles.input, styles.twoColInput]} keyboardType="number-pad" /></View>
                </View>
                {listingFieldError("rentMin")}
              </>
            )}
            {listingIsNeedPlace ? renderFormSection(
              t("needPlace"),
              <Text style={styles.photoHelp}>{t("photosNotNeeded")}</Text>
            ) : renderFormSection(
              listingHasPropertyDetails ? "Photos *" : "Photos",
              <>
                <Text style={styles.photoHelp}>{listingHasPropertyDetails ? "Add one clear photo to publish. You can add up to four." : "Photos are optional."}</Text>
                <View style={[styles.photoGrid, listingValidation.images && styles.listingValidationSection]}>
                  {(listingForm.images || []).map((image, index) => (
                    <View key={`${index}-${image.slice(0, 20)}`} style={styles.photoPreviewWrap}>
                      <Image source={{ uri: image }} style={styles.photoPreview} />
                      <TouchableOpacity style={styles.photoRemove} onPress={() => removeListingPhoto(index)}>
                        <Text style={styles.photoRemoveText}>×</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  {(listingForm.images || []).length < 4 ? (
                    <TouchableOpacity style={styles.photoAdd} onPress={pickListingPhotos}>
                      <Text style={styles.photoAddIcon}>＋</Text>
                      <Text style={styles.photoAddText}>{(listingForm.images || []).length ? "Add more" : "Add photos"}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <Text style={styles.photoCount}>{(listingForm.images || []).length}/4 photos selected</Text>
                {listingFieldError("images")}
              </>
            )}
            <TouchableOpacity
              style={styles.optionalDetailsToggle}
              onPress={() => setListingOptionalDetailsOpen((current) => !current)}
              accessibilityRole="button"
              accessibilityState={{ expanded: listingOptionalDetailsOpen }}
              accessibilityLabel={t("addOptionalDetails")}
            >
              <View style={styles.optionalDetailsCopy}>
                <Text style={styles.optionalDetailsTitle}>Add details to improve matches</Text>
                <Text style={styles.optionalDetailsText}>Amenities, preferences, roommate details, and social links.</Text>
              </View>
              <Text style={styles.optionalDetailsGlyph}>{listingOptionalDetailsOpen ? "−" : "+"}</Text>
            </TouchableOpacity>
            {listingOptionalDetailsOpen ? renderFormSection(
              "Optional details",
              <>
                {!listingIsRoommateSearch ? renderListingField("Housing type", renderChoiceGroup("category", listingCategories), { hint: "Choose the option that best describes the home you want or offer." }) : null}
                {listingIsRoommateSearch && !listingRoommateHasPlace ? (
                  renderListingField("Roommates needed", <TextInput value={listingForm.roommateCount} onChangeText={(text) => updateListingForm("roommateCount", text)} placeholder="Example: 2" placeholderTextColor={theme.colors.muted} style={styles.input} keyboardType="number-pad" />)
                ) : listingIsNeedPlace ? (
                  renderListingField("People moving", <TextInput value={listingForm.accommodates} onChangeText={(text) => updateListingForm("accommodates", text)} placeholder="Example: 1" placeholderTextColor={theme.colors.muted} style={styles.input} keyboardType="number-pad" />)
                ) : (
                  <View style={styles.twoCol}>
                    <View style={styles.twoColField}><Text style={styles.listingFieldLabel}>People accommodated <Text style={styles.listingFieldOptional}>Optional</Text></Text><TextInput value={listingForm.accommodates} onChangeText={(text) => updateListingForm("accommodates", text)} placeholder="Example: 2" placeholderTextColor={theme.colors.muted} style={[styles.input, styles.twoColInput]} keyboardType="number-pad" /></View>
                    <View style={styles.twoColField}><Text style={styles.listingFieldLabel}>Roommates needed <Text style={styles.listingFieldOptional}>Optional</Text></Text><TextInput value={listingForm.roommateCount} onChangeText={(text) => updateListingForm("roommateCount", text)} placeholder="Example: 1" placeholderTextColor={theme.colors.muted} style={[styles.input, styles.twoColInput]} keyboardType="number-pad" /></View>
                  </View>
                )}
                {listingHasPropertyDetails ? renderListingField("Apartment or building name", <TextInput value={listingForm.apartmentName} onChangeText={(text) => updateListingForm("apartmentName", text)} placeholder="Example: Parkside Apartments" placeholderTextColor={theme.colors.muted} style={styles.input} />) : null}
                {renderListingField("Bathroom preference", renderChoiceGroup("bathroomType", bathroomOptions))}
                {renderListingField("Gender preference", renderChoiceGroup("genderPreference", genderOptions))}
                {renderListingField("Lease term", renderChoiceGroup("leaseTerm", leaseOptions))}
                {!listingHasPropertyDetails ? renderListingField("Commute preference", <TextInput value={listingForm.commutePreference} onChangeText={(text) => updateListingForm("commutePreference", text)} placeholder="Example: Near light rail" placeholderTextColor={theme.colors.muted} style={styles.input} />, { hint: "Share transit or commute needs if they matter." }) : null}
                {listingHasPropertyDetails ? <>
                  {renderListingField("Showing availability", <TextInput value={listingForm.daysAvailable} onChangeText={(text) => updateListingForm("daysAvailable", text)} placeholder="Example: Weekends after 10 AM" placeholderTextColor={theme.colors.muted} style={styles.input} />)}
                  {renderListingField("Security deposit", <TextInput value={listingForm.deposit} onChangeText={(text) => updateListingForm("deposit", text)} placeholder="Example: 500" placeholderTextColor={theme.colors.muted} style={styles.input} keyboardType="number-pad" />)}
                  {renderListingField("Quick amenities", <View style={styles.choiceRow}>{amenityToggles.map(([field, label]) => <TouchableOpacity key={field} style={[styles.choicePill, listingForm[field] && styles.choicePillActive]} onPress={() => updateListingForm(field, !listingForm[field] as MobileHousingPostInput[typeof field])}><Text style={[styles.choiceText, listingForm[field] && styles.choiceTextActive]}>{label}</Text></TouchableOpacity>)}</View>)}
                </> : null}
                {renderListingField("Amenities", <TextInput value={listingForm.amenities} onChangeText={(text) => updateListingForm("amenities", text)} placeholder="Example: WiFi, gym, laundry, parking" placeholderTextColor={theme.colors.muted} style={styles.input} />)}
                {lifestyleOptions.map(([field, label, options]) => <View key={field} style={styles.miniGroup}><Text style={styles.miniLabel}>{label}</Text><View style={styles.choiceRow}>{options.map((option) => <TouchableOpacity key={option} style={[styles.choicePill, listingForm[field] === option && styles.choicePillActive]} onPress={() => updateListingForm(field, option as MobileHousingPostInput[typeof field])}><Text style={[styles.choiceText, listingForm[field] === option && styles.choiceTextActive]}>{option}</Text></TouchableOpacity>)}</View></View>)}
                {renderListingField(listingHasPropertyDetails ? "House rules or ideal tenant" : "About you or ideal roommates", <TextInput value={listingForm.aboutYou} onChangeText={(text) => updateListingForm("aboutYou", text)} placeholder={listingHasPropertyDetails ? "Example: No smoking; quiet after 10 PM" : "Example: Student, tidy, and respectful"} placeholderTextColor={theme.colors.muted} style={[styles.input, styles.textAreaSmall]} multiline />)}
                {renderListingField("Facebook profile", <TextInput value={listingForm.socialFacebook} onChangeText={(text) => updateListingForm("socialFacebook", text)} placeholder="Paste profile URL" placeholderTextColor={theme.colors.muted} style={styles.input} autoCapitalize="none" />, { hint: "Optional; only share a profile you are comfortable making public." })}
                {renderListingField("Instagram profile", <TextInput value={listingForm.socialInstagram} onChangeText={(text) => updateListingForm("socialInstagram", text)} placeholder="Paste profile URL" placeholderTextColor={theme.colors.muted} style={styles.input} autoCapitalize="none" />, { hint: "Optional; only share a profile you are comfortable making public." })}
              </>
            ) : null}
            {listingNeedsContactDetails ? renderFormSection(
              "Contact details *",
              <>
                <Text style={styles.contactDetailsHelp}>Used only for private replies. Your details are not shown on the listing.</Text>
                {renderListingField("Contact name", <TextInput value={listingForm.contactName} onChangeText={(text) => updateListingForm("contactName", text)} placeholder="Example: Taylor Smith" placeholderTextColor={theme.colors.muted} style={[styles.input, listingValidation.contactName && styles.listingInputInvalid]} />, { required: true, errorKey: "contactName" })}
                {renderListingField("Email address", <TextInput value={listingForm.contactEmail} onChangeText={(text) => updateListingForm("contactEmail", text)} placeholder="Example: taylor@email.com" placeholderTextColor={theme.colors.muted} style={[styles.input, listingValidation.contactEmail && styles.listingInputInvalid]} autoCapitalize="none" />, { required: true, errorKey: "contactEmail" })}
                {renderListingField("Phone number", <TextInput value={listingForm.contactPhone} onChangeText={(text) => updateListingForm("contactPhone", text)} placeholder="Example: (303) 555-0123" placeholderTextColor={theme.colors.muted} style={[styles.input, listingValidation.contactPhone && styles.listingInputInvalid]} keyboardType="phone-pad" />, { required: true, errorKey: "contactPhone" })}
              </>
            ) : <View style={styles.contactDetailsReady}><Text style={styles.contactDetailsReadyText}>✓ Replies will go to Chitthi using your verified FairFares profile.</Text></View>}
            <TouchableOpacity style={[styles.primaryButton, listingSubmitting && { opacity: 0.6 }]} onPress={submitListing} disabled={listingSubmitting}>
              <View style={styles.buttonLoadingContent}>{listingSubmitting ? <ActivityIndicator size="small" color="#fff" /> : null}<Text style={styles.primaryButtonText}>{listingSubmitting ? (listingForm.listingId ? "Saving changes…" : "Posting…") : listingForm.listingId ? "Save changes" : t("postListing")}</Text></View>
            </TouchableOpacity>
            <TouchableOpacity onPress={requestListingClose}>
              <Text style={styles.switchText}>Cancel</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={searchOpen} transparent animationType="fade" presentationStyle="overFullScreen" statusBarTranslucent onRequestClose={() => setSearchOpen(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.rightEdgeBackGestureZone} {...searchRightEdgeBackResponder.panHandlers} />
          <View style={[styles.modalCard, styles.searchModalCard]}>
            <ScrollView style={styles.searchModalScroll} contentContainerStyle={styles.searchModalContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeaderRow}>
                <TouchableOpacity style={styles.modalBackButton} onPress={() => setSearchOpen(false)} accessibilityRole="button" accessibilityLabel="Back">
                  <Text style={styles.modalBackGlyph}>‹</Text>
                </TouchableOpacity>
                <Text style={styles.modalTitle}>{t("housingSearchTitle")}</Text>
              </View>
              <View>
                <View style={styles.chipRow}>
                  {[
                    ["need_place", language === "te" ? "ఇల్లు కావాలి" : "Find a place"],
                    ["need_roommates", language === "te" ? "రూమ్‌మేట్స్ కావాలి" : "Roommates"],
                    ["have_place", language === "te" ? "ఇల్లు ఉంది" : "I have a place"]
                  ].map(([value, label]) => (
                    <TouchableOpacity key={value} style={[styles.chip, searchNeed === value && styles.chipActive]} onPress={() => setSearchNeed(value)}>
                      <Text style={[styles.chipText, searchNeed === value && styles.chipTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              {indiaHousing && Platform.OS !== "web" ? (
                <TouchableOpacity style={{ alignSelf: "flex-start", paddingVertical: 5 }} disabled={findingHomes || housingSearchLoading} onPress={findNearbyHomes}>
                  <Text style={styles.addressManualActionText}>{findingHomes
                    ? language === "te" ? "వెతుకుతున్నాం…" : "Finding nearby homes…"
                    : language === "te" ? "నా దగ్గర్లో ఇళ్లు వెతకండి" : "Find homes near me"}</Text>
                </TouchableOpacity>
              ) : null}
              <View style={styles.searchInputWrap}>
                <TextInput
                  value={searchCity}
                  onChangeText={(value) => {
                    selectedCitySuggestionRef.current = "";
                    setSearchCity(value);
                    setSearchRadius("");
                    setSearchArea("");
                    setSearchCitySuggestions([]);
                    setSearchSuggestions([]);
                  }}
                  placeholder={t("city")}
                  placeholderTextColor={theme.colors.muted}
                  autoCorrect={false}
                  spellCheck={false}
                  autoCapitalize="words"
                  style={[styles.input, styles.searchInputWithClear]}
                />
                {searchCity ? (
                  <TouchableOpacity
                    style={styles.searchInputClear}
                    onPress={() => {
                      selectedCitySuggestionRef.current = "";
                      setSearchCity("");
                      setSearchArea("");
                      setSearchCitySuggestions([]);
                      setSearchSuggestions([]);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Clear city search"
                  >
                    <Text style={styles.searchInputClearText}>×</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {searchCitySuggestions.length ? (
                <View style={styles.citySuggestionDropdown} accessibilityLabel="City suggestions">
                  {searchCitySuggestions.map((cityOption) => (
                    <TouchableOpacity
                      key={cityOption}
                      style={styles.citySuggestionOption}
                      onPress={() => { Keyboard.dismiss(); selectedCitySuggestionRef.current = cityOption; setSearchCity(cityOption); setSearchRadius(""); setSearchArea(""); setSearchCitySuggestions([]); }}
                    >
                      <Text style={styles.citySuggestionPin}>⌖</Text>
                      <Text style={styles.citySuggestionText}>{cityOption}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              <View style={styles.searchInputWrap}>
                <TextInput
                  value={searchArea}
                  onChangeText={(value) => { setSearchArea(value); setSearchSuggestions([]); }}
                  placeholder={t("areaOrLandmark")}
                  placeholderTextColor={theme.colors.muted}
                  autoCorrect={false}
                  spellCheck={false}
                  autoCapitalize="words"
                  style={[styles.input, styles.searchInputWithClear]}
                />
                {searchArea ? (
                  <TouchableOpacity
                    style={styles.searchInputClear}
                    onPress={() => setSearchArea("")}
                    accessibilityRole="button"
                    accessibilityLabel="Clear area search"
                  >
                    <Text style={styles.searchInputClearText}>×</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {searchArea.trim() && !searchCitySuggestions.length ? (
                searchSuggestionsLoading ? <ActivityIndicator size="small" color={theme.colors.brand} /> :
                <View style={styles.chipRow}>
                  {searchSuggestionChips().filter(chip => chip !== searchArea.trim()).map(chip => (
                    <TouchableOpacity key={chip} style={styles.chip} onPress={() => { Keyboard.dismiss(); setSearchArea(chip); }}>
                      <Text style={styles.chipText}>{chip}</Text>
                    </TouchableOpacity>
                  ))}
                  {!searchSuggestionChips().length ? <Text style={styles.suggestionHint}>
                    {language === "te" ? "ఈ పేరుతోనే వెతకవచ్చు." : "You can search with the name you entered."}
                  </Text> : null}
                </View>
              ) : null}
              <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: distanceOpen }}
                onPress={() => setDistanceOpen(open => !open)}
                style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}>
                <Text style={styles.miniLabel}>{language === "te" ? "దూరం" : "Distance"}</Text>
                <Text style={styles.chipText}>{searchRadius
                  ? Math.round(Number(searchRadius) * (indiaHousing ? 1.609344 : 1)) + (indiaHousing ? language === "te" ? " కి.మీ." : " km" : " mi")
                  : language === "te" ? "అన్నీ" : "All"} {distanceOpen ? "−" : "+"}</Text>
              </TouchableOpacity>
              {distanceOpen ? (
                <View style={styles.chipRow}>
                  {(indiaHousing ? [0, 1, 3, 5, 10] : [0, 5, 10, 20, 60]).map((amount) => {
                    const chip = amount ? String(indiaHousing ? amount / 1.609344 : amount) : "";
                    return (
                    <TouchableOpacity key={chip} style={[styles.chip, searchRadius === chip && styles.chipActive]} onPress={() => setSearchRadius(chip)}>
                      <Text style={[styles.chipText, searchRadius === chip && styles.chipTextActive]}>{amount ? `${amount} ${indiaHousing ? language === "te" ? "కి.మీ." : "km" : "mi"}` : indiaHousing ? language === "te" ? "అన్నీ" : "All" : "Metro"}</Text>
                    </TouchableOpacity>
                  ); })}
                </View>
              ) : null}
              <View style={styles.chipRow}>
                <TouchableOpacity onPress={() => void Linking.openURL("https://www.geonames.org/")} accessibilityRole="link">
                  <Text style={styles.suggestionHint}>Location data © GeoNames · CC BY 4.0</Text>
                </TouchableOpacity>
                {indiaHousing ? <TouchableOpacity onPress={() => void Linking.openURL("https://www.geoapify.com/")} accessibilityRole="link">
                  <Text style={styles.suggestionHint}>Powered by Geoapify</Text>
                </TouchableOpacity> : null}
              </View>
            </ScrollView>
            <TouchableOpacity style={[styles.primaryButton, styles.searchPrimaryButton]} disabled={housingSearchLoading || findingHomes} onPress={() => runSearch()}>
              {housingSearchLoading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>{t("searchListings")}</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
    </NearbyRelayProvider>
  );
}

const styles = StyleSheet.create({
  retainedMessengerVisible: { flex: 1 },
  retainedMessengerHidden: { display: "none" },
  lazyScreenFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.bg,
  },
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  chittiSafe: { backgroundColor: "#292929" },
  chittiStatusGradient: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 1 },
  chittiSafeLight: { backgroundColor: "#f3f4f6" },
  chittiThreadSafe: { backgroundColor: "#C4D9CE" },
  appContent: { flex: 1 },
  contentLinkOpeningOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 900, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, backgroundColor: "rgba(2,8,23,0.28)" },
  contentLinkOpeningCard: { minWidth: 210, minHeight: 104, borderRadius: 24, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 22, backgroundColor: "rgba(15,23,42,0.94)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  contentLinkOpeningText: { color: theme.colors.text, fontSize: 14, fontWeight: "900" },
  criticalAssetPreloader: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden", left: -10, top: -10 },
  criticalAssetImage: { width: 1, height: 1 },
  founderNoteBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, backgroundColor: "rgba(3,12,9,0.38)" },
  founderNoteGlass: { width: "100%", maxWidth: 430, maxHeight: "86%", overflow: "hidden", borderRadius: 30, borderWidth: 1, borderColor: "rgba(255,255,255,0.46)", backgroundColor: "rgba(5,42,31,0.72)", shadowColor: "#001b12", shadowOpacity: 0.36, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 20 },
  founderNoteGlassAndroid: { backgroundColor: "rgba(7,52,39,0.93)", borderColor: "rgba(185,255,232,0.5)" },
  founderNoteAndroidTint: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(4,47,34,0.72)" },
  founderNoteContent: { paddingHorizontal: 20, paddingVertical: 21, gap: 16 },
  founderNoteGlow: { position: "absolute", width: 220, height: 220, borderRadius: 110, right: -90, top: -110, backgroundColor: "rgba(73,255,191,0.18)" },
  founderNoteHeader: { flexDirection: "row", alignItems: "center", gap: 11 },
  founderNoteMark: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,201,151,0.22)", borderWidth: 1, borderColor: "rgba(104,255,208,0.65)" },
  founderNoteMarkText: { color: "#A7FFE3", fontSize: 21, fontWeight: "900" },
  founderNoteHeadingCopy: { flex: 1, minWidth: 0, gap: 2 },
  founderNoteEyebrow: { color: "#8DF5D1", fontSize: 10, lineHeight: 14, fontWeight: "900", letterSpacing: 1.15 },
  founderNoteTitle: { color: "#FFFFFF", fontSize: 20, lineHeight: 25, fontWeight: "900" },
  founderNoteClose: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.12)", borderWidth: 1, borderColor: "rgba(255,255,255,0.2)" },
  founderNoteCloseText: { color: "#FFFFFF", fontSize: 26, lineHeight: 29, fontWeight: "500", marginTop: -2 },
  founderNoteBody: { color: "rgba(244,255,251,0.9)", fontSize: 15, lineHeight: 21, fontWeight: "700" },
  founderNoteLinks: { gap: 9 },
  founderNoteRow: { minHeight: 58, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7, paddingHorizontal: 13, paddingVertical: 11, borderRadius: 18, borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", backgroundColor: "rgba(255,255,255,0.09)" },
  founderNoteRowCopy: { color: "rgba(244,255,251,0.78)", fontSize: 13, lineHeight: 18, fontWeight: "700", flexShrink: 1 },
  founderNoteArrow: { color: "#72E8C0", fontSize: 15, fontWeight: "900" },
  founderNoteLink: { color: "#89FFDA", fontSize: 14, lineHeight: 19, fontWeight: "900", textDecorationLine: "underline" },
  founderNoteFootnote: { color: "rgba(226,255,245,0.68)", fontSize: 12, lineHeight: 17, fontWeight: "700", textAlign: "center" },
  listingSuccessBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.78)", alignItems: "center", justifyContent: "center", paddingHorizontal: 22 },
  listingSuccessCard: { width: "100%", maxWidth: 420, borderRadius: 28, borderWidth: 1, borderColor: "rgba(34,197,94,0.48)", backgroundColor: "#1b221f", paddingHorizontal: 22, paddingTop: 26, paddingBottom: 30, alignItems: "center", gap: 13 },
  listingSuccessIcon: { width: 70, height: 70, borderRadius: 35, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(34,197,94,0.18)", borderWidth: 2, borderColor: theme.colors.green },
  listingSuccessCheck: { color: theme.colors.green, fontSize: 38, lineHeight: 43, fontWeight: "900" },
  listingSuccessEyebrow: { color: theme.colors.green, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.4, marginTop: 2 },
  listingSuccessTitle: { color: "#f7f7f8", fontSize: 25, lineHeight: 31, fontWeight: "900", textAlign: "center" },
  listingSuccessLocation: { color: "#d5ddd8", fontSize: 16, lineHeight: 22, fontWeight: "800", textAlign: "center" },
  listingSuccessFacts: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 7 },
  listingSuccessFact: { color: "#f7f7f8", fontSize: 12, fontWeight: "900", overflow: "hidden", borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 10, paddingVertical: 6 },
  listingSuccessCopy: { color: "#c2cec8", fontSize: 13, lineHeight: 19, fontWeight: "700", textAlign: "center", marginTop: 1, marginBottom: 7 },
  listingSuccessShare: { width: "100%", minHeight: 50, borderRadius: theme.radius.pill, borderWidth: 1.4, borderColor: "rgba(65,141,255,0.82)", alignItems: "center", justifyContent: "center", marginTop: 1, backgroundColor: "rgba(65,141,255,0.08)" },
  listingSuccessShareText: { color: "#f4f8ff", fontSize: 14, fontWeight: "900" },
  listingSuccessPrimary: { width: "100%", minHeight: 66, borderRadius: theme.radius.pill, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center", marginTop: 8, shadowColor: theme.colors.green, shadowOpacity: 0.30, shadowRadius: 16, shadowOffset: { width: 0, height: 9 }, elevation: 5 },
  listingSuccessPrimaryText: { color: "#06140d", fontSize: 18, fontWeight: "900" },
  listingSuccessSecondary: { minHeight: 48, paddingHorizontal: 24, alignItems: "center", justifyContent: "center", marginTop: 2 },
  listingSuccessSecondaryText: { color: "#dce7e2", fontSize: 14, fontWeight: "900" },
  profileCompletionBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.82)", alignItems: "center", justifyContent: "center", paddingHorizontal: 22 },
  profileCompletionScroll: { width: "100%", maxWidth: 382, maxHeight: "100%" },
  profileCompletionScrollContent: { flexGrow: 1, justifyContent: "center", paddingVertical: 8 },
  profileCompletionCard: { width: "100%", maxWidth: 382, borderRadius: 24, borderWidth: 1, borderColor: "rgba(94,196,122,0.42)", backgroundColor: "#182a45", paddingHorizontal: 14, paddingVertical: 14, alignItems: "center", gap: 9 },
  profileCompletionIntro: { width: "100%", alignItems: "flex-start", paddingHorizontal: 2, paddingTop: 3 },
  profileCompletionAvatarRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 16, padding: 11, backgroundColor: "rgba(255,255,255,0.07)" },
  profileCompletionQuickAvatar: { width: 56, height: 56, borderRadius: 28, overflow: "hidden", backgroundColor: "#123c27", borderWidth: 2, borderColor: "#74d8aa" },
  profileCompletionAvatarCopy: { flex: 1, minWidth: 0 },
  profileCompletionAvatarTitle: { color: "#fff", fontSize: 14, lineHeight: 18, fontWeight: "900" },
  profileCompletionAvatarHint: { color: "#c5d1e1", fontSize: 11, lineHeight: 15, fontWeight: "700", marginTop: 2 },
  profileCompletionAvatarChange: { minHeight: 34, paddingHorizontal: 11, borderRadius: 17, backgroundColor: "rgba(135,237,198,0.18)", borderWidth: 1, borderColor: "rgba(136,243,201,0.58)", alignItems: "center", justifyContent: "center" },
  profileCompletionAvatarChangeText: { color: "#a6f3d2", fontSize: 12, fontWeight: "900" },
  profileCompletionAccountHeader: { width: "100%", flexDirection: "row", alignItems: "center", gap: 10 },
  profileCompletionAccountCopy: { flex: 1, minWidth: 0 },
  profileCompletionName: { color: "#fff", fontSize: 16, lineHeight: 20, fontWeight: "900" },
  profileCompletionVerificationRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 7, marginTop: 4 },
  profileCompletionVerified: { color: "#a6f3d2", backgroundColor: "rgba(51, 180, 123, 0.23)", borderColor: "rgba(132, 234, 187, 0.58)", borderWidth: 1, overflow: "hidden", borderRadius: 20, paddingHorizontal: 8, paddingVertical: 3, fontSize: 10, fontWeight: "900" },
  profileCompletionPending: { color: "#ffe4a3", backgroundColor: "rgba(204, 147, 31, 0.2)", overflow: "hidden", borderRadius: 20, paddingHorizontal: 8, paddingVertical: 3, fontSize: 10, fontWeight: "900" },
  profileCompletionPhone: { color: "#b8c4d7", fontSize: 11, fontWeight: "800" },
  profileCompletionAccountLabel: { color: "#b8c4d7", fontSize: 10, fontWeight: "900", letterSpacing: 1.4, textTransform: "uppercase" },
  profileCompletionDivider: { width: "100%", height: 1, backgroundColor: "rgba(192, 210, 235, 0.18)" },
  profileCompletionCharacterHeader: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  profileCompletionChoose: { minHeight: 36, paddingHorizontal: 16, borderRadius: 20, backgroundColor: "#5e6d8a", alignItems: "center", justifyContent: "center" },
  profileCompletionChooseText: { color: "#0c3d27", fontSize: 13, fontWeight: "900" },
  profileCompletionCharacterStage: { width: "100%", aspectRatio: 1.9, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  profileCompletionCharacterHaloLarge: { position: "absolute", width: "118%", aspectRatio: 1, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.19)", top: "4%", left: "-30%" },
  profileCompletionCharacterHaloSmall: { position: "absolute", width: "76%", aspectRatio: 1, borderRadius: 999, borderWidth: 20, borderColor: "rgba(255,255,255,0.18)", top: "11%", right: "7%" },
  profileCompletionCharacterMotion: { width: "62%", aspectRatio: 1, zIndex: 1 },
  profileCompletionCharacterImage: { width: "100%", height: "100%" },
  profileCompletionCharacterTabs: { width: "100%", minHeight: 52, borderRadius: 17, padding: 4, backgroundColor: "#2c3f60", flexDirection: "row", alignItems: "center" },
  profileCompletionCharacterTab: { flex: 1, minHeight: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 5 },
  profileCompletionCharacterTabSelected: { backgroundColor: "rgba(123, 236, 192, 0.17)", borderWidth: 1, borderColor: "rgba(136, 243, 201, 0.58)" },
  profileCompletionCharacterTabMarker: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#8da2c1" },
  profileCompletionCharacterTabMarkerSelected: { backgroundColor: "#87edc6" },
  profileCompletionCharacterTabText: { color: "#d7e1f0", fontSize: 12, fontWeight: "900" },
  profileCompletionCharacterTabTextSelected: { color: "#a6f3d2" },
  profileCompletionScenePicker: { width: "100%", flexDirection: "row", justifyContent: "center", gap: 12, paddingVertical: 5 },
  profileCompletionSceneSwatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: "rgba(255,255,255,0.42)" },
  profileCompletionSceneSwatchSelected: { borderWidth: 4, borderColor: "#a6f3d2", transform: [{ scale: 1.08 }] },
  profileCompletionPhotoNotice: { width: "100%", borderRadius: 16, backgroundColor: "rgba(255,255,255,0.08)", padding: 13 },
  profileCompletionPhotoNoticeTitle: { color: "#fff", fontSize: 14, fontWeight: "900" },
  profileCompletionPhotoNoticeCopy: { color: "#c5d1e1", fontSize: 12, lineHeight: 17, marginTop: 3, fontWeight: "700" },
  profileCompletionAvatar: { width: 48, height: 48, borderRadius: 24, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "#123c27", borderWidth: 2, borderColor: "#74d8aa" },
  profileCompletionAvatarImage: { width: "100%", height: "100%" },
  profileCompletionAvatarText: { color: theme.colors.text, fontSize: 27, fontWeight: "900" },
  profileCompletionEyebrow: { color: "#9be7cb", fontSize: 11, lineHeight: 15, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.6 },
  profileCompletionTitle: { color: "#fff", fontSize: 22, lineHeight: 27, fontWeight: "900" },
  profileCompletionCopy: { color: "#c5d1e1", fontSize: 14, lineHeight: 20, fontWeight: "700", textAlign: "left", marginTop: 3 },
  characterAvatarPicker: { width: "100%", alignItems: "center", gap: 9, paddingTop: 2 },
  characterAvatarPickerTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "900" },
  characterAvatarPickerToggle: { width: "100%", minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: theme.radius.md, paddingHorizontal: 13, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  characterAvatarPickerToggleText: { color: theme.colors.green, fontSize: 12, fontWeight: "900" },
  characterAvatarGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10 },
  characterAvatarOption: { width: 52, height: 52, borderRadius: 26, overflow: "hidden", borderWidth: 2, borderColor: "rgba(94,196,122,0.45)", backgroundColor: theme.colors.panel2 },
  characterAvatarOptionSelected: { borderWidth: 3, borderColor: theme.colors.green, transform: [{ scale: 1.07 }] },
  characterAvatarImage: { width: "100%", height: "100%" },
  characterAvatarFallback: { color: theme.colors.soft, fontSize: 27, fontWeight: "800" },
  characterAvatarPickerActions: { width: "100%", flexDirection: "row", gap: 9 },
  characterAvatarShuffle: { minHeight: 36, paddingHorizontal: 15, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(94,196,122,0.5)", alignItems: "center", justifyContent: "center" },
  characterAvatarShuffleText: { color: theme.colors.green, fontSize: 13, fontWeight: "900" },
  characterAvatarSave: { flex: 1, minHeight: 36, paddingHorizontal: 15, borderRadius: theme.radius.pill, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center" },
  characterAvatarSaveText: { color: "#06291e", fontSize: 13, fontWeight: "900" },
  characterAvatarHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, fontWeight: "700", textAlign: "center" },
  profileCompletionMissingRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 7, marginVertical: 4 },
  profileCompletionRemainingTitle: { alignSelf: "flex-start", color: "#fff", fontSize: 15, fontWeight: "900", marginTop: 3 },
  profileCompletionChip: { color: "#d7e1f0", fontSize: 12, fontWeight: "800", overflow: "hidden", borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(206,224,246,0.25)", backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 10, paddingVertical: 6 },
  profileCompletionValidationError: { width: "100%", color: "#ffb4b4", backgroundColor: "rgba(166, 38, 38, 0.25)", borderColor: "rgba(255, 137, 137, 0.62)", borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8, fontSize: 12, lineHeight: 17, fontWeight: "800", textAlign: "center" },
  profileCompletionDetails: { width: "100%", gap: 8, padding: 11, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.06)" },
  profileCompletionDetailsTitle: { color: "#fff", fontSize: 14, fontWeight: "900" },
  profileCompletionInput: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: "rgba(206,224,246,0.28)", backgroundColor: "rgba(7,19,37,0.72)", color: "#fff", paddingHorizontal: 12, fontSize: 14, fontWeight: "700" },
  profileCompletionPrimary: { width: "100%", minHeight: 48, borderRadius: theme.radius.pill, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center", marginTop: 2 },
  profileCompletionPrimaryText: { color: "#0c1a10", fontSize: 16, fontWeight: "900" },
  launchOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 1000, alignItems: "center", justifyContent: "center", backgroundColor: "#020817", overflow: "hidden" },
  launchBackdrop: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%", opacity: 0.88 },
  launchBackdropShade: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(1,8,23,0.18)" },
  launchBrand: { position: "absolute", width: "100%", maxWidth: 360, paddingHorizontal: 12, alignItems: "center", gap: 12, zIndex: 1 },
  launchBrandPortrait: { top: "25%" },
  launchBrandWide: { top: "6%" },
  launchLogoFrame: { width: "100%", height: 116, alignItems: "center", justifyContent: "center" },
  launchLogo: { width: "88%", height: "100%" },
  launchCarStage: { position: "absolute", width: "86%", maxWidth: 410, height: 190, alignItems: "center", justifyContent: "center", zIndex: 2 },
  launchCarStagePortrait: { top: "47%" },
  launchCarStageWide: { top: "70%" },
  launchCarGlow: { position: "absolute", width: "64%", height: 58, bottom: 14, borderRadius: 999, backgroundColor: "rgba(0,128,255,0.16)", shadowColor: "#008cff", shadowOpacity: 0.72, shadowRadius: 28, shadowOffset: { width: 0, height: 0 } },
  launchCar: { width: "100%", height: "100%" },
  launchRoadOffer: { position: "absolute", top: "71%", left: "12.5%", width: "75%", zIndex: 2, transform: [{ rotate: "-7deg" }], alignItems: "center" },
  launchRoadOfferWide: { top: "74%", left: "16%" },
  rentalPromoTeluguLead: { fontFamily: Platform.OS === "ios" ? "System" : "sans-serif", fontSize: 26, lineHeight: 38, letterSpacing: 0 },
  rentalPromoTeluguEnd: { fontSize: 17, lineHeight: 26, marginTop: 0, letterSpacing: 0 },
  launchRoadOfferLead: { color: "#f7fffb", fontSize: 34, lineHeight: 39, fontFamily: Platform.select({ ios: "Bradley Hand", android: "cursive", default: "serif" }), fontWeight: "700", letterSpacing: -0.85, textShadowColor: "rgba(255,255,255,.48)", textShadowRadius: 7, textShadowOffset: { width: 0, height: 1 } },
  launchRoadOfferEarn: { color: "#a6ecd5", fontSize: 18, lineHeight: 23, fontWeight: "900", letterSpacing: .45, marginTop: -3, textShadowColor: "rgba(51,220,173,.38)", textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  launchSpinner: { position: "absolute", bottom: "4%", zIndex: 3 },
  launchTaglineGroup: { width: "75%", alignItems: "center", gap: 7 },
  launchTagline: { color: "#e8eef8", fontSize: 15, fontWeight: "900", letterSpacing: 0.7 },
  launchPromise: { color: "#ffffff", fontSize: 16, fontWeight: "900", letterSpacing: 0.35 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.spacing.md },
  loaderText: { color: theme.colors.text, fontWeight: "900" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(4,9,12,0.68)", justifyContent: "center", paddingVertical: Platform.OS === "ios" ? 38 : 22, paddingHorizontal: 16 },
  rightEdgeBackGestureZone: { position: "absolute", top: 0, right: 0, bottom: 0, width: 28, zIndex: 40 },
  authModalScroll: { width: "100%", maxWidth: 440, maxHeight: "92%", alignSelf: "center", borderRadius: 28 },
  authModalCard: { backgroundColor: theme.colors.panel, borderRadius: 28, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20, gap: 11, borderWidth: 1, borderColor: "rgba(145,145,150,.25)", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 28, shadowOffset: { width: 0, height: 14 }, elevation: 16 },
  authHeader: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 },
  authBrandLogo: { width: 46, height: 46, borderRadius: 14 },
  authHeaderCopy: { flex: 1, minWidth: 0 },
  authTitle: { color: theme.colors.text, fontSize: 21, lineHeight: 25, fontWeight: "900", letterSpacing: -0.35 },
  authEyebrow: { color: theme.colors.brand, fontSize: 8, lineHeight: 12, fontWeight: "900", letterSpacing: 0.65, marginTop: 2 },
  authClose: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  authCloseText: { color: theme.colors.soft, fontSize: 25, lineHeight: 27, fontWeight: "500", marginTop: -2 },
  authIntro: { color: theme.colors.muted, fontSize: 13, lineHeight: 18, paddingBottom: 1 },
  authModeTabs: { flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: "rgba(145,145,150,.18)" },
  authModeTab: { flex: 1, minHeight: 38, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  authModeTabActive: { backgroundColor: theme.colors.panel, shadowColor: "#000", shadowOpacity: .12, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  authModeTabText: { color: theme.colors.muted, fontSize: 13, fontWeight: "800" },
  authModeTabTextActive: { color: theme.colors.text },
  authInput: { minHeight: 46, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 14 },
  authPrimaryButton: { minHeight: 48, borderRadius: 15, backgroundColor: theme.colors.brand, shadowColor: theme.colors.brand, shadowOpacity: 0.22, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  modalCard: { backgroundColor: theme.colors.panel, borderRadius: 26, padding: 18, gap: 14, borderWidth: 1, borderColor: theme.colors.line, opacity: 1 },
  searchModalCard: { maxHeight: "90%", paddingBottom: theme.spacing.md },
  searchModalScroll: { flexGrow: 0, flexShrink: 1 },
  searchModalContent: { gap: 10, paddingBottom: 4 },
  searchModalActions: { gap: theme.spacing.xs, paddingTop: theme.spacing.sm, borderTopWidth: 1, borderTopColor: theme.colors.line },
  listingModalCard: { maxHeight: "94%" },
  listingForm: { width: "100%", maxWidth: "100%", alignSelf: "stretch", gap: theme.spacing.md, paddingBottom: theme.spacing.lg },
  listingTypeSummary: { minHeight: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: theme.radius.md, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  listingTypeSummaryLabel: { color: theme.colors.muted, fontSize: 10, lineHeight: 13, fontWeight: "900", letterSpacing: 0.9 },
  listingTypeSummaryValue: { color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: "800", marginTop: 2 },
  listingTypeSummaryAction: { color: theme.colors.blue, fontSize: 14, lineHeight: 20, fontWeight: "900", paddingHorizontal: 4, paddingVertical: 8 },
  listingInputInvalid: { borderColor: "#dc2626" },
  listingDateInvalid: { borderWidth: 1.5, borderColor: "#dc2626" },
  listingValidationSection: { borderWidth: 1.5, borderColor: "#dc2626", borderRadius: 14, padding: 7 },
  listingField: { gap: 5 },
  twoColField: { flex: 1, gap: 5 },
  listingFieldLabel: { color: theme.colors.text, fontSize: 13, lineHeight: 17, fontWeight: "900" },
  listingFieldRequired: { color: theme.colors.brand, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.2 },
  listingFieldOptional: { color: theme.colors.muted, fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.2 },
  listingFieldHint: { color: theme.colors.muted, fontSize: 12, lineHeight: 17 },
  listingFieldError: { color: "#dc2626", fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: -6 },
  modalTitle: { color: theme.colors.text, fontSize: 20, lineHeight: 25, fontWeight: "700" },
  modalHeaderRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 42 },
  modalBackButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: theme.colors.line },
  modalBackGlyph: { color: theme.colors.text, fontSize: 34, lineHeight: 36, fontWeight: "400", marginTop: -2 },
  modalCopy: { color: theme.colors.muted, fontSize: 15, lineHeight: 21 },
  socialAuthStack: { gap: 10 },
  appleAuthButton: { width: "100%", height: 50 },
  googleAuthButton: { minHeight: 50, borderRadius: 13, borderWidth: 1, borderColor: "#747775", backgroundColor: "#ffffff", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 14 },
  googleMark: { width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#ffffff" },
  googleMarkText: { color: "#4285F4", fontSize: 19, lineHeight: 23, fontWeight: "800" },
  googleAuthButtonText: { color: "#1f1f1f", fontSize: 15, fontWeight: "700" },
  updateBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.68)", alignItems: "center", justifyContent: "center", padding: 24 },
  updateCard: { width: "100%", maxWidth: 430, alignItems: "center", gap: 10, paddingHorizontal: 24, paddingVertical: 26, borderRadius: 28, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DCE5E1", shadowColor: "#000", shadowOpacity: 0.28, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 12 },
  updateIcon: { width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center", marginBottom: 2, backgroundColor: "#00C896" },
  updateIconText: { color: "#052A20", fontSize: 36, lineHeight: 40, fontWeight: "900" },
  updateEyebrow: { color: "#008967", fontSize: 11, fontWeight: "900", letterSpacing: 1.4 },
  updateTitle: { color: "#111827", fontSize: 23, lineHeight: 29, fontWeight: "900", textAlign: "center" },
  updateBody: { color: "#52606D", fontSize: 14, lineHeight: 21, textAlign: "center" },
  updateVersion: { color: "#73808C", fontSize: 12, fontWeight: "800", marginBottom: 5 },
  updatePrimary: { width: "100%", minHeight: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: "#00C896" },
  updatePrimaryText: { color: "#052A20", fontSize: 16, fontWeight: "900" },
  updateLater: { minHeight: 42, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  updateLaterText: { color: "#52606D", fontSize: 14, fontWeight: "800" },
  updateRequiredNote: { color: "#B42318", fontSize: 12, fontWeight: "800", marginTop: 3 },
  authDivider: { flexDirection: "row", alignItems: "center", gap: 10 },
  authDividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.colors.line },
  authDividerText: { color: theme.colors.muted, fontSize: 11, fontWeight: "600" },
  socialPhoneCard: { width: "100%", maxWidth: 520, alignSelf: "center", backgroundColor: theme.colors.panel, borderRadius: 26, padding: 18, gap: 14, borderWidth: 1, borderColor: theme.colors.line },
  signupConsentRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 4, paddingVertical: 4 },
  signupConsentBox: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: theme.colors.line, alignItems: "center", justifyContent: "center", marginTop: 1 },
  signupConsentBoxChecked: { backgroundColor: theme.colors.green, borderColor: theme.colors.green },
  signupConsentCheck: { color: "#FFFFFF", fontSize: 16, fontWeight: "900" },
  signupConsentText: { color: theme.colors.muted, fontSize: 12, lineHeight: 18, flex: 1 },
  signupConsentLink: { color: theme.colors.green, fontWeight: "800", textDecorationLine: "underline" },
  signupPhoneRow: { flexDirection: "row", alignItems: "stretch", gap: 8 },
  signupCallingCode: { minWidth: 86, minHeight: 49, paddingHorizontal: 12, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderColor: theme.colors.line },
  signupCallingCodeText: { color: theme.colors.text, fontSize: 15, fontWeight: "700" },
  signupCallingCodeChevron: { color: theme.colors.muted, fontSize: 16 },
  signupPhoneInput: { flex: 1, minWidth: 0 },
  countryPickerCard: { width: "100%", maxWidth: 520, maxHeight: "86%", alignSelf: "center", backgroundColor: theme.colors.panel, borderRadius: 26, padding: 18, gap: 9, borderWidth: 1, borderColor: theme.colors.line },
  countryPickerOption: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 13, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  countryPickerOptionActive: { borderColor: theme.colors.blue, backgroundColor: "rgba(70,118,255,0.15)" },
  countryPickerFlag: { fontSize: 22 },
  countryPickerLabel: { flex: 1, color: theme.colors.text, fontSize: 14 },
  countryPickerCode: { color: theme.colors.soft, fontSize: 14, fontWeight: "700" },
  listingStateDropdown: { maxHeight: 280, overflow: "hidden", borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2 },
  listingStateDropdownList: { maxHeight: 240 },
  listingStateDropdownListContent: { paddingBottom: 1 },
  listingStateGroupLabel: { color: theme.colors.soft, fontSize: 12, fontWeight: "900", letterSpacing: 0.5, paddingHorizontal: 13, paddingTop: 12, paddingBottom: 6, backgroundColor: theme.colors.panel2 },
  listingStateDropdownOption: { minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: 13, borderTopWidth: 1, borderTopColor: theme.colors.line },
  input: { backgroundColor: theme.colors.panel2, color: theme.colors.text, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.line, paddingHorizontal: 14, minHeight: 49, fontSize: 15 },
  searchInputWrap: { position: "relative", justifyContent: "center", borderRadius: theme.radius.md, shadowColor: theme.colors.blue, shadowOpacity: 0.07, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  searchInputWithClear: { paddingRight: 52, minHeight: 56, borderWidth: 1.25, borderColor: "rgba(79,124,255,0.42)", fontSize: 16, fontWeight: "700" },
  searchInputClear: { position: "absolute", right: 8, width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: theme.colors.line },
  searchInputClearText: { color: theme.colors.text, fontSize: 25, lineHeight: 27, fontWeight: "500", marginTop: -2 },
  validatedInput: { borderWidth: 1, borderColor: "#22c55e" },
  addressStatusRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  addressStatusText: { color: theme.colors.muted, fontSize: 12, fontWeight: "700" },
  addressSuggestionPanel: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.md, overflow: "hidden", backgroundColor: theme.colors.panel2 },
  addressSuggestionTitle: { color: theme.colors.soft, fontSize: 12, fontWeight: "800", paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 },
  addressSuggestion: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: 1, borderTopColor: theme.colors.line },
  addressSuggestionPin: { color: theme.colors.blue, fontSize: 20 },
  addressSuggestionCopy: { flex: 1, gap: 2 },
  addressSuggestionMain: { color: theme.colors.text, fontSize: 14, fontWeight: "800" },
  addressSuggestionSecondary: { color: theme.colors.muted, fontSize: 12, lineHeight: 16 },
  addressManualAction: { minHeight: 42, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.blue, backgroundColor: "rgba(59,130,246,0.1)", paddingHorizontal: 12 },
  addressManualActionText: { color: theme.colors.blue, fontSize: 13, fontWeight: "900" },
  addressValidated: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: theme.radius.md, paddingHorizontal: 11, paddingVertical: 9, backgroundColor: "rgba(34,197,94,0.12)", borderWidth: 1, borderColor: "rgba(34,197,94,0.5)" },
  addressValidatedIcon: { color: "#4ade80", fontSize: 15, fontWeight: "900" },
  addressValidatedText: { color: "#86efac", flex: 1, fontSize: 12, lineHeight: 17, fontWeight: "700" },
  textArea: { minHeight: 96, paddingTop: 13, textAlignVertical: "top" },
  textAreaSmall: { minHeight: 82, paddingTop: 14, textAlignVertical: "top" },
  formSection: { gap: theme.spacing.sm, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.lg, padding: theme.spacing.md, backgroundColor: theme.colors.bg },
  formSectionTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: "600" },
  optionalDetailsToggle: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.lg, padding: theme.spacing.md, backgroundColor: theme.colors.panel2 },
  optionalDetailsCopy: { flex: 1, gap: 3 },
  optionalDetailsTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: "800" },
  optionalDetailsText: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  optionalDetailsGlyph: { color: theme.colors.brand, fontSize: 27, lineHeight: 28, fontWeight: "500" },
  contactDetailsHelp: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  contactDetailsReady: { borderRadius: theme.radius.md, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "rgba(34,197,94,0.11)", borderWidth: 1, borderColor: "rgba(34,197,94,0.36)" },
  contactDetailsReadyText: { color: theme.colors.text, fontSize: 12, lineHeight: 17, fontWeight: "700" },
  requiredLegend: { color: theme.colors.accent, fontSize: 12, lineHeight: 16, fontWeight: "800" },
  photoHelp: { color: theme.colors.muted, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  photoPreviewWrap: { width: "47%", aspectRatio: 1.25, borderRadius: theme.radius.md, overflow: "hidden", borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2 },
  photoPreview: { width: "100%", height: "100%" },
  photoRemove: { position: "absolute", top: 8, right: 8, width: 26, height: 26, borderRadius: 13, backgroundColor: "rgba(0,0,0,0.72)", alignItems: "center", justifyContent: "center" },
  photoRemoveText: { color: theme.colors.text, fontSize: 16, fontWeight: "900", marginTop: -2 },
  photoAdd: { width: "47%", aspectRatio: 1.25, borderRadius: theme.radius.md, borderWidth: 1, borderStyle: "dashed", borderColor: theme.colors.blue, alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: theme.colors.panel2 },
  photoAddIcon: { color: theme.colors.blue, fontSize: 23, fontWeight: "900" },
  photoAddText: { color: theme.colors.text, fontWeight: "900" },
  photoCount: { color: theme.colors.soft, fontWeight: "800", fontSize: 12 },
  miniGroup: { gap: 7 },
  miniLabel: { color: theme.colors.muted, fontWeight: "900" },
  twoCol: { width: "100%", maxWidth: "100%", flexDirection: "row", gap: theme.spacing.sm },
  twoColInput: { flex: 1, minWidth: 0 },
  listingCityStateLabels: { flexDirection: "row", alignItems: "center" },
  listingCountryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 9 },
  listingCountryChoices: { flexDirection: "row", gap: 7 },
  listingCountryChoice: { minHeight: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  listingCountryChoiceActive: { borderColor: theme.colors.green, backgroundColor: "rgba(28, 190, 139, 0.14)" },
  listingCountryChoiceText: { color: theme.colors.muted, fontSize: 12, fontWeight: "800" },
  listingCountryChoiceTextActive: { color: theme.colors.green },
  listingCityStateLabelCity: { flex: 1, paddingLeft: 14 },
  listingCityStateLabelRight: { flex: 1, paddingLeft: 13 },
  listingCityStateLabelZip: { flex: 1, paddingLeft: 12 },
  listingCityStateControl: { flexDirection: "row", alignItems: "stretch", minHeight: 49, overflow: "hidden", borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2 },
  listingCityStateCityInput: { flexGrow: 1, flexShrink: 1, flexBasis: 0, width: 0, minWidth: 0, color: theme.colors.text, paddingHorizontal: 14, fontSize: 15 },
  listingCityStateDivider: { width: 1, backgroundColor: theme.colors.line, marginVertical: 8 },
  listingCityStatePicker: { flexGrow: 1, flexShrink: 1, flexBasis: 0, width: 0, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, paddingHorizontal: 13 },
  listingCityStateZipInput: { flexGrow: 1, flexShrink: 1, flexBasis: 0, width: 0, minWidth: 0, color: theme.colors.text, paddingHorizontal: 12, fontSize: 15 },
  listingStatePickerDisabled: { opacity: 0.55 },
  listingStatePickerText: { color: theme.colors.text, fontSize: 15 },
  listingStatePickerPlaceholder: { color: theme.colors.muted },
  listingStatePickerChevron: { color: theme.colors.muted, fontSize: 17 },
  listingIntentList: { gap: 10 },
  listingIntentCard: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.md, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: theme.colors.panel2 },
  listingIntentCardActive: { borderColor: theme.colors.accent, backgroundColor: "rgba(215,174,94,0.10)" },
  listingIntentRadio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: theme.colors.muted, alignItems: "center", justifyContent: "center" },
  listingIntentRadioActive: { borderColor: theme.colors.accent },
  listingIntentRadioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.colors.accent },
  listingIntentCopy: { flex: 1, gap: 3 },
  listingIntentTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: "900" },
  listingIntentTitleActive: { color: theme.colors.accent },
  listingIntentDescription: { color: theme.colors.muted, fontSize: 13, lineHeight: 18 },
  roommatePathBlock: { gap: 8, marginTop: 2, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.colors.line },
  roommatePathQuestion: { color: theme.colors.soft, fontSize: 13, lineHeight: 18, fontWeight: "800" },
  roommatePathChoice: { flex: 1, minWidth: 130 },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choicePill: { minHeight: 42, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", justifyContent: "center" },
  choicePillActive: { backgroundColor: theme.colors.text, borderColor: theme.colors.text },
  choiceText: { color: theme.colors.soft, fontWeight: "900", textAlign: "center" },
  choiceTextActive: { color: theme.colors.bg },
  primaryButton: { backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, alignItems: "center", paddingVertical: 13 },
  searchPrimaryButton: { backgroundColor: "rgba(79,124,255,0.68)", borderWidth: 1, borderColor: "rgba(143,174,255,0.34)" },
  disabledButton: { opacity: 0.65 },
  primaryButtonText: { color: "#ffffff", fontWeight: "900", fontSize: 15 },
  buttonLoadingContent: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  secondaryButton: { alignItems: "center", paddingVertical: 8 },
  secondaryButtonText: { color: theme.colors.muted, fontWeight: "900" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 8 },
  chipActive: { backgroundColor: theme.colors.text, borderColor: theme.colors.text },
  chipText: { color: theme.colors.text, fontWeight: "800" },
  chipTextActive: { color: theme.colors.bg },
  authMessage: { color: theme.colors.soft, fontWeight: "900", lineHeight: 20 },
  authHint: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginTop: -6 },
  suggestionPanel: { gap: 6 },
  suggestionList: { maxHeight: 96 },
  suggestionListContent: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 4 },
  suggestionTitle: { width: "100%", color: theme.colors.soft, fontWeight: "900", marginBottom: 2 },
  suggestionHint: { color: theme.colors.muted, fontWeight: "800", lineHeight: 20 },
  citySuggestionDropdown: { marginTop: -10, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 14, backgroundColor: theme.colors.panel, overflow: "hidden" },
  citySuggestionOption: { minHeight: 44, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.line },
  citySuggestionPin: { color: theme.colors.accent, fontSize: 17, fontWeight: "900" },
  citySuggestionText: { color: theme.colors.text, fontSize: 14, fontWeight: "800", flex: 1 },
  switchText: { color: theme.colors.muted, textAlign: "center", fontWeight: "900", paddingVertical: 8 }
});
