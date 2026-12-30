import { openStoreReview } from "../utils/storeReview";
import { MemberRatingsSheet } from "../components/MemberRatingsSheet";
import React, { useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { ActivityIndicator, Alert, AppState, Image, ImageSourcePropType, Linking, Modal, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, useColorScheme, View } from "react-native";
import { createSupportTicket, getHousingActivity, getMobileNotificationPreferences, getMobileNotificationTestStatus, getRentalBookings, getRideActivitySummary, MobileNotificationPreferences, requestAccountDeletion as submitAccountDeletionRequest, sendMobileNotificationTest, updateDiceBearAvatar, updateMobileNotificationPreferences, updateMobileProfile } from "../api/client";
import { UserAvatar } from "../components/UserAvatar";
import { AvatarMotion } from "../components/AvatarMotion";
import { appAssets } from "../assets";
import { SectionHeader } from "../components/SectionHeader";
import { DateTimeField, todayLocalIso } from "../components/DateTimeField";
import { isLightAppearance, theme } from "../theme";
import { useResponsiveLayout } from "../utils/layout";
import { BootstrapPayload } from "../types";
import { pickCompressedImages } from "../utils/imageUpload";
import { syncChatIdentityRecovery } from "../utils/chatRecovery";
import { avatarInitials } from "../utils/text";
import { useLanguage } from "../i18n";
import { compactRideRoute } from "../utils/rideLabels";

type Props = {
  data: BootstrapPayload | null;
  onLogin: () => void;
  onLogout: () => void;
  onProfileUpdated: (user: BootstrapPayload["user"]) => void;
  onOpenHousing?: () => void;
  onEditHousing?: (postId: string) => Promise<void> | void;
  onOpenRide?: (target?: "workspace" | "requests" | "listings", rideId?: string, edit?: boolean) => void;
  onOpenServices?: (bookingId?: string) => void;
  onOpenMessenger?: () => void;
  onOpenStaffPickup?: () => void;
  getPushToken?: () => string;
  openProfileDetails?: boolean;
  onProfileDetailsOpened?: () => void;
};

const SUPPORT_TOPICS = ["App problem", "Account", "Payment", "Housing", "Carpool", "Rental", "Safety"];
function useAccountHistory<T>(userId: number | undefined, load: () => Promise<T[]>) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ userId: number; attempt: number; rows: T[]; failed: boolean }>();
  useEffect(() => {
    if (!userId) {
      setResult(undefined);
      return;
    }
    let cancelled = false;
    void load().then(rows => {
      if (!cancelled) setResult({ userId, attempt, rows, failed: false });
    }, () => {
      if (!cancelled) setResult({ userId, attempt, rows: [], failed: true });
    });
    return () => { cancelled = true; };
  }, [userId, load, attempt]);
  const current = result?.userId === userId && result?.attempt === attempt ? result : undefined;
  return { rows: current?.rows ?? [], loading: Boolean(userId && !current), failed: current?.failed, retry: () => retry(n => n + 1) };
}

type AccountHistorySection = "housing" | "carpool" | "rentals";
type CarpoolHistoryView = "listings" | "requests";
type CharacterCreatorTab = "look" | "photo" | "scene";
type AccountHistoryItem = { id: string; sourceId: string; title: string; meta: string; status: string; current: boolean; kind: string; editable: boolean };
const PAST_RIDE_STATUSES = new Set(["COMPLETED", "CANCELLED", "CANCELED", "EXPIRED", "DECLINED"]);
const PAST_RENTAL_STATUSES = new Set(["COMPLETED", "CANCELLED", "CANCELED", "RETURNED", "EXPIRED_HOLD"]);
const profileDraftKey = (userId: number) => `fairfares.mobile.profileDraft.${userId}`;
const DICEBEAR_AVATAR_BACKGROUNDS = ["b6ead8", "c9e4ff", "fde1d7", "f7e6ba", "ddd6fe", "d1fae5"];
const PUSH_TE = {
  chitthi: ["చిట్టి మెసేజ్‌లు", "అలర్ట్‌లు ఆపినా చిట్టిలో మెసేజ్‌లు వస్తాయి."],
  housing: ["ఇళ్లు, రూములు", "మీకు సరిపోయే లిస్టింగ్ దొరికినప్పుడు."],
  carpool: ["కార్‌పూల్", "రైడ్‌లు, రిక్వెస్ట్‌ల గురించి అప్‌డేట్లు."],
  rentals: ["కారు రెంటల్", "మీ బుకింగ్‌కి సంబంధించిన అప్‌డేట్లు."],
  support: ["సపోర్ట్", "సపోర్ట్ టీమ్ నుంచి రిప్లై వచ్చినప్పుడు."],
  marketing: ["ఆఫర్లు", "ఇవి ఫోన్ అలర్ట్‌లు మాత్రమే. ఈమెయిల్ సెట్టింగ్స్ వేరు."]
};
const PUSH_CATEGORIES: { key: keyof MobileNotificationPreferences; title: string; copy: string }[] = [
  { key: "chitthi", title: "Chitthi messages", copy: "Messages still arrive in Chitthi when alerts are off." },
  { key: "housing", title: "Housing", copy: "For listing and match alerts when available." },
  { key: "carpool", title: "Carpool", copy: "Ride and request updates." },
  { key: "rentals", title: "Rentals", copy: "Booking updates." },
  { key: "support", title: "Support", copy: "For support alerts when available." },
  { key: "marketing", title: "Offers and deals", copy: "Optional push alerts. Marketing emails are separate." }
];

function firstInitial(name = "") {
  return Array.from(avatarInitials(name, "F"))[0] || "F";
}

export function ProfileScreen({
  data,
  onLogin,
  onLogout,
  onProfileUpdated,
  onOpenHousing,
  onEditHousing,
  onOpenRide,
  onOpenServices,
  onOpenMessenger,
  onOpenStaffPickup,
  getPushToken,
  openProfileDetails = false,
  onProfileDetailsOpened
}: Props) {
  const { language, setLanguage, t } = useLanguage();
  const isLight = isLightAppearance(useColorScheme());
  const user = data?.user;
  const layout = useResponsiveLayout();
  const [name, setName] = useState(user?.name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [chatPhoneDiscoverable, setChatPhoneDiscoverable] = useState(Boolean(user?.chatPhoneDiscoverable));
  const [mapProfile, setMapProfile] = useState({
    localCity: user?.localCity || "", relocationCity: user?.relocationCity || "",
    relocationCompany: user?.relocationCompany || "",
  });
  const [dateOfBirth, setDateOfBirth] = useState(user?.dateOfBirth || "");
  const [profilePhoto, setProfilePhoto] = useState(user?.profilePhotoUrl || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [savingMode, setSavingMode] = useState<"photo" | "details" | "avatar" | "">("");
  const profileMutationRunningRef = useRef(false);
  const currentProfileUserIdRef = useRef(Number(user?.id || 0));
  currentProfileUserIdRef.current = Number(user?.id || 0);
  const saving = Boolean(savingMode);
  const [profileDirty, setProfileDirty] = useState(false);
  const draftUserIdRef = useRef<number | null>(null);
  const carpool = useAccountHistory(user?.id, () => getRideActivitySummary(20, 0).then((result) => result.rides));
  const housing = useAccountHistory(user?.id, getHousingActivity);
  const rentals = useAccountHistory(user?.id, getRentalBookings);
  const rideActivity = carpool.rows;
  const housingActivity = housing.rows;
  const rentalActivity = rentals.rows;
  const [historySection, setHistorySection] = useState<AccountHistorySection | null>(null);
  const [carpoolHistoryView, setCarpoolHistoryView] = useState<CarpoolHistoryView>("listings");
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [profileDetailsOpen, setProfileDetailsOpen] = useState(false);
  const [characterAvatarSet, setCharacterAvatarSet] = useState(0);
  const [characterChoice, setCharacterChoice] = useState(0);
  const [characterBackground, setCharacterBackground] = useState(DICEBEAR_AVATAR_BACKGROUNDS[0]);
  const [characterCreatorTab, setCharacterCreatorTab] = useState<CharacterCreatorTab | null>(null);
  const [characterPreviewDirty, setCharacterPreviewDirty] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportTopic, setSupportTopic] = useState(SUPPORT_TOPICS[0]);
  const [supportMessage, setSupportMessage] = useState("");
  const [supportUrgent, setSupportUrgent] = useState(false);
  const [supportSending, setSupportSending] = useState(false);
  const [notificationPreferences, setNotificationPreferences] = useState<MobileNotificationPreferences | null>(null);
  const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false);
  const [notificationPreferencesError, setNotificationPreferencesError] = useState(false);
  const [notificationPreferenceSaving, setNotificationPreferenceSaving] = useState<keyof MobileNotificationPreferences | null>(null);
  const [notificationTestSending, setNotificationTestSending] = useState(false);
  const [systemAlertsEnabled, setSystemAlertsEnabled] = useState<boolean | null>(null);
  const history = historySection === "housing" ? housing : historySection === "rentals" ? rentals : carpool;
  const [historyOpeningId, setHistoryOpeningId] = useState("");

  useEffect(() => {
    if (!openProfileDetails || !user) return;
    setProfileDetailsOpen(true);
    onProfileDetailsOpened?.();
  }, [onProfileDetailsOpened, openProfileDetails, user]);

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (draftUserIdRef.current === nextUserId && profileDirty) return;
    draftUserIdRef.current = nextUserId;
    setName(user?.name || "");
    setEmail(user?.email || "");
    setPhone(user?.phone || "");
    setChatPhoneDiscoverable(Boolean(user?.chatPhoneDiscoverable));
    setMapProfile({ localCity: user?.localCity || "", relocationCity: user?.relocationCity || "",
      relocationCompany: user?.relocationCompany || "" });
    setDateOfBirth(user?.dateOfBirth || "");
    setProfilePhoto(user?.profilePhotoUrl || "");
    setCurrentPassword("");
    setProfileDirty(false);
  }, [profileDirty, user?.id, user?.name, user?.email, user?.phone, user?.chatPhoneDiscoverable, user?.dateOfBirth, user?.profilePhotoUrl, user?.localCity, user?.relocationCity, user?.relocationCompany]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    AsyncStorage.getItem(profileDraftKey(user.id)).then((saved) => {
      if (cancelled || !saved) return;
      try {
        const draft = JSON.parse(saved) as { mapProfile?: typeof mapProfile; name?: string; email?: string; phone?: string; chatPhoneDiscoverable?: boolean; dateOfBirth?: string };
        setName(draft.name ?? user.name ?? "");
        setEmail(draft.email ?? user.email ?? "");
        setPhone(draft.phone ?? user.phone ?? "");
        setChatPhoneDiscoverable(draft.chatPhoneDiscoverable ?? Boolean(user.chatPhoneDiscoverable));
        if (draft.mapProfile) setMapProfile(draft.mapProfile);
        setDateOfBirth(draft.dateOfBirth ?? user.dateOfBirth ?? "");
        // The server photo is authoritative. Persisting a photo data URL or an
        // old versioned URL here could overwrite the current avatar after a
        // relaunch even though every other screen had already refreshed.
        setProfilePhoto(user.profilePhotoUrl ?? "");
        setProfileDirty(true);
      } catch {
        void AsyncStorage.removeItem(profileDraftKey(user.id));
      }
    });
    return () => { cancelled = true; };
  }, [user?.id]);

  useEffect(() => {
    let cancelled = false;
    setNotificationSettingsOpen(false);
    setNotificationPreferences(null);
    setNotificationPreferencesError(false);
    if (!user?.id) return;
    getMobileNotificationPreferences()
      .then((result) => {
        if (!cancelled) setNotificationPreferences(result.preferences);
      })
      .catch(() => {
        if (!cancelled) setNotificationPreferencesError(true);
      });
    return () => { cancelled = true; };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || Platform.OS === "web") return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const permission = await Notifications.getPermissionsAsync();
        const iosAlertsHidden = Platform.OS === "ios" && Boolean(permission.ios) && !(
          permission.ios?.allowsAlert || permission.ios?.allowsDisplayInNotificationCenter || permission.ios?.allowsDisplayOnLockScreen
        );
        const androidAlertsHidden = Platform.OS === "android" && typeof permission.android?.importance === "number"
          && permission.android.importance <= Notifications.AndroidImportance.NONE;
        if (!cancelled) setSystemAlertsEnabled(permission.status === "granted" && !iosAlertsHidden && !androidAlertsHidden);
      } catch {
        if (!cancelled) setSystemAlertsEnabled(null);
      }
    };
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => { cancelled = true; subscription.remove(); };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !profileDirty) return;
    const timer = setTimeout(() => {
      void AsyncStorage.setItem(profileDraftKey(user.id), JSON.stringify({ mapProfile, name, email, phone, chatPhoneDiscoverable, dateOfBirth }));
    }, 250);
    return () => clearTimeout(timer);
  }, [mapProfile, chatPhoneDiscoverable, dateOfBirth, email, name, phone, profileDirty, user?.id]);

  const displayName = user?.name || "FairFares Guest";
  const accountPhoneBadge = user?.phone ? `${t("phone")} ✓` : t("phone");
  const emailChanged = Boolean(user && email.trim().toLowerCase() !== user.email.trim().toLowerCase());
  const sensitiveChanged = Boolean(user && (
    emailChanged
    || phone.replace(/\D/g, "") !== String(user.phone || "").replace(/\D/g, "")
  ));
  const completingInitialPhone = Boolean(user && !String(user.phone || "").replace(/\D/g, "") && phone.replace(/\D/g, ""));
  const canSaveProfile = Boolean(user && profileDirty && name.trim() && email.trim() && (!sensitiveChanged || completingInitialPhone || currentPassword.trim()) && !saving);
  const accountHistoryItems = useMemo<AccountHistoryItem[]>(() => {
    if (historySection === "housing") return housingActivity.map((post) => ({
      id: post.id,
      sourceId: post.id,
      title: post.title,
      meta: `${post.location} · ${post.modeLabel}`,
      status: post.expiryLabel,
      current: post.status === "ACTIVE" && post.expiryLabel !== "Expired",
      kind: /need|looking|request/i.test(post.modeLabel) ? "Request" : "Listing",
      editable: true
    }));
    if (historySection === "carpool") return rideActivity.filter((ride) => carpoolHistoryView === "listings"
      ? ride.activityRole === "MINE" && ride.role === "DRIVER"
      : !(ride.activityRole === "MINE" && ride.role === "DRIVER")
    ).map((ride) => {
      const status = String(ride.dispatchStatus || ride.status || "Active").replaceAll("_", " ");
      const requestType = ride.activityRole === "DRIVER_NOTIFICATION" ? "Received request" : "Your request";
      return {
        id: `${ride.activityRole || "ride"}-${ride.id}`,
        sourceId: ride.id,
        title: compactRideRoute(ride.origin, ride.destination),
        meta: [carpoolHistoryView === "requests" ? requestType : "Seat listing", ride.pickupDate || ride.startDate, ride.pickupTime].filter(Boolean).join(" · ") || "Timing open",
        status,
        current: !PAST_RIDE_STATUSES.has(status.toUpperCase()) && !ride.isExpired,
        kind: carpoolHistoryView === "listings" ? "Listing" : "Request",
        editable: ride.activityRole === "MINE" && ["LISTED", "PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status.toUpperCase())
      };
    });
    if (historySection === "rentals") return rentalActivity.map((booking) => {
      const status = String(booking.statusLabel || booking.status || "Current").replaceAll("_", " ");
      return {
        id: String(booking.id),
        sourceId: String(booking.id),
        title: booking.carName || "Rental car",
        meta: [booking.pickupDate, booking.pickupLocation].filter(Boolean).join(" · "),
        status,
        current: !PAST_RENTAL_STATUSES.has(String(booking.status || "").toUpperCase()),
        kind: "Booking",
        editable: true
      };
    });
    return [];
  }, [carpoolHistoryView, historySection, housingActivity, rentalActivity, rideActivity]);
  const currentHistoryItems = accountHistoryItems.filter((item) => item.current);
  const previousHistoryItems = accountHistoryItems.filter((item) => !item.current);
  const historyTitle = historySection === "housing" ? "Your listings" : historySection === "carpool" ? "Carpool history" : "Rental car history";
  const historyAction = historySection === "housing" ? onOpenHousing : historySection === "carpool" ? onOpenRide : onOpenServices;
  const profileLinks: Array<{ title: string; copy: string; icon?: ImageSourcePropType; glyph?: string; fullColor?: boolean; onPress?: () => void; requiresUser?: boolean; danger?: boolean }> = [
    ...((user?.isStaff || user?.isAdmin) && onOpenStaffPickup ? [{ title: t("rentalHandoffs"), copy: "Review customer pickup and return evidence", glyph: "✓", onPress: onOpenStaffPickup }] : []),
    { title: t("services"), copy: `${t("carRental")} · FairFares`, icon: appAssets.navServices, onPress: () => onOpenServices?.() },
    { title: t("housing"), copy: t("yourListings"), icon: appAssets.serviceHome, onPress: () => user ? setHistorySection("housing") : onLogin() },
    { title: t("carpool"), copy: t("yourListings"), icon: appAssets.carpoolProfile, fullColor: true, onPress: () => { if (!user) return onLogin(); setCarpoolHistoryView("listings"); setHistorySection("carpool"); } },
    { title: t("carRental"), copy: `${t("current")} · ${t("previous")}`, glyph: "🔑", onPress: () => user ? setHistorySection("rentals") : onLogin() },
    { title: t("chitthi"), copy: `${t("current")} · ${t("previous")}`, icon: appAssets.chittiMascot, fullColor: true, onPress: onOpenMessenger },
    { title: t("reportIssue"), copy: t("supportSafety"), icon: appAssets.serviceSupport, onPress: () => user ? setSupportOpen(true) : onLogin() },
    { title: t("terms"), copy: t("termsCopy"), glyph: "§", onPress: () => void Linking.openURL("https://www.fairfare.space/terms") },
    { title: t("guidelines"), copy: t("guidelinesCopy"), glyph: "♢", onPress: () => void Linking.openURL("https://www.fairfare.space/community-guidelines") },
    { title: t("privacy"), copy: t("privacyCopy"), icon: appAssets.serviceEye, onPress: () => void Linking.openURL("https://www.fairfare.space/privacy") },
    { title: t("deleteAccount"), copy: t("deleteAccountCopy"), glyph: "⌫", requiresUser: true, danger: true, onPress: requestAccountDeletion }
  ];

  function requestAccountDeletion() {
    if (!user) {
      onLogin();
      return;
    }
    Alert.alert(
      "Request account deletion?",
      "FairFares will verify the request, close access, and delete data that is not legally required for bookings, payments, safety, fraud prevention, or disputes.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Request deletion",
          style: "destructive",
          onPress: async () => {
            try {
              const result = await submitAccountDeletionRequest("DELETE");
              Alert.alert("Deletion request received", `${result.request.requestId}\nDue by ${result.request.deletionDueAt} UTC. A confirmation was sent to your account email.`);
            } catch (error) {
              Alert.alert("Request not sent", error instanceof Error ? error.message : "Please try again.", [
                { text: "Cancel", style: "cancel" },
                { text: "Email support", onPress: () => void Linking.openURL("mailto:hello@fairfare.space?subject=FairFares%20account%20deletion%20request") }
              ]);
            }
          }
        }
      ]
    );
  }

  async function choosePhoto() {
    if (!user) {
      onLogin();
      return;
    }
    if (profileMutationRunningRef.current) return;
    profileMutationRunningRef.current = true;
    setSavingMode("photo");
    const operationUserId = Number(user.id || 0);
    const previousPhoto = profilePhoto;
    let selectedPhoto = "";
    try {
      const picked = await pickCompressedImages(1, 720, 0.7);
      selectedPhoto = picked[0] || "";
      if (selectedPhoto && currentProfileUserIdRef.current === operationUserId) {
        // Show the selected image immediately, then replace the local data URL
        // with the authoritative versioned server URL. Requiring a second Save
        // tap left the Account header updated while the bottom tab, Chitthi,
        // and testimonials correctly continued showing the older saved photo.
        setProfilePhoto(selectedPhoto);
        const payload = await updateMobileProfile({ profilePhoto: selectedPhoto });
        if (currentProfileUserIdRef.current !== operationUserId || Number(payload.user?.id || 0) !== operationUserId) return;
        setProfilePhoto(payload.user?.profilePhotoUrl || "");
        onProfileUpdated(payload.user);
        Alert.alert("Profile photo updated", "Your new photo is now used across FairFares.");
      }
    } catch (error) {
      if (currentProfileUserIdRef.current !== operationUserId) return;
      setProfilePhoto((current) => !selectedPhoto || current === selectedPhoto ? previousPhoto : current);
      const reason = error instanceof Error ? error.message : "Could not save your profile photo.";
      if (reason === "PHOTO_LIBRARY_SETTINGS_REQUIRED") {
        Alert.alert("Photo access is off", "Allow FairFares to select photos in Settings, then try again.", [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => void Linking.openSettings() }
        ]);
      } else {
        Alert.alert("Photo not saved", reason);
      }
    } finally {
      profileMutationRunningRef.current = false;
      setSavingMode("");
    }
  }

  function characterAvatarPreview(seed: string, backgroundColor: string) {
    return `/api/mobile/profile/avatar/preview?seed=${encodeURIComponent(seed)}&backgroundColor=${encodeURIComponent(backgroundColor)}`;
  }

  async function chooseCharacterAvatar(seed: string, backgroundColor: string) {
    if (!user || profileMutationRunningRef.current) return;
    profileMutationRunningRef.current = true;
    setSavingMode("avatar");
    try {
      const payload = await updateDiceBearAvatar({ seed, backgroundColor });
      if (Number(payload.user?.id || 0) !== Number(user.id || 0)) return;
      setProfilePhoto(payload.user?.profilePhotoUrl || "");
      onProfileUpdated(payload.user);
      setCharacterPreviewDirty(false);
      Alert.alert("Character updated", "Your FairFares character is now used across the app.");
    } catch (error) {
      Alert.alert("Character not saved", error instanceof Error ? error.message : "Please try again.");
    } finally {
      profileMutationRunningRef.current = false;
      setSavingMode("");
    }
  }

  async function saveProfile() {
    if (!user) {
      onLogin();
      return;
    }
    if (profileMutationRunningRef.current) return;
    profileMutationRunningRef.current = true;
    setSavingMode("details");
    const operationUserId = Number(user.id || 0);
    try {
      const phoneChanged = phone.replace(/\D/g, "") !== String(user.phone || "").replace(/\D/g, "");
      const payload = await updateMobileProfile({
        name,
        email,
        phone,
        chatPhoneDiscoverable,
        ...mapProfile,
        confirmCurrentCity: true,
        dateOfBirth,
        currentPassword,
      });
      if (currentProfileUserIdRef.current !== operationUserId || Number(payload.user?.id || 0) !== operationUserId) return;
      draftUserIdRef.current = payload.user?.id ?? user.id;
      setName(payload.user?.name || "");
      setEmail(payload.user?.email || "");
      setPhone(payload.user?.phone || "");
      setChatPhoneDiscoverable(Boolean(payload.user?.chatPhoneDiscoverable));
      setDateOfBirth(payload.user?.dateOfBirth || "");
      setProfilePhoto(payload.user?.profilePhotoUrl || "");
      onProfileUpdated(payload.user);
      setProfileDirty(false);
      void AsyncStorage.removeItem(profileDraftKey(user.id));
      if (payload.activationRequired) {
        Alert.alert("Verify your new email", payload.message || "Please activate your new email before logging in again.");
        onLogout();
      } else {
        if (phoneChanged && currentPassword) {
          await syncChatIdentityRecovery(Number(payload.user?.id || user.id), currentPassword).catch(() => undefined);
        }
        setCurrentPassword("");
        Alert.alert("Profile updated", payload.message || "Your FairFares profile was saved.");
      }
    } catch (error) {
      if (currentProfileUserIdRef.current !== operationUserId) return;
      Alert.alert("Profile not saved", error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      profileMutationRunningRef.current = false;
      setSavingMode("");
    }
  }

  async function submitIssue() {
    if (supportMessage.trim().length < 10) {
      Alert.alert("Add more detail", "Please describe what happened in at least 10 characters.");
      return;
    }
    setSupportSending(true);
    try {
      const result = await createSupportTicket(null, supportTopic, supportMessage.trim(), supportUrgent);
      setSupportOpen(false);
      setSupportMessage("");
      setSupportUrgent(false);
      Alert.alert("Issue reported", `${result.ticketId}\nPriority ${result.priority} · ${result.sla}`);
    } catch (error) {
      Alert.alert("Report not sent", error instanceof Error ? error.message : "Please try again.", [
        { text: "Cancel", style: "cancel" },
        { text: "Email support", onPress: () => void Linking.openURL("mailto:hello@fairfare.space?subject=FairFares%20support%20request") }
      ]);
    } finally {
      setSupportSending(false);
    }
  }

  async function changePushPreference(key: keyof MobileNotificationPreferences, enabled: boolean) {
    const userId = Number(user?.id || 0);
    if (!userId || !notificationPreferences || notificationPreferenceSaving) return;
    setNotificationPreferenceSaving(key);
    try {
      const result = await updateMobileNotificationPreferences({ [key]: enabled });
      if (currentProfileUserIdRef.current === userId) setNotificationPreferences(result.preferences);
    } catch (error) {
      if (currentProfileUserIdRef.current === userId) {
        Alert.alert((language === "te" ? "సెట్టింగ్ సేవ్ కాలేదు" : "Preference not saved"), language === "te" ? "ఫోన్ సెట్టింగ్స్ చూసి మళ్లీ ప్రయత్నించండి." : error instanceof Error ? error.message : "Please try again.");
      }
    } finally {
      setNotificationPreferenceSaving(null);
    }
  }

  async function sendNotificationTest() {
    if (!user?.id || notificationTestSending) return;
    setNotificationTestSending(true);
    try {
      // Test precisely the installation that initiated this action.  A
      // notification preference test should never spam an account's old
      // phones or make a broad test look like a confirmed delivery.
      const token = getPushToken?.()?.trim();
      if (!token) {
        Alert.alert((language === "te" ? "ఈ ఫోన్ ఇంకా రిజిస్టర్ కాలేదు" : "This device is not registered"), (language === "te" ? "నోటిఫికేషన్లు ఆన్ చేసి FairFares మళ్లీ తెరవండి. టెస్ట్ అలర్ట్ పంపలేదు." : "Allow notifications and reopen FairFares, then try again. No alert was sent."));
        return;
      }
      const result = await sendMobileNotificationTest("general", Platform.OS, token);
      const queued = Number(result.queuedDevices || 0);
      if (!queued) {
        const simulatorPushLimitation = Platform.OS === "ios" && !Device.isDevice;
        Alert.alert(
          simulatorPushLimitation ? (language === "te" ? "టెస్ట్ చేయడానికి ఐఫోన్ కావాలి" : "Push testing needs an iPhone") : (language === "te" ? "ఈ ఫోన్ ఇంకా రిజిస్టర్ కాలేదు" : "This device is not registered"),
          simulatorPushLimitation
            ? (language === "te" ? "సిమ్యులేటర్‌లో టెస్ట్ చేయలేకపోయాం. మీ ఐఫోన్‌లో ప్రయత్నించండి." : "This iOS Simulator could not obtain an Apple push token. Test on an installed FairFares build on a real iPhone to verify remote notifications.")
            : language === "te" ? "ఫోన్ సెట్టింగ్స్ చూసి మళ్లీ ప్రయత్నించండి." : result.message || "Open FairFares again, allow phone notifications, then retry."
        );
        return;
      }
      const delivery = result.deliveries?.[0];
      if (delivery?.status === "FAILED" || delivery?.status === "DISABLED") {
        Alert.alert(
          (language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపడం కుదరలేదు" : "Alert provider rejected the test"),
          language === "te" ? "ఫోన్ సెట్టింగ్స్ చూసి మళ్లీ ప్రయత్నించండి." : delivery.error || "FairFares could not deliver an alert to this device."
        );
        return;
      }
      // Expo's ticket is only an acknowledgement. Its receipt generally
      // arrives a few seconds later and contains the meaningful APNs/FCM
      // result, so wait for it before telling the member this device works.
      if (result.diagnosticId && (delivery?.status === "ACCEPTED" || delivery?.status === "DELIVERED")) {
        await new Promise((resolve) => setTimeout(resolve, 18_000));
        const status = await getMobileNotificationTestStatus(result.diagnosticId);
        const settled = status.devices?.[0];
        if (settled?.status === "FAILED" || settled?.status === "DISABLED") {
          Alert.alert(
            (language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపడం కుదరలేదు" : "Alert provider rejected the test"),
            language === "te" ? "ఫోన్ సెట్టింగ్స్ చూసి మళ్లీ ప్రయత్నించండి." : settled.error || "Apple or Google rejected this device's notification configuration."
          );
          return;
        }
        if (settled?.status === "DELIVERED") {
          Alert.alert((language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపాం" : "Test alert delivered"), (language === "te" ? "మీ ఫోన్‌లో నోటిఫికేషన్లు చూడండి." : "FairFares handed the alert to this device. Check the notification shade."));
          return;
        }
      }
      Alert.alert(
        (language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపుతున్నాం" : "Test alert queued"),
        (language === "te" ? "ఇంకా కన్ఫర్మేషన్ రాలేదు. కాసేపయ్యాక మళ్లీ ప్రయత్నించండి." : "The alert is still waiting for the notification provider. Try again in a moment.")
      );
    } catch (error) {
      Alert.alert((language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపలేకపోయాం" : "Test could not be sent"), language === "te" ? "ఫోన్ సెట్టింగ్స్ చూసి మళ్లీ ప్రయత్నించండి." : error instanceof Error ? error.message : "Please try again.");
    } finally {
      setNotificationTestSending(false);
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: layout.navClearance }
      ]}
      showsVerticalScrollIndicator={false}
      stickyHeaderIndices={user ? [0] : undefined}
    >
      {user ? (
        <View style={styles.accountAvatarStudioSticky}>
          <View style={styles.accountAvatarStudioIdentity}>
            <AvatarMotion style={[styles.avatar, styles.accountAvatarStudioIdentityAvatar]}>
              <UserAvatar photoUrl={profilePhoto} style={styles.avatarImage} imageStyle={styles.avatarImage} fallback={<Text style={styles.avatarText}>{firstInitial(displayName)}</Text>} />
            </AvatarMotion>
            <View style={styles.accountAvatarStudioIdentityCopy}>
              <Text style={styles.accountAvatarStudioName} numberOfLines={1}>{displayName}</Text>
              <View style={styles.accountAvatarStudioStatusRow}>
                <Text style={styles.accountAvatarStudioPhone}>{accountPhoneBadge}</Text>
              </View>
            </View>
            <Text style={styles.accountAvatarStudioAccountLabel}>{t("account").toUpperCase()}</Text>
          </View>
        </View>
      ) : null}
      {!user ? <View style={styles.hero}>
        <View style={styles.heroCopy}>
          <SectionHeader eyebrow={t("account")} title={displayName} />
          <View style={styles.badgeRow}>
            <View style={styles.badge}><Text style={styles.badgeText}>{accountPhoneBadge}</Text></View>
          </View>
        </View>
        <AvatarMotion style={styles.avatar}><TouchableOpacity style={styles.avatarTouchTarget} onPress={choosePhoto} disabled={saving}>
          <UserAvatar
            photoUrl={profilePhoto}
            style={styles.avatarImage}
            imageStyle={styles.avatarImage}
            fallback={<Text style={styles.avatarText}>{firstInitial(displayName)}</Text>}
          />
          {savingMode === "photo" ? <View style={styles.avatarLoading}><ActivityIndicator color="#fff" /></View> : null}
        </TouchableOpacity></AvatarMotion>
      </View> : null}

      {user ? (
        <View style={styles.accountAvatarStudioBody}>
          <View style={styles.accountAvatarStudioHeader}>
            <View>
              <Text style={styles.accountAvatarStudioEyebrow}>{t("character").toUpperCase()}</Text>
              <Text style={styles.accountAvatarStudioTitle}>{t("chooseYourLook")}</Text>
            </View>
            <TouchableOpacity
              style={[styles.accountAvatarStudioSave, (saving || (characterCreatorTab !== "photo" && !characterPreviewDirty)) && styles.accountAvatarStudioSaveDisabled]}
              disabled={saving || (characterCreatorTab !== "photo" && !characterPreviewDirty)}
              onPress={() => characterCreatorTab === "photo" ? choosePhoto() : void chooseCharacterAvatar(`fairfares-${Number(user.id || 0)}-${characterAvatarSet}-${characterChoice}`, characterBackground)}
              accessibilityRole="button"
              accessibilityLabel={characterCreatorTab === "photo" ? "Upload profile photo" : "Save selected character"}
            >
              {saving ? <ActivityIndicator size="small" color="#06291e" /> : <Text style={styles.accountAvatarStudioSaveText}>{characterCreatorTab === "photo" ? "Upload" : characterPreviewDirty ? "Save" : "Choose"}</Text>}
            </TouchableOpacity>
          </View>
          <View style={[styles.characterCreatorStage, { backgroundColor: `#${characterBackground}` }]}>
            <View style={styles.characterCreatorHaloLarge} />
            <View style={styles.characterCreatorHaloSmall} />
            <AvatarMotion style={styles.characterCreatorPreviewMotion}>
              <UserAvatar
                photoUrl={!characterPreviewDirty && profilePhoto ? profilePhoto : characterCreatorTab === "photo" && profilePhoto ? profilePhoto : characterAvatarPreview(`fairfares-${Number(user.id || 0)}-${characterAvatarSet}-${characterChoice}`, characterBackground)}
                style={styles.characterCreatorPreview}
                imageStyle={styles.characterCreatorPreview}
                fallback={<ActivityIndicator size="large" color="#10243d" />}
              />
            </AvatarMotion>
          </View>
          <View style={styles.characterCreatorTabs} accessibilityRole="tablist">
            {([
              ["look", t("looks")],
              ["photo", t("photo")],
              ["scene", t("background")]
            ] as Array<[CharacterCreatorTab, string]>).map(([tab, label]) => {
              const selected = characterCreatorTab === tab;
              return <TouchableOpacity key={tab} style={[styles.characterCreatorTab, selected && styles.characterCreatorTabSelected]} onPress={() => setCharacterCreatorTab((current) => current === tab ? null : tab)} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={`${label} options`}><View style={[styles.characterCreatorTabMarker, selected && styles.characterCreatorTabMarkerSelected]} /><Text style={[styles.characterCreatorTabText, selected && styles.characterCreatorTabTextSelected]}>{label}</Text></TouchableOpacity>;
            })}
          </View>
          {characterCreatorTab ? <View style={styles.accountAvatarStudioControls}>
            {characterCreatorTab === "look" ? <>
              <Text style={styles.characterCreatorSheetTitle}>Try a new look</Text>
              <Text style={styles.characterCreatorSheetCopy}>Tap a look to preview it, then use Save above.</Text>
              <View style={styles.characterAvatarGrid}>{Array.from({ length: 6 }, (_, index) => { const seed = `fairfares-${Number(user.id || 0)}-${characterAvatarSet}-${index}`; const selected = index === characterChoice; return <TouchableOpacity key={seed} style={[styles.characterAvatarOption, selected && styles.characterAvatarOptionSelected]} onPress={() => { setCharacterChoice(index); setCharacterPreviewDirty(true); }} disabled={saving} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={`Preview character ${index + 1}`}><UserAvatar photoUrl={characterAvatarPreview(seed, characterBackground)} imageStyle={styles.characterAvatarImage} fallback={<Text style={styles.characterAvatarFallback}>◌</Text>} /></TouchableOpacity>; })}</View>
              <TouchableOpacity style={styles.characterShuffleButton} onPress={() => { setCharacterAvatarSet((current) => current + 1); setCharacterChoice(0); setCharacterPreviewDirty(true); }} disabled={saving} accessibilityRole="button"><Text style={styles.characterShuffleButtonText}>Shuffle looks</Text></TouchableOpacity>
            </> : null}
            {characterCreatorTab === "scene" ? <>
              <Text style={styles.characterCreatorSheetTitle}>Choose a scene</Text>
              <Text style={styles.characterCreatorSheetCopy}>Choose the background behind your character.</Text>
              <View style={styles.characterBackgroundRow}>{DICEBEAR_AVATAR_BACKGROUNDS.map((background) => { const selected = background === characterBackground; return <TouchableOpacity key={background} style={[styles.characterBackgroundOption, { backgroundColor: `#${background}` }, selected && styles.characterBackgroundOptionSelected]} onPress={() => { setCharacterBackground(background); setCharacterPreviewDirty(true); }} disabled={saving} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel="Choose character background" />; })}</View>
            </> : null}
            {characterCreatorTab === "photo" ? <>
              <Text style={styles.characterCreatorSheetTitle}>Use a profile photo</Text>
              <Text style={styles.characterCreatorSheetCopy}>A photo replaces the character across FairFares. You can choose a character again any time.</Text>
            </> : null}
          </View> : null}
        </View>
      ) : null}

      {!user ? (
        <View style={[styles.card, isLight && styles.flatLightCard]}>
          <Text style={styles.cardTitle}>{t("loginToPersonalize")}</Text>
          <Text style={styles.cardCopy}>{t("accountLoginCopy")}</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={onLogin}>
            <Text style={styles.primaryButtonText}>{t("login")} / {t("signUp")}</Text>
          </TouchableOpacity>
        </View>
      ) : (<>
        <View style={[styles.languageCard, isLight && styles.flatLightCard]}>
          <View style={styles.languageCopy}>
            <Text style={styles.cardTitle}>{t("language")}</Text>
            <Text style={styles.cardCopy}>{t("languageHint")}</Text>
          </View>
          <View style={styles.languageOptions} accessibilityRole="radiogroup">
            {(["en", "te"] as const).map((choice) => {
              const selected = language === choice;
              return <TouchableOpacity key={choice} style={[styles.languageOption, selected && styles.languageOptionSelected]} onPress={() => setLanguage(choice)} accessibilityRole="radio" accessibilityState={{ selected }} accessibilityLabel={choice === "en" ? "English" : "తెలుగు"}>
                <Text style={[styles.languageOptionText, selected && styles.languageOptionTextSelected]}>{choice === "en" ? t("english") : t("telugu")}</Text>
              </TouchableOpacity>;
            })}
          </View>
        </View>
        <View style={[styles.card, isLight && styles.flatLightCard]}>
          <TouchableOpacity
            style={styles.profileDetailsHeader}
            onPress={() => setProfileDetailsOpen((current) => !current)}
            accessibilityRole="button"
            accessibilityState={{ expanded: profileDetailsOpen }}
          >
            <View style={styles.profileDetailsHeaderCopy}>
              <Text style={styles.cardTitle}>{t("profileDetails")}</Text>
              <Text style={styles.profileDetailsSummary}>{profileDetailsOpen ? t("hidePersonalInfo") : t("profileSummary")}</Text>
            </View>
            <Text style={styles.profileDetailsChevron}>{profileDetailsOpen ? "⌃" : "⌄"}</Text>
          </TouchableOpacity>
          {profileDetailsOpen ? <>
            <Text style={styles.label}>{t("fullName")}</Text>
            <TextInput value={name} onChangeText={(value) => { setName(value); setProfileDirty(true); }} style={styles.input} placeholder={t("yourName")} placeholderTextColor={theme.colors.muted} />
            <Text style={styles.label}>{user.emailIsApplePrivateRelay ? "Apple private relay email" : t("email")}</Text>
            <TextInput value={email} onChangeText={(value) => { setEmail(value); setProfileDirty(true); }} style={styles.input} placeholder={t("email")} placeholderTextColor={theme.colors.muted} autoCapitalize="none" keyboardType="email-address" />
            {user.emailIsApplePrivateRelay ? <Text style={styles.securityNote}>You selected “Hide My Email” during Apple sign-in. Apple created this private forwarding address; messages sent here are forwarded to your Apple ID email.</Text> : null}
            <Text style={styles.label}>{t("phone")}</Text>
            <TextInput value={phone} onChangeText={(value) => { setPhone(value); setProfileDirty(true); }} style={styles.input} placeholder="Phone number, including +country code" placeholderTextColor={theme.colors.muted} keyboardType="phone-pad" autoComplete="tel" />
            {completingInitialPhone ? <Text style={styles.securityNote}>Include the country code, for example +1 303 555 0123 or +91 98765 43210.</Text> : null}
            <View style={styles.phoneDiscoveryRow}>
              <View style={styles.relocationPrivacyCopy}>
                <Text style={styles.relocationPrivacyTitle}>Find me from my phone number</Text>
                <Text style={styles.relocationPrivacyHint}>Only people who already have your number in their contacts can find your FairFares profile.</Text>
              </View>
              <Switch value={chatPhoneDiscoverable} onValueChange={(value) => { setChatPhoneDiscoverable(value); setProfileDirty(true); }} trackColor={{ false: theme.colors.line, true: theme.colors.brand }} thumbColor="#ffffff" accessibilityLabel="Let people with my phone number find me in Chitthi" />
            </View>
            <DateTimeField label={t("birthday")} value={dateOfBirth} mode="date" minimumDate="1906-01-01" maximumDate={todayLocalIso()} placeholder={t("addBirthday")} onChange={(value) => { setDateOfBirth(value); setProfileDirty(true); }} />
            <Text style={styles.cardCopy}>Used only for birthday greetings and optional offers. You can remove it anytime.</Text>
            {dateOfBirth ? <TouchableOpacity style={styles.secondaryButton} onPress={() => { setDateOfBirth(""); setProfileDirty(true); }}><Text style={styles.secondaryButtonText}>{t("removeBirthday")}</Text></TouchableOpacity> : null}
            {sensitiveChanged && !completingInitialPhone ? (
            <>
              <Text style={styles.securityNote}>{emailChanged
                ? (language === "te" ? "మీ ప్రస్తుత పాస్‌వర్డ్ ఇవ్వండి. తర్వాత మీ కొత్త ఇమెయిల్‌కు పంపిన లింక్‌తో వెరిఫై చేయండి." : "Enter your current password, then verify your new email using the link we send you.")
                : (language === "te" ? "ఫోన్ నంబర్ మార్చడానికి మీ ప్రస్తుత పాస్‌వర్డ్ ఇవ్వండి." : "Enter your current password to change your phone number.")}</Text>
              <Text style={styles.label}>Current password</Text>
              <TextInput value={currentPassword} onChangeText={(value) => { setCurrentPassword(value); setProfileDirty(true); }} style={styles.input} placeholder="Current password" placeholderTextColor={theme.colors.muted} secureTextEntry />
            </>
            ) : null}
            <View style={styles.actionRow}>
              <TouchableOpacity style={[styles.primaryButton, !canSaveProfile && styles.disabled]} onPress={saveProfile} disabled={!canSaveProfile}>
                <View style={styles.buttonContent}>{savingMode === "details" ? <ActivityIndicator size="small" color="#fff" /> : null}<Text style={styles.primaryButtonText}>{savingMode === "details" ? t("saving") : profileDirty && sensitiveChanged && !completingInitialPhone && !currentPassword.trim() ? "Password required" : profileDirty ? t("saveProfile") : t("saved")}</Text></View>
              </TouchableOpacity>
            </View>
          </> : null}
        </View>
      </>) }

      {profileLinks.filter(({ requiresUser }) => !requiresUser || user).map(({ title, copy, icon, glyph, fullColor, onPress, danger }) => (
        <TouchableOpacity key={title} style={[styles.menuRow, isLight && styles.flatLightCard]} onPress={onPress}>
          <View style={[styles.menuIconCircle, danger && styles.menuDangerIconCircle]}>
            {icon ? (
              <Image source={icon} style={[styles.menuIcon, fullColor && styles.menuIconFullColor]} resizeMode="contain" />
            ) : (
              <Text style={[styles.menuGlyph, danger && styles.menuDangerGlyph]}>{glyph}</Text>
            )}
          </View>
          <View style={styles.menuTextBlock}>
            <Text style={[styles.menuTitle, danger && styles.menuDangerTitle]}>{title}</Text>
            <Text style={styles.menuCopy}>{copy}</Text>
          </View>
          <Text style={styles.menuChevron}>›</Text>
        </TouchableOpacity>
      ))}
      {user ? (
        <TouchableOpacity style={[styles.menuRow, isLight && styles.flatLightCard]} onPress={() => setNotificationSettingsOpen(true)} accessibilityRole="button" accessibilityLabel="Notification settings">
          <View style={styles.menuIconCircle}><Text style={styles.menuGlyph}>♩</Text></View>
          <View style={styles.menuTextBlock}>
            <Text style={styles.menuTitle}>{t("notificationSettings")}</Text>
            <Text style={styles.menuCopy}>{t("notificationSettingsCopy")}</Text>
          </View>
          <Text style={styles.menuChevron}>›</Text>
        </TouchableOpacity>
      ) : null}
      {Platform.OS !== "web" && (
        <TouchableOpacity style={[styles.card, isLight && styles.flatLightCard]} accessibilityRole="link"
          onPress={() => void openStoreReview(language === "te")}>
          <View style={styles.profileDetailsHeader}>
            <View style={styles.profileDetailsHeaderCopy}>
              <Text style={styles.cardTitle}>{language === "te" ? "FairFaresకు రేటింగ్ ఇవ్వండి" : "Rate FairFares"}</Text>
              <Text style={styles.profileDetailsSummary}>{language === "te"
                ? (Platform.OS === "ios" ? "App Storeలో సమీక్ష రాయండి" : "Google Playలో సమీక్ష రాయండి")
                : (Platform.OS === "ios" ? "Write a review on the App Store" : "Write a review on Google Play")}</Text>
            </View>
            <Text style={styles.profileDetailsChevron}>↗</Text>
          </View>
        </TouchableOpacity>
      )}
      {user ? (<>
        <TouchableOpacity style={[styles.card, isLight && styles.flatLightCard]} onPress={() => setReviewsOpen(true)} accessibilityRole="button">
          <View style={styles.profileDetailsHeader}>
            <View style={styles.profileDetailsHeaderCopy}>
              <Text style={styles.cardTitle}>{language === "te" ? "నా రేటింగ్‌లు, సమీక్షలు" : "My ratings & reviews"}</Text>
              <Text style={styles.profileDetailsSummary}>{language === "te" ? "ప్రయాణాలు, చిట్టి, ఇతర సభ్యుల నుంచి మీకు వచ్చిన రేటింగ్‌లు" : "See ratings you received from rides, Chitthi and other interactions."}</Text>
            </View>
            <Text style={styles.profileDetailsChevron}>›</Text>
          </View>
        </TouchableOpacity>
        {reviewsOpen && <MemberRatingsSheet userId={user.id} memberName={user.name} visible onClose={() => setReviewsOpen(false)} />}
      </>) : null}
      {user ? (
        <TouchableOpacity style={styles.logoutButton} onPress={onLogout}>
          <Text style={styles.logoutText}>{t("logOut")}</Text>
        </TouchableOpacity>
      ) : null}
      <Modal visible={Boolean(user && notificationSettingsOpen)} transparent animationType="slide" onRequestClose={() => setNotificationSettingsOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.notificationSheet}>
            <View style={styles.supportHeader}>
              <View style={styles.supportHeaderCopy}>
                <Text style={styles.cardTitle}>{language === "te" ? "నోటిఫికేషన్ సెట్టింగ్స్" : "Notification settings"}</Text>
                <Text style={styles.cardCopy}>{language === "te" ? "మీకు ఏ అలర్ట్‌లు కావాలో ఎంచుకోండి. ఆపినా మెసేజ్‌లు, అప్‌డేట్లు యాప్‌లో కనిపిస్తాయి." : "Choose phone alerts by category. Messages and activity still appear in the app when alerts are off."}</Text>
              </View>
              <TouchableOpacity style={styles.closeButton} onPress={() => setNotificationSettingsOpen(false)} accessibilityRole="button" accessibilityLabel="Close notification settings">
                <Text style={styles.closeButtonText}>×</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.supportScroll} contentContainerStyle={styles.notificationContent} showsVerticalScrollIndicator={false}>
              {Platform.OS !== "web" && systemAlertsEnabled === false ? (
                <View style={styles.privacyRow}>
                  <View style={styles.privacyCopy}>
                    <Text style={styles.menuTitle}>{language === "te" ? "ఫోన్‌లో అలర్ట్‌లు ఆఫ్‌లో ఉన్నాయి" : "Phone alerts are off"}</Text>
                    <Text style={styles.menuCopy}>{language === "te" ? "ఫోన్ సెట్టింగ్స్‌లో FairFares నోటిఫికేషన్లు ఆన్ చేయండి." : "Enable FairFares notifications in your phone settings to see these alerts."}</Text>
                  </View>
                  <TouchableOpacity onPress={() => void Linking.openSettings()} accessibilityRole="button" accessibilityLabel="Open phone notification settings">
                    <Text style={styles.settingsLink}>{language === "te" ? "సెట్టింగ్స్ ›" : "Settings ›"}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {PUSH_CATEGORIES.map(({ key, title, copy }) => {
                if (language === "te") [title, copy] = PUSH_TE[key];
                return (
                <View style={styles.privacyRow} key={key}>
                  <View style={styles.privacyCopy}>
                    <Text style={styles.menuTitle}>{title}</Text>
                    <Text style={styles.menuCopy}>{copy}</Text>
                  </View>
                  {notificationPreferenceSaving === key || (!notificationPreferences && !notificationPreferencesError) ? <ActivityIndicator size="small" color={theme.colors.brand} /> : null}
                  <Switch
                    value={Boolean(notificationPreferences?.[key])}
                    onValueChange={(enabled) => void changePushPreference(key, enabled)}
                    disabled={!notificationPreferences || Boolean(notificationPreferenceSaving)}
                    accessibilityLabel={`${title} push notifications`}
                  />
                </View>
              ); })}
              {Platform.OS !== "web" ? (
                <TouchableOpacity
                  style={styles.notificationTestButton}
                  onPress={() => void sendNotificationTest()}
                  disabled={notificationTestSending}
                  accessibilityRole="button"
                  accessibilityLabel="Send a test notification to this device"
                >
                  {notificationTestSending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.notificationTestButtonText}>{language === "te" ? "టెస్ట్ నోటిఫికేషన్ పంపండి" : "Test this device"}</Text>}
                </TouchableOpacity>
              ) : null}
              {notificationPreferencesError ? <Text style={styles.cardCopy}>{language === "te" ? "సెట్టింగ్స్ లోడ్ కాలేదు. అకౌంట్ మళ్లీ తెరవండి." : "Could not load notification preferences. Close and reopen Account to try again."}</Text> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(historySection)} transparent animationType="slide" onRequestClose={() => setHistorySection(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.historySheet}>
            <View style={styles.supportHeader}>
              <View style={styles.supportHeaderCopy}>
                <Text style={styles.cardTitle}>{historyTitle}</Text>
                <Text style={styles.cardCopy}>{historySection === "housing" ? "Listings connected only to your FairFares account." : "Records connected only to your FairFares account."}</Text>
              </View>
              <TouchableOpacity style={styles.closeButton} onPress={() => setHistorySection(null)} accessibilityLabel="Close history">
                <Text style={styles.closeButtonText}>×</Text>
              </TouchableOpacity>
            </View>
            {historySection === "carpool" ? (
              <View style={styles.historyTabs} accessibilityRole="tablist">
                {(["listings", "requests"] as CarpoolHistoryView[]).map((view) => {
                  const active = carpoolHistoryView === view;
                  const count = view === "listings"
                    ? rideActivity.filter((ride) => ride.activityRole === "MINE" && ride.role === "DRIVER").length
                    : rideActivity.filter((ride) => !(ride.activityRole === "MINE" && ride.role === "DRIVER")).length;
                  return (
                    <TouchableOpacity key={view} style={[styles.historyTab, active && styles.historyTabActive]} onPress={() => setCarpoolHistoryView(view)} accessibilityRole="tab" accessibilityState={{ selected: active }}>
                      <Text style={[styles.historyTabText, active && styles.historyTabTextActive]}>{view === "listings" ? "Listings" : "Requests"}{!history.loading && !history.failed ? ` · ${count}` : ""}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            <ScrollView style={styles.historyScroll} contentContainerStyle={styles.historyContent} showsVerticalScrollIndicator={false}>
              {history.loading ? (
                <View style={styles.historyLoading} accessibilityRole="progressbar">
                  <ActivityIndicator size="large" color={theme.colors.brand} />
                  <Text style={styles.historyLoadingText}>{historySection === "housing" || (historySection === "carpool" && carpoolHistoryView === "listings")
                    ? (language === "te" ? "మీ లిస్టింగ్‌లు లోడ్ అవుతున్నాయి…" : "Loading your listings…")
                    : historySection === "rentals" ? "Loading your rentals…" : "Loading your requests…"}</Text>
                </View>
              ) : history.failed ? (
                <View style={styles.historyLoading}>
                  <Text style={styles.historyLoadingText}>{language === "te" ? "వివరాలు లోడ్ కాలేదు." : "Couldn’t load your activity."}</Text>
                  <TouchableOpacity accessibilityRole="button" onPress={history.retry}>
                    <Text style={styles.historyEditText}>{language === "te" ? "మళ్లీ ప్రయత్నించండి" : "Try again"}</Text>
                  </TouchableOpacity>
                </View>
              ) : <>
              <Text style={styles.historySectionTitle}>Current · {currentHistoryItems.length}</Text>
              {currentHistoryItems.length ? currentHistoryItems.map((item) => (
                <View key={`current-${item.id}`} style={styles.historyRow}>
                  <View style={styles.historyRowCopy}><Text style={styles.historyKind}>{item.kind} · Current</Text><Text style={styles.historyItemTitle}>{item.title}</Text><Text style={styles.historyItemMeta}>{item.meta}</Text></View>
                  <View style={styles.historyRowActions}><Text style={styles.historyCurrentBadge}>{item.status}</Text><TouchableOpacity style={styles.historyEditButton} disabled={Boolean(historyOpeningId)} onPress={() => void (async () => { setHistoryOpeningId(item.id); try { if (historySection === "housing") { await onEditHousing?.(item.sourceId); } else { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); historySection === "carpool" ? onOpenRide?.(carpoolHistoryView, item.sourceId, item.editable) : onOpenServices?.(item.sourceId); } setHistorySection(null); } finally { setHistoryOpeningId(""); } })()}>{historyOpeningId === item.id ? <ActivityIndicator size="small" color={theme.colors.brand} /> : <Text style={styles.historyEditText}>{item.editable ? "Edit" : "Manage"}</Text>}</TouchableOpacity></View>
                </View>
              )) : <Text style={styles.historyEmpty}>No current records.</Text>}
              <Text style={styles.historySectionTitle}>Expired / completed · {previousHistoryItems.length}</Text>
              {previousHistoryItems.length ? previousHistoryItems.map((item) => (
                <View key={`previous-${item.id}`} style={styles.historyRow}>
                  <View style={styles.historyRowCopy}><Text style={styles.historyKind}>{item.kind} · {item.status}</Text><Text style={styles.historyItemTitle}>{item.title}</Text><Text style={styles.historyItemMeta}>{item.meta}</Text></View>
                  <Text style={styles.historyPreviousBadge}>{item.status}</Text>
                </View>
              )) : <Text style={styles.historyEmpty}>No previous records yet.</Text>}
              </>}
            </ScrollView>
            <TouchableOpacity style={styles.historyManageButton} disabled={Boolean(historyOpeningId)} onPress={() => void (async () => { setHistoryOpeningId("manage"); try { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); historySection === "carpool" ? onOpenRide?.(carpoolHistoryView) : historyAction?.(); setHistorySection(null); } finally { setHistoryOpeningId(""); } })()}>
              <View style={styles.buttonContent}>{historyOpeningId === "manage" ? <ActivityIndicator size="small" color="#fff" /> : null}<Text style={styles.primaryButtonText}>Manage {historySection === "carpool" ? carpoolHistoryView : historySection === "rentals" ? "rentals" : "listings"}</Text></View>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={supportOpen} transparent animationType="slide" onRequestClose={() => setSupportOpen(false)}>
        <View style={[styles.modalBackdrop, styles.supportModalBackdrop]}>
          <View style={styles.supportSheet}>
            <View style={styles.supportHeader}>
              <View style={styles.supportHeaderCopy}>
                <Text style={styles.cardTitle}>Report an issue</Text>
                <Text style={styles.cardCopy}>Tell us what happened. You will receive a ticket number.</Text>
              </View>
              <TouchableOpacity style={styles.closeButton} onPress={() => setSupportOpen(false)} accessibilityLabel="Close issue form">
                <Text style={styles.closeButtonText}>×</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.supportScroll} contentContainerStyle={styles.supportContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>What is this about?</Text>
              <View style={styles.topicRow}>
                {SUPPORT_TOPICS.map((topic) => (
                  <TouchableOpacity key={topic} style={[styles.topicChip, topic === supportTopic && styles.topicChipActive]} onPress={() => setSupportTopic(topic)}>
                    <Text style={[styles.topicText, topic === supportTopic && styles.topicTextActive]}>{topic}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.label}>What happened?</Text>
              <TextInput
                style={styles.supportInput}
                value={supportMessage}
                onChangeText={setSupportMessage}
                placeholder="Include the screen, action, error message, and what you expected."
                placeholderTextColor={theme.colors.muted}
                multiline
                maxLength={1500}
                textAlignVertical="top"
              />
              <Text style={styles.characterCount}>{supportMessage.length}/1500</Text>
              <View style={styles.urgentRow}>
                <View style={styles.privacyCopy}>
                  <Text style={styles.supportUrgentTitle}>Urgent safety concern</Text>
                  <Text style={styles.cardCopy}>Use only for an immediate safety or active-trip issue.</Text>
                </View>
                <Switch value={supportUrgent} onValueChange={setSupportUrgent} />
              </View>
              <TouchableOpacity style={[styles.primaryButton, (supportSending || supportMessage.trim().length < 10) && styles.disabled]} disabled={supportSending || supportMessage.trim().length < 10} onPress={() => void submitIssue()}>
                <View style={styles.buttonContent}>{supportSending ? <ActivityIndicator size="small" color="#fff" /> : null}<Text style={styles.primaryButtonText}>{supportSending ? "Sending…" : "Send issue report"}</Text></View>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  historyLoading: { minHeight: 220, alignItems: "center", justifyContent: "center", gap: 12 },
  historyLoadingText: { color: theme.colors.muted, fontSize: 14, fontWeight: "700" },
  screen: { flex: 1, backgroundColor: theme.colors.bg },
  content: { width: "100%", maxWidth: 980, alignSelf: "center", padding: 14, paddingBottom: 108, gap: 12 },
  hero: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14 },
  heroCopy: { flex: 1 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 6 },
  badge: { backgroundColor: theme.colors.panel2, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  badgeText: { color: theme.colors.soft, fontWeight: "700", fontSize: 11 },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.colors.line, overflow: "hidden" },
  avatarTouchTarget: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center" },
  avatarImage: { width: "100%", height: "100%" },
  avatarLoading: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.48)" },
  avatarText: { color: theme.colors.text, fontSize: 26, fontWeight: "800" },
  selector: { backgroundColor: theme.colors.panel2, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 11, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  selectorText: { color: theme.colors.text, fontSize: 15, fontWeight: "700" },
  card: { ...theme.depth.card, padding: 14, gap: 8 },
  flatLightCard: { borderColor: "rgba(255,255,255,0.72)", borderRadius: 18, backgroundColor: "rgba(255,255,255,0.92)", shadowColor: "#101828", shadowOpacity: 0.13, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 5 },
  cardTitle: { color: theme.colors.text, ...theme.typography.sectionTitle },
  profileDetailsHeader: { minHeight: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  profileDetailsHeaderCopy: { flex: 1, minWidth: 0 },
  profileDetailsSummary: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  profileDetailsChevron: { color: theme.colors.soft, fontSize: 24, lineHeight: 26 },
  cardCopy: { color: theme.colors.muted, ...theme.typography.body },
  appearanceCard: { ...theme.depth.card, padding: 14, gap: 12 },
  appearanceOptions: { flexDirection: "row", gap: 8, padding: 4, borderRadius: theme.radius.pill, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  languageCard: { ...theme.depth.card, padding: 14, gap: 12 },
  languageCopy: { gap: 3 },
  languageOptions: { flexDirection: "row", gap: 8 },
  languageOption: { flex: 1, minHeight: 44, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.line, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  languageOptionSelected: { backgroundColor: theme.colors.brand, borderColor: theme.colors.brand },
  languageOptionText: { color: theme.colors.soft, fontSize: 14, fontWeight: "800" },
  languageOptionTextSelected: { color: "#06291e" },
  appearanceOption: { flex: 1, minHeight: 45, borderRadius: theme.radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 8 },
  appearanceOptionSelected: { backgroundColor: theme.colors.brand },
  appearanceGlyph: { color: theme.colors.soft, fontSize: 17, fontWeight: "800" },
  appearanceLabel: { color: theme.colors.muted, fontSize: 12, fontWeight: "800" },
  appearanceLabelSelected: { color: "#06291e" },
  label: { color: theme.colors.muted, fontWeight: "700", textTransform: "uppercase", fontSize: 10, letterSpacing: 0.5 },
  input: { backgroundColor: theme.colors.panel2, color: theme.colors.text, borderRadius: theme.radius.md, minHeight: 48, paddingHorizontal: 13, fontSize: 15 },
  securityNote: { color: theme.colors.soft, fontSize: 12, lineHeight: 17, fontWeight: "600", backgroundColor: "rgba(37,99,235,0.12)", borderRadius: theme.radius.md, padding: 10 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 4 },
  characterAppearanceSection: { gap: 10, paddingTop: 13, marginTop: 5, borderTopWidth: 1, borderTopColor: theme.colors.line },
  characterAppearanceHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  characterAppearanceCopy: { color: theme.colors.muted, fontSize: 12, lineHeight: 16, marginTop: 3 },
  characterAppearanceButton: { borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(94,196,122,0.52)", paddingHorizontal: 11, paddingVertical: 8 },
  characterAppearanceButtonText: { color: theme.colors.green, fontSize: 12, fontWeight: "900" },
  characterAvatarGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  characterAvatarOption: { width: 64, height: 64, borderRadius: 32, overflow: "hidden", borderWidth: 2, borderColor: "rgba(94,196,122,0.38)", backgroundColor: theme.colors.panel2 },
  characterAvatarOptionSelected: { borderColor: "#20c987", borderWidth: 3, transform: [{ scale: 1.06 }] },
  characterAvatarImage: { width: "100%", height: "100%" },
  characterAvatarFallback: { color: theme.colors.soft, fontSize: 27, fontWeight: "800" },
  characterShuffleButton: { alignSelf: "flex-start", borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.line, paddingHorizontal: 13, paddingVertical: 9 },
  characterShuffleButtonText: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  characterCreatorScreen: { flex: 1, backgroundColor: "#17243b" },
  accountAvatarStudioSticky: { zIndex: 4, backgroundColor: "#17243b", paddingTop: 14, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderBottomWidth: 0, borderColor: "rgba(156,233,204,0.28)", marginBottom: -12, shadowColor: "#0b1526", shadowOpacity: 0.26, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 6 },
  accountAvatarStudioBody: { overflow: "hidden", borderBottomLeftRadius: 26, borderBottomRightRadius: 26, backgroundColor: "#17243b", borderWidth: 1, borderTopWidth: 0, borderColor: "rgba(156,233,204,0.28)", shadowColor: "#0b1526", shadowOpacity: 0.26, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 6 },
  accountAvatarStudioIdentity: { marginHorizontal: 16, paddingBottom: 13, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.10)", flexDirection: "row", alignItems: "center", gap: 10 },
  accountAvatarStudioIdentityAvatar: { width: 44, height: 44, borderRadius: 22, borderColor: "rgba(156,233,204,0.75)", backgroundColor: "rgba(255,255,255,0.14)" },
  accountAvatarStudioIdentityCopy: { flex: 1, minWidth: 0 },
  accountAvatarStudioName: { color: "#ffffff", fontSize: 15, lineHeight: 20, fontWeight: "900" },
  accountAvatarStudioStatusRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 3 },
  accountAvatarStudioPhone: { color: "#b9c7dc", fontSize: 10, fontWeight: "700" },
  accountAvatarStudioAccountLabel: { color: "#9fb0c8", fontSize: 9, fontWeight: "900", letterSpacing: 1.1 },
  accountAvatarIdentity: { paddingHorizontal: 20, paddingBottom: 15, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 14 },
  accountAvatarIdentityCopy: { flex: 1, minWidth: 0 },
  accountAvatarIdentityEyebrow: { color: "#ff7d73", fontWeight: "900", fontSize: 10, letterSpacing: 1.3 },
  accountAvatarIdentityName: { color: "#ffffff", fontSize: 22, lineHeight: 28, fontWeight: "900", marginTop: 2 },
  accountAvatarIdentityBadges: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  accountAvatarIdentityBadge: { borderRadius: theme.radius.pill, backgroundColor: "rgba(255,255,255,0.12)", paddingHorizontal: 8, paddingVertical: 5 },
  accountAvatarIdentityBadgeText: { color: "#dff8ed", fontSize: 10, fontWeight: "800" },
  accountAvatarIdentityAvatar: { width: 60, height: 60, borderRadius: 30, borderColor: "rgba(156,233,204,0.75)", backgroundColor: "rgba(255,255,255,0.14)" },
  accountAvatarStudioHeader: { minHeight: 60, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  accountAvatarStudioEyebrow: { color: "#9ce9cc", fontWeight: "900", fontSize: 10, letterSpacing: 1.3 },
  accountAvatarStudioTitle: { color: "#fff", fontSize: 22, lineHeight: 28, fontWeight: "900" },
  accountAvatarStudioSave: { minWidth: 64, minHeight: 36, paddingHorizontal: 13, borderRadius: theme.radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: "#91ebcb" },
  accountAvatarStudioSaveDisabled: { backgroundColor: "rgba(255,255,255,0.14)" },
  accountAvatarStudioSaveText: { color: "#06291e", fontSize: 12, fontWeight: "900" },
  accountAvatarStudioControls: { marginTop: 4, paddingHorizontal: 22, paddingTop: 18, paddingBottom: 24, backgroundColor: theme.colors.panel, gap: 12 },
  characterCreatorTopBar: { minHeight: 88, paddingTop: 42, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  characterCreatorClose: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
  characterCreatorCloseText: { color: "#fff", fontSize: 30, lineHeight: 32, fontWeight: "300" },
  characterCreatorHeading: { alignItems: "center", flex: 1 },
  characterCreatorEyebrow: { color: "#9ce9cc", fontWeight: "900", fontSize: 10, letterSpacing: 1.3 },
  characterCreatorTitle: { color: "#fff", fontSize: 20, lineHeight: 26, fontWeight: "900" },
  characterCreatorTopSpacer: { width: 42, height: 42 },
  characterCreatorContent: { flexGrow: 1, justifyContent: "space-between" },
  characterCreatorStage: { minHeight: 322, marginHorizontal: 16, borderRadius: 28, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.34)", shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 16, shadowOffset: { width: 0, height: 9 }, elevation: 7 },
  characterCreatorHaloLarge: { position: "absolute", width: 310, height: 310, borderRadius: 155, backgroundColor: "rgba(255,255,255,0.28)", top: 12 },
  characterCreatorHaloSmall: { position: "absolute", width: 205, height: 205, borderRadius: 103, backgroundColor: "rgba(255,255,255,0.26)", top: 68, left: -42 },
  characterCreatorPreviewMotion: { width: 252, height: 252, borderRadius: 126, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.18)", zIndex: 1 },
  characterCreatorPreview: { width: "100%", height: "100%" },
  characterCreatorTabs: { marginTop: 12, marginHorizontal: 16, padding: 4, flexDirection: "row", gap: 4, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.09)" },
  characterCreatorTab: { flex: 1, minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12, paddingHorizontal: 6 },
  characterCreatorTabSelected: { backgroundColor: "rgba(156,233,204,0.18)", borderWidth: 1, borderColor: "rgba(156,233,204,0.48)" },
  characterCreatorTabMarker: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#7f91aa" },
  characterCreatorTabMarkerSelected: { backgroundColor: "#91ebcb" },
  characterCreatorTabText: { color: "#d4ddec", fontSize: 11, fontWeight: "800" },
  characterCreatorTabTextSelected: { color: "#9ce9cc" },
  characterCreatorSheet: { marginTop: -18, paddingTop: 12, paddingHorizontal: 22, paddingBottom: 36, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: theme.colors.panel, gap: 12 },
  characterCreatorHandle: { width: 42, height: 5, borderRadius: 4, alignSelf: "center", backgroundColor: theme.colors.line, marginBottom: 2 },
  characterCreatorSheetTitle: { color: theme.colors.text, fontSize: 20, fontWeight: "900" },
  characterCreatorSheetCopy: { color: theme.colors.muted, fontSize: 13, lineHeight: 18, marginTop: -6 },
  characterCreatorSectionLabel: { color: theme.colors.muted, fontSize: 11, lineHeight: 14, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.7, marginTop: 2 },
  characterBackgroundRow: { flexDirection: "row", flexWrap: "wrap", gap: 13 },
  characterBackgroundOption: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: "rgba(255,255,255,0.56)" },
  characterBackgroundOptionSelected: { borderColor: "#20c987", borderWidth: 4, transform: [{ scale: 1.1 }] },
  characterCreatorSaveButton: { minHeight: 50, marginTop: 5, borderRadius: theme.radius.pill, backgroundColor: theme.colors.brand, alignItems: "center", justifyContent: "center" },
  characterCreatorSaveButtonText: { color: "#06291e", fontSize: 15, fontWeight: "900" },
  privacyRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.colors.line },
  privacyCopy: { flex: 1 },
  settingsLink: { color: theme.colors.brand, fontWeight: "800", fontSize: 13 },
  primaryButton: { flex: 1, backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, paddingVertical: 12, alignItems: "center" },
  primaryButtonText: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
  buttonContent: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  relocationSection: { width: "100%", gap: 8, marginTop: 5, paddingTop: 14, borderTopWidth: 1, borderTopColor: theme.colors.line },
  placesCard: { gap: 14 },
  placesSection: { width: "100%", gap: 8 },
  detectedLocationField: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: 12, backgroundColor: theme.colors.panel2, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  detectedLocationValue: { color: theme.colors.text, fontSize: 14, fontWeight: "800" },
  detectedLocationHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 15 },
  relocationPlanAction: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: theme.radius.md, backgroundColor: "rgba(32, 201, 135, 0.10)", borderWidth: 1, borderColor: "rgba(32, 201, 135, 0.42)" },
  relocationPlanActionCopy: { flex: 1, minWidth: 0 },
  relocationPlanActionTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "900" },
  relocationPlanActionHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  relocationPlanActionChevron: { color: theme.colors.green, fontSize: 27, lineHeight: 28, fontWeight: "500" },
  relocationEditor: { gap: 8, padding: 11, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  relocationEditorHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  relocationEditorTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "900" },
  relocationEditorClose: { color: theme.colors.green, fontSize: 12, fontWeight: "900", paddingHorizontal: 3, paddingVertical: 3 },
  relocationMatchHint: { color: theme.colors.muted, fontSize: 10, lineHeight: 14, marginTop: -1 },
  relocationTitle: { color: theme.colors.text, fontSize: 16, fontWeight: "900" },
  relocationCopy: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 2 },
  fieldHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: -4 },
  relocationInlineFields: { flexDirection: "row", gap: 9 },
  relocationInlineField: { flex: 1, minWidth: 0, gap: 4 },
  citySuggestionList: { overflow: "hidden", marginTop: -3, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2 },
  citySuggestionRow: { minHeight: 48, justifyContent: "center", paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.line },
  citySuggestionMain: { color: theme.colors.text, fontSize: 13, fontWeight: "800" },
  citySuggestionSecondary: { color: theme.colors.muted, fontSize: 11, marginTop: 1 },
  relocationPrivacyRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 3, padding: 11, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  phoneDiscoveryRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 10, paddingBottom: 2 },
  peopleMatchingSection: { width: "100%", marginTop: 12, paddingTop: 14, borderTopWidth: 1, borderTopColor: theme.colors.line, gap: 8 },
  peopleMatchRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 5, paddingVertical: 4 },
  relocationPrivacyCopy: { flex: 1, minWidth: 0 },
  relocationPrivacyTitle: { color: theme.colors.text, fontSize: 13, fontWeight: "800" },
  relocationPrivacyHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  secondaryButton: { flex: 1, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingVertical: 12, alignItems: "center" },
  secondaryButtonText: { color: theme.colors.text, fontSize: 14, fontWeight: "700" },
  disabled: { opacity: 0.7 },
  logoutButton: { minHeight: 50, borderRadius: theme.radius.md, borderWidth: 1, borderColor: "rgba(248,113,113,0.5)", backgroundColor: "rgba(127,29,29,0.14)", alignItems: "center", justifyContent: "center", paddingHorizontal: 14, marginTop: 4 },
  logoutText: { color: "#f87171", fontWeight: "700", fontSize: 14 },
  activityCard: { backgroundColor: "#152219", borderRadius: 18, padding: 14, borderWidth: 1, borderColor: "rgba(34,197,94,0.4)", gap: 8 },
  statusCard: { backgroundColor: theme.colors.panel, borderRadius: 18, padding: 14, borderWidth: 1, borderColor: theme.colors.line, gap: 9 },
  statusTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  statusCopy: { flex: 1, minWidth: 0 },
  statusBadge: { borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  statusBadgeReady: { backgroundColor: "rgba(34,197,94,0.22)", borderColor: "rgba(34,197,94,0.55)" },
  statusBadgeText: { color: theme.colors.text, fontSize: 11, fontWeight: "700" },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  miniButton: { borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.line, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: theme.colors.panel2 },
  miniButtonText: { color: theme.colors.text, fontSize: 12, fontWeight: "700" },
  metricRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metric: { flexGrow: 1, minWidth: 105, borderWidth: 1, borderColor: "rgba(34,197,94,0.42)", borderRadius: theme.radius.md, paddingHorizontal: 11, paddingVertical: 8 },
  metricValue: { color: theme.colors.text, fontSize: 16, fontWeight: "700" },
  metricLabel: { color: theme.colors.soft, fontWeight: "600", fontSize: 11, marginTop: 1 },
  menuRow: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.md, minHeight: 70, paddingHorizontal: 13, paddingVertical: 11, borderWidth: 1, borderColor: theme.colors.line, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 11 },
  menuIconCircle: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  menuIcon: { width: 23, height: 23, tintColor: theme.colors.soft },
  menuIconFullColor: { width: 27, height: 27, tintColor: undefined },
  menuGlyph: { color: theme.colors.soft, fontSize: 22, lineHeight: 25, fontWeight: "600" },
  menuDangerIconCircle: { backgroundColor: "rgba(248,113,113,0.10)" },
  menuDangerGlyph: { color: "#f87171" },
  menuTextBlock: { flex: 1, minWidth: 0 },
  menuTitle: { color: theme.colors.text, ...theme.typography.cardTitle },
  menuDangerTitle: { color: "#f87171" },
  menuCopy: { color: theme.colors.muted, ...theme.typography.caption, marginTop: 2 },
  menuChevron: { color: theme.colors.soft, fontSize: 24, fontWeight: "500" },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.68)" },
  supportModalBackdrop: { justifyContent: "flex-start" },
  supportSheet: { flex: 1, width: "100%", backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, paddingTop: 52, paddingHorizontal: 18, paddingBottom: 18, gap: 14 },
  // A maxHeight leaves no resolved height for the flex ScrollView on iOS, so
  // the category switches can collapse below the header. Give this bottom
  // sheet a real viewport while retaining a scrollable list for smaller phones.
  notificationSheet: { height: "78%", width: "100%", backgroundColor: theme.colors.panel, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: theme.colors.line, padding: 18, paddingBottom: 28, gap: 10 },
  notificationContent: { paddingBottom: 16 },
  notificationTestButton: { marginTop: 18, minHeight: 46, borderRadius: theme.radius.pill, backgroundColor: theme.colors.brand, alignItems: "center", justifyContent: "center" },
  notificationTestButtonText: { color: "#ffffff", fontSize: 14, fontWeight: "800" },
  supportScroll: { flex: 1 },
  supportContent: { gap: 11, paddingBottom: 28 },
  historySheet: { height: "88%", backgroundColor: theme.colors.panel, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: theme.colors.line, padding: 18, paddingBottom: 28, gap: 14 },
  historyScroll: { flex: 1 },
  historyTabs: { flexDirection: "row", padding: 4, gap: 4, borderRadius: theme.radius.pill, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  historyTab: { flex: 1, minHeight: 40, borderRadius: theme.radius.pill, alignItems: "center", justifyContent: "center" },
  historyTabActive: { backgroundColor: theme.colors.blue },
  historyTabText: { color: theme.colors.muted, fontSize: 13, fontWeight: "800" },
  historyTabTextActive: { color: "#ffffff" },
  historyContent: { gap: 9, paddingBottom: 16 },
  historySectionTitle: { color: theme.colors.soft, fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 6 },
  historyRow: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  historyRowCopy: { flex: 1, minWidth: 0, gap: 3 },
  historyKind: { color: theme.colors.blue, fontSize: 10, lineHeight: 14, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
  historyRowActions: { alignItems: "flex-end", gap: 7 },
  historyEditButton: { minHeight: 30, minWidth: 54, paddingHorizontal: 12, borderRadius: theme.radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.blue },
  historyEditText: { color: "#ffffff", fontSize: 12, fontWeight: "900" },
  historyItemTitle: { color: theme.colors.text, fontSize: 14, lineHeight: 19, fontWeight: "800" },
  historyItemMeta: { color: theme.colors.muted, fontSize: 12, lineHeight: 17 },
  historyCurrentBadge: { maxWidth: 100, color: "#4ade80", fontSize: 11, fontWeight: "800", textTransform: "capitalize" },
  historyPreviousBadge: { maxWidth: 100, color: theme.colors.muted, fontSize: 11, fontWeight: "800", textTransform: "capitalize" },
  historyEmpty: { color: theme.colors.muted, padding: 14, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2 },
  historyManageButton: { minHeight: 48, backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, alignItems: "center", justifyContent: "center" },
  supportHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  supportHeaderCopy: { flex: 1 },
  closeButton: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  closeButtonText: { color: theme.colors.text, fontSize: 27, lineHeight: 29 },
  topicRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  topicChip: { borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.line, paddingHorizontal: 11, paddingVertical: 8 },
  topicChipActive: { backgroundColor: theme.colors.blue, borderColor: theme.colors.blue },
  topicText: { color: theme.colors.soft, fontSize: 12, fontWeight: "700" },
  topicTextActive: { color: "#ffffff" },
  supportInput: { minHeight: 128, maxHeight: 220, borderRadius: theme.radius.md, backgroundColor: theme.colors.panel2, color: theme.colors.text, padding: 13, fontSize: 15, lineHeight: 21 },
  characterCount: { color: theme.colors.muted, fontSize: 11, textAlign: "right", marginTop: -7 },
  urgentRow: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: theme.radius.md, borderWidth: 1, borderColor: "rgba(248,113,113,0.35)", backgroundColor: "rgba(127,29,29,0.10)", padding: 11 },
  supportUrgentTitle: { color: "#fca5a5", fontSize: 13, fontWeight: "700" },
});
