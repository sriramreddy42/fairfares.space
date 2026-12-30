import { canCallRide } from "../utils/rideContact";
import { callRide } from "../utils/callRide";
import { DriverNoShow } from "../components/DriverNoShow";
import { progressLabel, tripHeading, tripEta } from "../utils/tripEta";
import { recordStoreActivity, useStoreReview } from "../utils/storeReview";
import { plannedTripMap, riderMapRoute, riderStartNotice } from "../utils/riderMap";
import { RiderFeedback } from "../components/RiderFeedback";
import { TripSafety } from "../components/TripSafety";
import { canCancelPickup, cancellationWarning, rideHasPassedPickup, rideNoShowEligible, riderNoShowEligible } from "../utils/rideCancellation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Contacts from "expo-contacts";
import * as Location from "expo-location";
import { LinearGradient } from "expo-linear-gradient";
import { VideoView, useVideoPlayer } from "expo-video";
import {
  AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, Easing, FlatList, Image, KeyboardAvoidingView, Linking, Modal, PanResponder, Platform, Pressable, RefreshControl, ScrollView, Share,
  StyleSheet, Text, TextInput, TouchableOpacity, useColorScheme, useWindowDimensions, View,
} from "react-native";
import {
  absoluteAssetUrl, acceptCommunityAnswer, answerCommunityPost, createCommunityPost, deleteCommunityPost,
  ensureCommunityGuestSession,
  getAccommodationLocationOptions, getChatCommunities, getChatLinkPreview, getCommunityFeed, getCommunityPost, joinChatCommunity,
  findChatPeopleByContactHashes, getPeopleContactPool, getPeopleConnections, getPeopleMapAffiliationOptions, getPeopleMapCityPool, getPeopleMapOverview, getPeopleSuggestions, getReferralLeadSuggestions, hidePeopleSuggestion, PeopleMapCityPool, PeopleSuggestion, recordCurrentCityObservation, searchPeople, PeopleSearchResult,
  getHousing, getHousingActivity, getHousingListing, getRentalBookings, getRideActivitySummary, getRideActivityDetail, getRideDriverLocation, getActiveRideRoute, getRides, getCommunityUserProfile,
  createCommunityVideoPost, reactToCommunityContent, reportCommunityContent, resumePendingCommunityVideoUploads, saveCommunityPost,
  updateCommunityAnswer, updateCommunityPost, updateCommunityPostStatus, updateMobileProfile, uploadCommunityVideo, respondToRideDispatch, updateRideDriverLocation, getRidePickupSequence,
} from "../api/client";
import type { ChatLinkPreview, FairFaresContact, RidePickupSequenceItem } from "../api/client";
import { BootstrapPayload, Community, CommunityAnswer, CommunityPost, FairFaresUser, HousingActivityPost, HousingPost, RentalServiceBooking, RidePost } from "../types";
import { UserAvatar } from "../components/UserAvatar";
import { EmbeddedRideMap } from "../components/RideMap";
import { appAssets } from "../assets";
import { PeopleMap, PeopleMapMember, PeopleMapRegion } from "../components/PeopleMap";
import { TactilePressable } from "../components/TactilePressable";
import { MemberProfileSheet, MemberProfileSheetHandle, MemberProfileTarget } from "../components/MemberProfileSheet";
import { isLightAppearance, theme } from "../theme";
import { pickCommunityVideo, pickCompressedImages, prepareCommunityVideoForFeed, removePreparedCommunityVideo } from "../utils/imageUpload";
import type { CommunityVideoFile } from "../utils/imageUpload";
import { useResponsiveLayout } from "../utils/layout";
import { requestUserLocationPermission } from "../utils/locationPermission";
import { orderRiderQueue } from "../utils/rideQueue";
import { isRideActiveForAsk } from "../utils/rideActivityVisibility";
import { readCachedDeviceCity, resolveCurrentDeviceCity } from "../utils/deviceCity";
import { avatarInitials } from "../utils/text";
import { contactDiscoveryHash, contactDiscoveryVariants } from "../utils/chatCrypto";
import { readGasCache } from "../utils/gasPriceCache";
import { locationCountryCodeFromLabel } from "../utils/locationRegion";
import { driverWatchOptions, ensureActiveTripLocationReady, explainAndroidNotificationSetup, publishDriverPosition, requestActiveTripLocationPermission, startActiveRideLocationSharing, stopActiveRideLocationSharing } from "../utils/activeRideLocation";
import { selectActiveRideRoute } from "../utils/rideRoute";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLanguage } from "../i18n";

const ACTIVE_RIDE_SNAPSHOT_KEY_PREFIX = "fairfares.active-ride-snapshot.v1";
const BACKGROUND_LOCATION_SETUP_PROMPT_KEY = "fairfares.background-location-setup-prompt.v2";

type Props = {
  blockStoreReview?: boolean;
  user: FairFaresUser | null;
  city: string;
  testimonials?: BootstrapPayload["testimonials"];
  onRequireLogin: () => void;
  onRequireSignup: () => void;
  onRequestGuestNotifications?: () => void;
  onOpenHousing: (postId?: string) => void;
  onRideMessage: (ride: RidePost) => void;
  onOpenRides: (target?: "ride" | "requests" | "activity" | "listings", rideId?: string) => void;
  onOpenRideSearch?: (target: { origin: string; destination: string; pickupDate?: string; originLat?: number | null; originLng?: number | null; destinationLat?: number | null; destinationLng?: number | null }) => void;
  onOpenRentalCars: () => void;
  onOpenRentalBooking: (bookingId: string, action?: "balance" | "deposit" | "extension" | "extendRequest" | "pickup" | "returnReview" | "manage") => void;
  onOpenGas: () => void;
  gasPriceRefreshKey?: number;
  onOpenCommunity: (communityId: string) => void;
  onOpenUserChat: (userId: number) => void;
  onProfileUpdated: (user: BootstrapPayload["user"]) => void;
  onBottomTabsHiddenChange?: (hidden: boolean) => void;
  onBottomTabsCompactChange?: (compact: boolean) => void;
  bottomTabsCompact?: boolean;
  appearance?: "light" | "dark";
  initialPostId?: string;
  onInitialPostOpened?: () => void;
  initialHousingMatchRequest?: { key: number; city: string; area?: string; budget?: string; kind?: "places" | "renters" | "roommates"; matches?: HousingPost[] } | null;
  onInitialHousingMatchOpened?: () => void;
};

const categories = ["ALL", "GENERAL", "NEED_ROOMMATE", "NEED_PLACE", "HAVE_PLACE", "CARPOOL_RIDE"] as const;
const communityHeroPoster = require("../../assets/ask-community-logo-transparent.png");
const mintGreenCarOutline = require("../../assets/mint-green-car-outline.png");
const mutualFriendsDiscoveryArtwork = require("../../assets/discover-mutual-friends-map.png");
const categoryLabels: Record<string, string> = {
  ALL: "For you", GENERAL: "General", NEED_ROOMMATE: "Need a roommate", NEED_PLACE: "Need a place",
  HAVE_PLACE: "Have a place", CARPOOL_RIDE: "Carpool ride", HOUSING: "Housing", RIDES: "Rides",
  LOCAL: "Local", PLACES: "Places", STUDENT: "Students", SERVICES: "Services", SAFETY: "Safety",
};
const categoryIcons: Record<string, string> = { GENERAL: "💬", NEED_ROOMMATE: "👥", NEED_PLACE: "🔑", HAVE_PLACE: "🏠", CARPOOL_RIDE: "🚗" };
// Keep the People Map card smooth in every existing development build. 96 very
// fine tonal stops are visually continuous, without requiring a new native view.
const peopleDiscoverySheenStops = Array.from({ length: 96 }, (_, index) => {
  const progress = index / 95;
  const red = Math.round(52 + (5 - 52) * progress);
  const green = Math.round(56 + (6 - 56) * progress);
  const blue = Math.round(55 + (6 - 55) * progress);
  return `rgb(${red}, ${green}, ${blue})`;
});

function KamareddyRideCarIcon() {
  return <Image source={mintGreenCarOutline} style={styles.kamareddyRideCarImage} resizeMode="contain" accessibilityElementsHidden />;
}

function ArrivalContactIcon({ type }: { type: "call" | "message" }) {
  if (type === "call") {
    return <View style={styles.arrivalPhoneIcon} accessibilityElementsHidden>
      <View style={styles.arrivalPhoneReceiverTop} />
      <View style={styles.arrivalPhoneReceiverStem} />
      <View style={styles.arrivalPhoneReceiverBottom} />
    </View>;
  }
  return <View style={styles.arrivalMessageIcon} accessibilityElementsHidden><View style={styles.arrivalMessageTail} /></View>;
}

function isCurrentCommunityRide(ride: RidePost) {
  const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
  const keepForNoShow = rideNoShowEligible(ride);
  if (ride.tripCompleted || ["COMPLETED", "CANCELLED", "RIDER_CANCELLED", "NO_SHOW", "DELETED", "DECLINED"].includes(status)) return false;
  if (status === "EXPIRED" && !keepForNoShow) return false;
  // Pickup expiry also applies to long journeys. Keep live trip controls
  // available once a driver has actually started the trip.
  if (["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(status)) return true;
  return !ride.isExpired && ride.status !== "EXPIRED";
}

function rideDepartureTime(ride: RidePost) {
  const date = new Date(`${ride.pickupDate || ride.startDate || ""}T00:00:00`);
  const time = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(ride.pickupTime?.trim() || "00:00");
  if (!time || !Number.isFinite(date.getTime())) return Number.MAX_SAFE_INTEGER;
  const period = time[3]?.toUpperCase();
  const hour = period ? Number(time[1]) % 12 + (period === "PM" ? 12 : 0) : Number(time[1]);
  return date.setHours(hour, Number(time[2]));
}

function isPendingDriverRequest(ride: RidePost) {
  const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
  return ride.activityRole === "DRIVER_NOTIFICATION" && ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status);
}

function nextDriverListing(rides: RidePost[], language: string) {
  const pending = rides.filter(isPendingDriverRequest);
  const listings = rides.filter(ride => ride.activityRole === "MINE" && ride.role === "DRIVER"
    && ride.type === "CARPOOL_OFFER" && ride.status === "ACTIVE" && !ride.isExpired
    // Protect the home card from a stale Activity response. A past listing
    // must not remain visible just because an old payload omitted isExpired.
    && rideDepartureTime(ride) > Date.now())
    .sort((a, b) => rideDepartureTime(a) - rideDepartureTime(b));
  const ride = listings.find(item => pending.some(request => request.matchedRideId === item.id)) || listings[0];
  if (!ride) return null;
  const requests = pending.filter(request => request.matchedRideId === ride.id);
  const date = new Date(`${ride.pickupDate || ride.startDate}T00:00:00`);
  const day = Number.isFinite(date.getTime())
    ? date.toLocaleDateString(language === "te" ? "te-IN" : "en-US", { weekday: "short", month: "short", day: "numeric" })
    : language === "te" ? "తేదీ ఇంకా నిర్ణయించలేదు" : "Date pending";
  return { ride, requests, day };
}

function shortRideLocation(value: string) {
  const first = value.split(",")[0]?.trim();
  return first || "Your area";
}

function rideMapPoint(latitude: unknown, longitude: unknown) {
  if (latitude == null || longitude == null || latitude === "" || longitude === "") return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { latitude: lat, longitude: lng };
}

function rideMapDistanceMiles(first: { latitude: number; longitude: number }, second: { latitude: number; longitude: number }) {
  const radians = (value: number) => value * Math.PI / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fallbackRideDestinations(city: string) {
  const normalized = city.trim().toLocaleLowerCase();
  if (normalized.includes("denver")) return ["Colorado Springs", "Boulder", "Fort Collins", "Littleton", "Aurora"];
  if (normalized.includes("kamareddy") || normalized.includes("camareddy")) {
    // Use the member's live/current city as the origin and provide the most
    // useful regional corridors while there are no verified offers to rank.
    return ["Nizamabad", "Hyderabad", "Secunderabad", "Kompally", "Medchal"];
  }
  return [];
}
const relocationReasons = [
  { value: "NEW_JOB", label: "New job" },
  { value: "SCHOOL_COLLEGE", label: "School / college" },
  { value: "FAMILY", label: "Family" },
  { value: "OTHER", label: "Other" },
] as const;
type RelocationReason = typeof relocationReasons[number]["value"] | "";
const reactionOptions = [
  { value: "LIKE", emoji: "👍", label: "Like" },
  { value: "LOVE", emoji: "❤️", label: "Love" },
  { value: "CARE", emoji: "🥰", label: "Care" },
  { value: "HAHA", emoji: "😄", label: "Haha" },
  { value: "WOW", emoji: "😮", label: "Wow" },
  { value: "SAD", emoji: "😢", label: "Sad" },
  { value: "ANGRY", emoji: "😡", label: "Angry" },
] as const;
const emptyDetails = { budget: "", moveInDate: "", preference: "", rent: "", availableDate: "", roomType: "", origin: "", destination: "", travelDate: "", travelTime: "", seats: "" };
type ComposerMedia = CommunityPost["media"][number] & { pendingVideo?: CommunityVideoFile };
function emptyCommunityPostForm() {
  return {
    type: "QUESTION" as CommunityPost["type"],
    category: "GENERAL" as CommunityPost["category"],
    title: "",
    body: "",
    area: "",
    linkUrl: "",
    communityId: "",
    media: [] as ComposerMedia[],
    details: { ...emptyDetails },
    expiresInDays: 45,
  };
}

type CommunityFeedSnapshot = {
  posts: CommunityPost[];
  nationalPosts: CommunityPost[];
  localHasMore: boolean;
  nationalHasMore: boolean;
  updatedAt: number;
};

type CommunityFeedRow =
  | { key: string; kind: "post"; post: CommunityPost }
  | { key: string; kind: "communities" }
  | { key: string; kind: "local-empty" }
  | { key: string; kind: "local-more" }
  | { key: string; kind: "national-heading" }
  | { key: string; kind: "national-more" }
  | { key: string; kind: "testimonial" }
  | { key: string; kind: "empty" };

type CommunityActionNotice = {
  id: string;
  icon: string;
  eyebrow: string;
  title: string;
  body: string;
  actionLabel: string;
  action: "housing" | "ride" | "ride-request" | "rental";
  priority?: number;
  rideId?: string;
  bookingId?: string;
  housingPostId?: string;
  housingInquiryUserId?: number;
  rentalAction?: "balance" | "deposit" | "extension" | "extendRequest" | "pickup" | "returnReview" | "manage";
};

const communityFeedSnapshots = new Map<string, CommunityFeedSnapshot>();
const communityGroupSnapshots = new Map<string, Community[]>();
const communityReviewFallback: BootstrapPayload["testimonials"][number] = {
  id: -10,
  name: "Sriram Reddy Bandari",
  city: "Denver, CO",
  avatarEmoji: "🎓",
  demo: true,
  rating: 5,
  message: "Give FairFares carpooling a try! The app is free to use, and I can track my driver live. I also like that repeated last-minute cancellations can show up on a member’s profile."
};

type CommunityReview = BootstrapPayload["testimonials"][number];

// The active-review state intentionally lives inside this memoized card. Its
// timer can rotate a review without committing the image-heavy Ask feed or
// disturbing a person's scroll position.
const CommunityReviewCard = React.memo(function CommunityReviewCard({ reviews, city, isLight }: { reviews: CommunityReview[]; city: string; isLight: boolean }) {
  const reviewCount = reviews.length;
  const [activeReviewIndex, setActiveReviewIndex] = useState(0);
  const featuredReview = reviews[activeReviewIndex % reviewCount] || communityReviewFallback;
  const rating = Math.max(1, Math.min(5, Math.round(Number(featuredReview.rating || 5))));
  const photoUrl = featuredReview.photoUrl ? absoluteAssetUrl(featuredReview.photoUrl) : "";

  useEffect(() => {
    setActiveReviewIndex(0);
  }, [reviewCount]);

  useEffect(() => {
    if (reviewCount <= 1) return undefined;
    const timer = setInterval(() => {
      setActiveReviewIndex((current) => (current + 1) % reviewCount);
    }, 5000);
    return () => clearInterval(timer);
  }, [reviewCount]);

  return (
    <View style={[styles.communityReviewCard, styles.communityReviewCardUber]}>
      <View style={[styles.communityReviewAvatarWrap, styles.communityReviewAvatarWrapUber]}>
        <UserAvatar
          photoUrl={photoUrl}
          style={styles.communityReviewAvatar}
          imageStyle={styles.communityReviewAvatarImage}
          fallback={<Text style={styles.communityReviewAvatarFallback}>{featuredReview.avatarEmoji || avatarInitials(featuredReview.name || "FairFares", "FF")}</Text>}
        />
      </View>
      <View style={styles.communityReviewCopy}>
        <View style={styles.communityReviewTop}>
          <Text style={[styles.communityReviewName, isLight && styles.textPrimaryLight]} numberOfLines={1}>{featuredReview.name || "FairFares member"}</Text>
          <Text style={styles.communityReviewStars}>{Array.from({ length: rating }).map(() => "★").join("")}</Text>
        </View>
        <Text style={styles.communityReviewLocation} numberOfLines={1}>📍 {featuredReview.city || city || "FairFares community"}</Text>
        <Text style={[styles.communityReviewQuote, isLight && styles.textPrimaryLight]} numberOfLines={featuredReview === communityReviewFallback ? undefined : 2}>“{String(featuredReview.message || communityReviewFallback.message).replace(/^“|”$/g, "")}”</Text>
      </View>
    </View>
  );
});

// Decorative only: the motion is intentionally slow, subtle, and disabled
// when the system asks for reduced motion. It makes the discovery rail feel
// alive without competing with the people or their trust signals.
const PeopleDiscoveryBubbles = React.memo(function PeopleDiscoveryBubbles() {
  const drift = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      drift.stopAnimation();
      pulse.stopAnimation();
      return undefined;
    }
    const animation = Animated.parallel([
      Animated.loop(Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration: 7200, useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration: 7200, useNativeDriver: true }),
      ])),
      Animated.loop(Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 4000, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 4000, useNativeDriver: true }),
      ])),
    ]);
    animation.start();
    return () => animation.stop();
  }, [drift, pulse, reduceMotion]);

  const driftRight = drift.interpolate({ inputRange: [0, 1], outputRange: [0, 16] });
  const driftLeft = drift.interpolate({ inputRange: [0, 1], outputRange: [0, -12] });
  const softOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.28, 0.52] });

  return <View pointerEvents="none" style={styles.peopleDiscoveryBubbles}>
    <Animated.View style={[styles.peopleDiscoveryBubble, styles.peopleDiscoveryBubbleOne, { opacity: softOpacity, transform: [{ translateX: driftRight }] }]} />
    <Animated.View style={[styles.peopleDiscoveryBubble, styles.peopleDiscoveryBubbleTwo, { opacity: softOpacity, transform: [{ translateX: driftLeft }] }]} />
    <Animated.View style={[styles.peopleDiscoveryBubble, styles.peopleDiscoveryBubbleThree, { transform: [{ translateX: driftRight }] }]} />
  </View>;
});

function peopleSuggestionTag(reason: string, city = "", housingIntent = "") {
  const normalized = reason.toLowerCase();
  // The most actionable context belongs first: an active housing need, then
  // location, then shared work/school. This keeps the reason useful even when
  // a person has several things in common with the viewer.
  if (housingIntent === "NEED_PLACE") return "Looking for accommodation";
  if (housingIntent === "NEED_ROOMMATE") return "Looking for a roommate";
  if (housingIntent === "HAVE_PLACE") return "Has a place available";
  if (city) return `Lives in ${city.split(",")[0].trim()}`;
  const companyMatch = reason.match(/same company:\s*(.+?)(?:\s*·|$)/i);
  if (companyMatch?.[1]) return `Works at ${companyMatch[1].trim()} like you`;
  const schoolMatch = reason.match(/same school:\s*(.+?)(?:\s*·|$)/i);
  if (schoolMatch?.[1]) return `Studies at ${schoolMatch[1].trim()} like you`;
  const mutualCountMatch = reason.match(/(\d+) mutual connections?/i);
  if (mutualCountMatch?.[1]) return `${mutualCountMatch[1]} mutual ${mutualCountMatch[1] === "1" ? "connection" : "connections"}`;
  if (normalized.includes("mutual") && normalized.includes("near")) return "Nearby mutual";
  if (normalized.includes("mutual")) return "Mutual connection";
  const sharedMatch = reason.match(/(\d+) shared communit/i);
  if (sharedMatch?.[1]) return `${sharedMatch[1]} shared ${sharedMatch[1] === "1" ? "community" : "communities"}`;
  const cityMatch = reason.match(/near you in\s+(.+?)(?:\s*·|$)/i);
  if (cityMatch?.[1]) return `Lives in ${cityMatch[1].trim()}`;
  return "Near you";
}

type FloatingPersonSuggestion = {
  id: number;
  name: string;
  photoUrl: string;
  tag: string;
  city?: string;
  companyName?: string;
  housingIntent?: "HAVE_PLACE" | "NEED_PLACE" | "NEED_ROOMMATE" | "";
  ratingLabel?: string;
  canDismiss?: boolean;
  sourceSuggestion?: PeopleSuggestion;
};

function peopleDiscoveryLocationTags(person?: FloatingPersonSuggestion) {
  const suggestion = person?.sourceSuggestion;
  const company = suggestion?.companyName?.trim() || person?.companyName?.trim() || suggestion?.reason.match(/same company:\s*(.+?)(?:\s*·|$)/i)?.[1]?.trim();
  const school = suggestion?.reason.match(/same school:\s*(.+?)(?:\s*·|$)/i)?.[1]?.trim();
  const city = (suggestion?.city || person?.city || "").split(",")[0]?.trim();
  const housingIntent = suggestion?.housingIntent || person?.housingIntent || "";
  const housingLabel = housingIntent === "NEED_PLACE" ? "Needs a place" : housingIntent === "NEED_ROOMMATE" ? "Needs a roommate" : housingIntent === "HAVE_PLACE" ? "Has a place" : "";
  return [company ? `Works at ${company}` : school ? `Studies at ${school}` : "", city ? `Lives in ${city}` : "", housingLabel].filter(Boolean);
}

function floatingPersonBadge(tag: string) {
  const value = tag.toLowerCase();
  if (value.includes("works at")) return "💼";
  if (value.includes("studies at")) return "🎓";
  if (value.includes("has a place")) return "⌂";
  if (value.includes("looking for a place")) return "⌕";
  if (value.includes("roommate")) return "⌂";
  if (value.includes("shared")) return "👥";
  if (value.includes("mutual")) return "🤝";
  if (value.includes("contact")) return "☎";
  return "⌖";
}

const floatingPersonPositions = [
  { left: "5%", top: 14, size: 82 },
  { left: "36%", top: 58, size: 94 },
  { right: "5%", top: 16, size: 78 },
  { left: "14%", top: 159, size: 88 },
  { right: "19%", top: 158, size: 98 },
] as const;
const floatingPersonCompactPositions = [
  { left: "1%", top: 5, size: 54 },
  { left: "50%", marginLeft: -59, top: 23, size: 64 },
  { right: "1%", top: 5, size: 54 },
] as const;

const FloatingPersonBubble = React.memo(function FloatingPersonBubble({ member, index, compact = false, isLight, onOpen, onDismiss }: {
  member: FloatingPersonSuggestion;
  index: number;
  compact?: boolean;
  isLight: boolean;
  onOpen: () => void;
  onDismiss?: () => void;
}) {
  const bounce = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  const positions = compact ? floatingPersonCompactPositions : floatingPersonPositions;
  const position = positions[index % positions.length];
  const cardWidth = compact ? 118 : position.size + 18;

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      bounce.stopAnimation();
      return undefined;
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(index * 220),
      Animated.timing(bounce, { toValue: 1, duration: 1750 + index * 95, useNativeDriver: true }),
      Animated.timing(bounce, { toValue: 0, duration: 1750 + index * 95, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [bounce, index, reduceMotion]);

  const translateY = bounce.interpolate({ inputRange: [0, 1], outputRange: [0, index % 2 ? -8 : -11] });
  const translateX = bounce.interpolate({ inputRange: [0, 1], outputRange: [0, index % 2 ? 2 : -2] });
  const badge = floatingPersonBadge(member.tag);
  return <Animated.View style={[styles.floatingPerson, position, { width: cardWidth, transform: [{ translateY }, { translateX }] }]}>
    <TouchableOpacity style={[styles.floatingPersonTap, { width: position.size, height: position.size, borderRadius: position.size / 2 }, isLight && styles.floatingPersonTapLight]} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`View ${member.name}'s profile`}>
      <UserAvatar photoUrl={member.photoUrl} style={[styles.floatingPersonAvatar, { width: position.size - 8, height: position.size - 8, borderRadius: (position.size - 8) / 2 }]} imageStyle={{ borderRadius: (position.size - 8) / 2 }} fallback={<Text style={styles.floatingPersonInitials}>{initials(member.name)}</Text>} />
      <View style={styles.floatingPersonStatus}><Text style={styles.floatingPersonStatusText}>{badge}</Text></View>
    </TouchableOpacity>
    <View style={[styles.floatingPersonNameTag, isLight && styles.floatingPersonNameTagLight]}>
      <Text style={[styles.floatingPersonName, isLight && styles.textPrimaryLight]} numberOfLines={1}>{member.name}</Text>
      <Text style={styles.floatingPersonReason} numberOfLines={2}>{member.tag}</Text>
    </View>
    {member.canDismiss && onDismiss ? <TouchableOpacity style={styles.floatingPersonDismiss} onPress={onDismiss} accessibilityRole="button" accessibilityLabel={`Hide ${member.name} from people suggestions`}><Text style={styles.floatingPersonDismissText}>×</Text></TouchableOpacity> : null}
  </Animated.View>;
});

const MutualFriendsArtworkAvatar = React.memo(function MutualFriendsArtworkAvatar({ member, index, onOpen }: {
  member: FloatingPersonSuggestion;
  index: number;
  onOpen: () => void;
}) {
  const motion = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      motion.stopAnimation();
      motion.setValue(0);
      return undefined;
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(index * 280),
      Animated.timing(motion, { toValue: 1, duration: 1450, useNativeDriver: true }),
      Animated.timing(motion, { toValue: 0, duration: 1450, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [index, motion, reduceMotion]);

  const translateY = motion.interpolate({ inputRange: [0, 1], outputRange: [0, index === 1 ? -8 : -6] });
  const scale = motion.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] });
  return <Animated.View style={[styles.peopleDiscoveryArtworkAvatarMotion, styles[`peopleDiscoveryArtworkAvatar${index}` as "peopleDiscoveryArtworkAvatar0" | "peopleDiscoveryArtworkAvatar1" | "peopleDiscoveryArtworkAvatar2"], { transform: [{ translateY }, { scale }] }]}>
    <TouchableOpacity style={styles.peopleDiscoveryArtworkAvatarTap} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`View ${member.name}'s profile`}>
      <UserAvatar photoUrl={member.photoUrl} style={styles.peopleDiscoveryArtworkAvatar} imageStyle={styles.peopleDiscoveryArtworkAvatarImage} fallback={<Text style={styles.peopleDiscoveryArtworkAvatarInitials}>{initials(member.name)}</Text>} />
      <View pointerEvents="none" style={styles.peopleDiscoveryArtworkAvatarPulse} />
    </TouchableOpacity>
    <View pointerEvents="none" style={styles.peopleDiscoveryArtworkTag}><Text style={styles.peopleDiscoveryArtworkTagText} numberOfLines={1}>{member.tag}</Text></View>
  </Animated.View>;
});

const peopleDiscoveryMessages = [
  "Find job referrals through your network.",
  "Meet people in your area.",
] as const;

const PeopleDiscoveryRotatingMessage = React.memo(function PeopleDiscoveryRotatingMessage({ isLight }: { isLight: boolean }) {
  const [messageIndex, setMessageIndex] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = setInterval(() => {
      Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        setMessageIndex((current) => (current + 1) % peopleDiscoveryMessages.length);
        Animated.timing(opacity, { toValue: 1, duration: 230, useNativeDriver: true }).start();
      });
    }, 3000);
    return () => clearInterval(timer);
  }, [opacity, reduceMotion]);

  return <Animated.Text style={[styles.peopleDiscoveryTeaserBody, isLight ? styles.textSecondaryLight : styles.peopleDiscoveryTeaserBodyDark, { opacity }]} numberOfLines={2}>{peopleDiscoveryMessages[messageIndex]}</Animated.Text>;
});

function communityFeedSnapshotKey(userId: number, city: string, category: string, query: string, groupId: string) {
  return [userId || "guest", normalizedLocationLabel(city).toLocaleLowerCase(), category, query.trim().toLocaleLowerCase(), groupId].join("|");
}

function absoluteUrl(value: string) {
  return absoluteAssetUrl(value);
}

function relativeTime(value: string) {
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return "Just now";
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function message(error: unknown) { return error instanceof Error ? error.message : "Something went wrong. Please try again."; }
function initials(name: string) { return avatarInitials(name, "FF"); }

/** A restrained idle motion gives the illustrated member characters some life
 * without competing with the post itself. It runs only on feed cards. */
function FeedCharacterAvatar({ photoUrl, name, delay = 0 }: { photoUrl?: string; name: string; delay?: number }) {
  const lift = useRef(new Animated.Value(0)).current;
  const sway = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.parallel([
        Animated.timing(lift, { toValue: -5, duration: 900, useNativeDriver: true }),
        Animated.timing(sway, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.timing(lift, { toValue: 0, duration: 900, useNativeDriver: true }),
        Animated.timing(sway, { toValue: -1, duration: 900, useNativeDriver: true }),
      ]),
    ]));
    const starter = setTimeout(() => animation.start(), delay);
    return () => { clearTimeout(starter); animation.stop(); };
  }, [delay, lift, sway]);
  const rotate = sway.interpolate({ inputRange: [-1, 0, 1], outputRange: ["-2.5deg", "0deg", "2.5deg"] });
  return <Animated.View style={[styles.avatar, { transform: [{ translateY: lift }, { rotate }] }]}>
    <UserAvatar photoUrl={photoUrl} imageStyle={styles.avatarImage} fallback={<Text style={styles.avatarInitials}>{initials(name)}</Text>} />
  </Animated.View>;
}

function firstWebUrl(value: string) {
  const match = value.match(/https?:\/\/[^\s<>]+/i)?.[0] || "";
  return match.replace(/[),.!?;:'\"]+$/, "");
}

function communityLinkPreviewUrl(linkUrl: string, body: string) {
  const candidate = linkUrl.trim() || firstWebUrl(body);
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.hostname ? candidate : "";
  } catch {
    return "";
  }
}
const usStateCodes = new Set(["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC"]);
const usStateNames: Record<string, string> = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC" };
const usStateNameCodes = new Map(Object.entries(usStateNames).map(([name, code]) => [name.toLocaleLowerCase(), code]));
const indiaStateCodes: Record<string, string> = { AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BR: "Bihar", CT: "Chhattisgarh", GA: "Goa", GJ: "Gujarat", HR: "Haryana", HP: "Himachal Pradesh", JH: "Jharkhand", KA: "Karnataka", KL: "Kerala", MP: "Madhya Pradesh", MH: "Maharashtra", MN: "Manipur", ML: "Meghalaya", MZ: "Mizoram", NL: "Nagaland", OD: "Odisha", OR: "Odisha", PB: "Punjab", RJ: "Rajasthan", SK: "Sikkim", TN: "Tamil Nadu", TS: "Telangana", TG: "Telangana", TR: "Tripura", UP: "Uttar Pradesh", UK: "Uttarakhand", UT: "Uttarakhand", WB: "West Bengal", AN: "Andaman and Nicobar Islands", CH: "Chandigarh", DH: "Dadra and Nagar Haveli and Daman and Diu", DL: "Delhi", JK: "Jammu and Kashmir", LA: "Ladakh", LD: "Lakshadweep", PY: "Puducherry" };
const indiaStateNameCodes = new Map(Object.entries(indiaStateCodes).map(([code, name]) => [name.toLocaleLowerCase(), code]));
function normalizedUsCityKey(value: string) {
  let parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 3 && /^(?:US|USA|United States)$/i.test(parts[2])) parts = parts.slice(0, 2);
  if (parts.length !== 2) return "";
  const region = usStateCodes.has(parts[1].toUpperCase()) ? parts[1].toUpperCase() : usStateNameCodes.get(parts[1].toLocaleLowerCase());
  return region ? `${parts[0].toLocaleLowerCase()},${region}` : "";
}
function normalizedIndiaCityKey(value: string) {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  const country = parts[parts.length - 1]?.toUpperCase();
  if (country !== "IN" && country !== "INDIA") return "";
  const city = parts[0] || "";
  if (!city) return "";
  const rawState = parts.length >= 3 ? parts[1] || "" : "";
  const code = indiaStateCodes[rawState.toUpperCase()] || indiaStateNameCodes.get(rawState.toLocaleLowerCase()) || rawState.toLocaleUpperCase();
  return `${city.toLocaleLowerCase()},${code},IN`;
}
function normalizedCityKey(value: string) {
  return normalizedUsCityKey(value) || normalizedIndiaCityKey(value);
}
function normalizedLocationLabel(value: string) {
  let parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  // A two-part label such as "Indianapolis, IN" is a US city/state label.
  // Only treat IN as India when an Indian state is also present (for example
  // "Mumbai, MH, IN"). Checking India first previously turned Indiana into
  // the country name in the People Map city picker.
  if (parts.length >= 3 && /^(?:IN|India)$/i.test(parts[parts.length - 1] || "")) {
    const city = parts[0] || "";
    const rawState = parts.length >= 3 ? parts[1] || "" : "";
    const code = indiaStateCodes[rawState.toUpperCase()] || indiaStateNameCodes.get(rawState.toLocaleLowerCase()) || rawState;
    const state = indiaStateCodes[code.toUpperCase()] || rawState;
    return [city, state, "India"].filter(Boolean).join(", ");
  }
  if (parts.length === 3 && /^(?:US|USA|United States)$/i.test(parts[2])) parts = parts.slice(0, 2);
  if (parts.length !== 2) return value.trim();
  const region = usStateCodes.has(parts[1].toUpperCase()) ? parts[1].toUpperCase() : usStateNameCodes.get(parts[1].toLocaleLowerCase());
  return region ? `${parts[0]}, ${region}` : value.trim();
}
function communityPostLocation(area: string, city: string) {
  const cleanArea = area.trim();
  const cleanCity = normalizedLocationLabel(city);
  if (!cleanArea) return cleanCity;
  if (!cleanCity) return cleanArea;
  const comparable = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const areaKey = comparable(cleanArea);
  const cityKey = comparable(cleanCity);
  // A selected address or locality often already ends with City, ST. Showing
  // both produced labels such as “Bridgeport, CT · Bridgeport, CT”.
  if (areaKey === cityKey || areaKey.includes(cityKey)) return cleanArea;
  return `${cleanArea} · ${cleanCity}`;
}

const housingCommunityCategories = new Set<CommunityPost["category"]>([
  "HAVE_PLACE", "NEED_PLACE", "NEED_ROOMMATE", "HOUSING",
]);

const communityFactLabels: Record<string, string> = {
  rent: "Monthly rent",
  budget: "Monthly budget",
  availableDate: "Available from",
  moveIn: "Move-in date",
  moveInDate: "Move-in date",
  roomType: "Room type",
  leaseTerm: "Lease term",
  bathroomType: "Bathroom",
  genderPreference: "Who it suits",
  preference: "Preferences",
  location: "Location",
  neighborhood: "Neighborhood",
};

type CommunityFact = { id: string; label: string; value: string; wide?: boolean };

function isHousingCommunityPost(post: CommunityPost) {
  return post.sourceKind === "HOUSING" || housingCommunityCategories.has(post.category);
}

function communityPostFacts(post: CommunityPost): CommunityFact[] {
  const details = post.details || {};
  const values = Object.entries(details)
    .map(([key, value]) => [key, String(value || "").trim()] as const)
    .filter(([, value]) => Boolean(value));
  if (!isHousingCommunityPost(post)) {
    return values.slice(0, 6).map(([key, value]) => ({
      id: key,
      label: communityFactLabels[key] || key.replace(/([A-Z])/g, " $1").trim(),
      value,
    }));
  }

  const locationDetail = values.find(([key]) => key === "location" || key === "neighborhood")?.[1] || "";
  const location = communityPostLocation(locationDetail || post.area, post.city);
  const orderedKeys = ["rent", "budget", "availableDate", "moveInDate", "moveIn", "roomType", "leaseTerm", "bathroomType", "genderPreference", "preference"];
  const detailsByKey = new Map(values);
  const facts: CommunityFact[] = [];
  for (const key of orderedKeys) {
    const value = detailsByKey.get(key);
    if (!value) continue;
    facts.push({ id: key, label: communityFactLabels[key] || key, value });
    detailsByKey.delete(key);
  }
  for (const [key, value] of detailsByKey) {
    if (key === "location" || key === "neighborhood") continue;
    facts.push({ id: key, label: communityFactLabels[key] || key.replace(/([A-Z])/g, " $1").trim(), value });
  }
  // Location is intentionally part of the listing facts. It is where people
  // compare rent, availability, and room type—not a crowded piece of the
  // poster identity line. Exact home addresses remain excluded from Ask.
  return [
    ...facts.slice(0, location ? 6 : 7),
    ...(location ? [{ id: "listing-location", label: "Location", value: location, wide: true }] : []),
  ];
}

function ZoomableCommunityPhoto({ uri }: { uri: string }) {
  const scaleValue = useRef(new Animated.Value(1)).current;
  const translateXValue = useRef(new Animated.Value(0)).current;
  const translateYValue = useRef(new Animated.Value(0)).current;
  const gesture = useRef({ scale: 1, x: 0, y: 0, width: 1, height: 1, mode: "none" as "none" | "pan" | "pinch", startX: 0, startY: 0, startPanX: 0, startPanY: 0, startDistance: 1, startScale: 1, anchorX: 0, anchorY: 0 }).current;
  const updateTransform = (scale: number, x: number, y: number) => {
    const nextScale = Math.max(1, Math.min(4, scale));
    const maxX = (nextScale - 1) * gesture.width / 2;
    const maxY = (nextScale - 1) * gesture.height / 2;
    gesture.scale = nextScale;
    gesture.x = Math.max(-maxX, Math.min(maxX, x));
    gesture.y = Math.max(-maxY, Math.min(maxY, y));
    scaleValue.setValue(gesture.scale); translateXValue.setValue(gesture.x); translateYValue.setValue(gesture.y);
  };
  const beginPan = (touch: { pageX: number; pageY: number }) => { gesture.mode = "pan"; gesture.startX = touch.pageX; gesture.startY = touch.pageY; gesture.startPanX = gesture.x; gesture.startPanY = gesture.y; };
  const beginPinch = (touches: ReadonlyArray<{ pageX: number; pageY: number; locationX: number; locationY: number }>) => {
    if (touches.length < 2) return;
    gesture.mode = "pinch";
    gesture.startDistance = Math.max(1, Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY));
    gesture.startScale = gesture.scale;
    const midpointX = (touches[0].locationX + touches[1].locationX) / 2;
    const midpointY = (touches[0].locationY + touches[1].locationY) / 2;
    gesture.anchorX = (midpointX - gesture.width / 2 - gesture.x) / gesture.scale;
    gesture.anchorY = (midpointY - gesture.height / 2 - gesture.y) / gesture.scale;
  };
  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => { const touches = event.nativeEvent.touches; if (touches.length >= 2) beginPinch(touches); else if (touches[0]) beginPan(touches[0]); },
    onPanResponderStart: (event) => { if (event.nativeEvent.touches.length >= 2) beginPinch(event.nativeEvent.touches); },
    onPanResponderMove: (event) => {
      const touches = event.nativeEvent.touches;
      if (touches.length >= 2) {
        if (gesture.mode !== "pinch") beginPinch(touches);
        const distance = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
        const nextScale = gesture.startScale * distance / gesture.startDistance;
        const midpointX = (touches[0].locationX + touches[1].locationX) / 2;
        const midpointY = (touches[0].locationY + touches[1].locationY) / 2;
        updateTransform(nextScale, midpointX - gesture.width / 2 - nextScale * gesture.anchorX, midpointY - gesture.height / 2 - nextScale * gesture.anchorY);
      } else if (touches[0] && gesture.scale > 1) {
        if (gesture.mode !== "pan") beginPan(touches[0]);
        updateTransform(gesture.scale, gesture.startPanX + touches[0].pageX - gesture.startX, gesture.startPanY + touches[0].pageY - gesture.startY);
      }
    },
    onPanResponderRelease: () => { gesture.mode = "none"; if (gesture.scale < 1.02) updateTransform(1, 0, 0); },
    onPanResponderTerminate: () => { gesture.mode = "none"; },
  })).current;
  return <View style={styles.photoViewerStage} onLayout={(event) => { gesture.width = event.nativeEvent.layout.width; gesture.height = event.nativeEvent.layout.height; }} accessibilityLabel="Listing photo. Pinch with two fingers to zoom." {...responder.panHandlers}><Animated.Image source={{ uri: absoluteUrl(uri) }} style={[styles.photoViewerImage, { transform: [{ translateX: translateXValue }, { translateY: translateYValue }, { scale: scaleValue }] }]} resizeMode="contain" /></View>;
}

/**
 * A single post photo should keep its own proportions. The feed used to put
 * every photo into the same 330px-tall box, which cut off the top or bottom of
 * flyers and portrait images. Photo sets still use the compact grid below.
 */
function CommunitySinglePostPhoto({ image, interactive, onPress, label }: { image: string; interactive: boolean; onPress: () => void; label: string }) {
  const [aspectRatio, setAspectRatio] = useState(1);
  const uri = absoluteUrl(image);
  const setLoadedAspectRatio = useCallback((width: number, height: number) => {
    if (width > 0 && height > 0) setAspectRatio(width / height);
  }, []);
  useEffect(() => {
    let mounted = true;
    // Image.onLoad is not consistently called again for an image already held
    // in the native cache. Ask for its dimensions explicitly so cached flyers
    // still receive the correct height.
    Image.getSize(uri, (width, height) => {
      if (mounted) setLoadedAspectRatio(width, height);
    }, () => undefined);
    return () => { mounted = false; };
  }, [uri, setLoadedAspectRatio]);
  const handleLoad = useCallback((event: { nativeEvent: { source?: { width?: number; height?: number } } }) => {
    const { width = 0, height = 0 } = event.nativeEvent.source || {};
    setLoadedAspectRatio(width, height);
  }, [setLoadedAspectRatio]);
  const photo = <Image source={{ uri }} style={styles.postMediaSingleImage} resizeMode="cover" onLoad={handleLoad} />;
  const containerStyle = [styles.postMediaSingle, { aspectRatio }];
  return interactive
    ? <TouchableOpacity style={containerStyle} activeOpacity={0.78} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>{photo}</TouchableOpacity>
    : <View style={containerStyle}>{photo}</View>;
}

function CommunityPostVideo({ video, style, contentFit = "cover", autoPlay = false }: { video: string; style: object; contentFit?: "contain" | "cover" | "fill"; autoPlay?: boolean }) {
  const [muted, setMuted] = useState(true);
  const player = useVideoPlayer(absoluteUrl(video), (instance) => {
    // Feed videos follow the familiar social convention: autoplay only while
    // visible, always start muted, and loop until the member scrolls away.
    instance.muted = true;
    instance.loop = true;
  });
  useEffect(() => {
    const statusSubscription = player.addListener("statusChange", ({ status }) => {
      if (status === "readyToPlay" && autoPlay) player.play();
    });
    return () => statusSubscription.remove();
  }, [autoPlay, player]);
  useEffect(() => {
    player.muted = muted;
    if (autoPlay) player.play();
    else player.pause();
  }, [autoPlay, muted, player]);
  // The full feed card opens its discussion when pressed. Stop a touch that
  // began on the native player from bubbling to that card: play/pause, seek,
  // fullscreen, and audio controls must remain video-only interactions.
  return <View
    style={style}
    onTouchStart={(event) => event.stopPropagation()}
    onTouchEnd={(event) => event.stopPropagation()}
  >
    <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls contentFit={contentFit} allowsFullscreen />
    <TouchableOpacity
      style={styles.communityVideoSoundButton}
      onPress={() => { const nextMuted = !muted; setMuted(nextMuted); if (!nextMuted) player.play(); }}
      accessibilityRole="button"
      accessibilityLabel={muted ? "Unmute video" : "Mute video"}
    >
      <Text style={styles.communityVideoSoundIcon}>{muted ? "🔇" : "🔊"}</Text>
    </TouchableOpacity>
  </View>;
}
function utcTimestamp(value: string) {
  if (!value) return Number.POSITIVE_INFINITY;
  return new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`).getTime();
}
function isActivePublicCountryPost(post: CommunityPost, localCity: string, localIds: Set<string>, country: string) {
  const expiresAt = utcTimestamp(post.expiresAt);
  return locationCountryCodeFromLabel(post.city) === country
    && Boolean(normalizedCityKey(post.city))
    && normalizedCityKey(post.city) !== normalizedCityKey(localCity)
    && !localIds.has(post.id)
    && post.status === "PUBLISHED"
    && post.fulfillmentStatus === "OPEN"
    && (!Number.isFinite(expiresAt) || expiresAt > Date.now())
    && post.community?.visibility !== "PRIVATE";
}
function previewOrFallback<T>(promise: Promise<T>, fallback: T, timeoutMs = 2500) {
  return Promise.race([promise.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), timeoutMs))]);
}

function SharedLinkCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<ChatLinkPreview | null>(null);
  const [previewImageFailed, setPreviewImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const fallbackHost = useMemo(() => {
    try { return new URL(url).hostname.replace(/^www\./, ""); }
    catch { return url; }
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setPreviewImageFailed(false);
    setFaviconFailed(false);
    void getChatLinkPreview(url)
      .then((payload) => { if (!cancelled) setPreview(payload.preview || null); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [url]);

  const title = preview?.title || preview?.siteName || fallbackHost;
  const host = preview?.siteName || preview?.host || fallbackHost;
  const fallbackFaviconUrl = useMemo(() => {
    try { return `${new URL(url).origin}/favicon.ico`; }
    catch { return ""; }
  }, [url]);
  const faviconUrl = preview?.faviconUrl || fallbackFaviconUrl;
  const destinationUrl = preview?.url || url;
  return (
    <TouchableOpacity
      style={[styles.linkCard, { backgroundColor: theme.colors.panel2, borderColor: theme.colors.line }]}
      activeOpacity={0.84}
      onPress={(event) => { event.stopPropagation(); void Linking.openURL(destinationUrl).catch((error) => Alert.alert("Link not opened", message(error))); }}
      accessibilityRole="link"
      accessibilityLabel={`Open helpful link from ${host}`}
    >
      {preview?.imageUrl && !previewImageFailed
        ? <Image source={{ uri: preview.imageUrl }} style={styles.linkPreviewImage} resizeMode="cover" onError={() => setPreviewImageFailed(true)} />
        : <View style={styles.linkPreviewPlaceholder}><Text style={styles.linkPreviewPlaceholderText}>↗</Text></View>}
      <View style={styles.linkContent}>
        <Text style={styles.linkLabel} numberOfLines={2}>{title}</Text>
        {preview?.description ? <Text style={styles.linkDescription} numberOfLines={2}>{preview.description}</Text> : null}
        <View style={styles.linkSource}>
          {faviconUrl && !faviconFailed
            ? <Image source={{ uri: faviconUrl }} style={styles.linkFavicon} resizeMode="contain" onError={() => setFaviconFailed(true)} />
            : <View style={styles.linkFaviconFallback}><Text style={styles.linkFaviconFallbackText}>↗</Text></View>}
          <Text style={styles.linkUrl} numberOfLines={1}>{host}</Text>
        </View>
      </View>
      <Text style={styles.linkChevron}>›</Text>
    </TouchableOpacity>
  );
}

export function CommunityScreen({ blockStoreReview, user, city, testimonials = [], onRequireLogin, onRequireSignup, onRequestGuestNotifications, onOpenHousing, onRideMessage, onOpenRides, onOpenRideSearch, onOpenRentalCars, onOpenRentalBooking, onOpenGas, gasPriceRefreshKey = 0, onOpenCommunity, onOpenUserChat, onProfileUpdated, onBottomTabsHiddenChange, onBottomTabsCompactChange, bottomTabsCompact = false, appearance, initialPostId = "", onInitialPostOpened, initialHousingMatchRequest, onInitialHousingMatchOpened }: Props) {
  const { language, setLanguage, t } = useLanguage();
  const tr = (en: string, te: string) => language === "te" ? te : en;
  const layout = useResponsiveLayout();
  const { width: viewportWidth } = useWindowDimensions();
  const compactPostActions = !layout.isTablet && viewportWidth < 390;
  // The topic strip stays on one line, so give the icon priority and scale
  // labels to the available device width rather than truncating the last tab.
  // Match the familiar Uber-style category rail: generous icon/label pairs
  // that scroll horizontally instead of compressing every title to fit.
  const topicIconSize = viewportWidth < 380 ? 32 : 36;
  const topicLabelSize = viewportWidth < 380 ? 14 : 16;
  const safeAreaInsets = useSafeAreaInsets();
  const notificationDockMotion = useRef(new Animated.Value(bottomTabsCompact ? 1 : 0)).current;
  const expandedNotificationDockBottom = Math.max(6, layout.navBottomInset - 10) + 62 + layout.navVisualOverlap + 4;
  const compactNotificationDockBottom = 5 + 48 + layout.navVisualOverlap + 4;
  const notificationDockBottom = notificationDockMotion.interpolate({ inputRange: [0, 1], outputRange: [expandedNotificationDockBottom, compactNotificationDockBottom] });
  useEffect(() => {
    Animated.timing(notificationDockMotion, { toValue: bottomTabsCompact ? 1 : 0, duration: 180, useNativeDriver: false }).start();
  }, [bottomTabsCompact, notificationDockMotion]);
  // React Native's Android page-sheet Modal can report a zero top inset even
  // when the device has a centered camera cutout. Keep the whole action row
  // below that system region instead of only making the row taller.
  const modalHeaderTopInset = Platform.OS === "android" ? Math.max(safeAreaInsets.top, 32) : safeAreaInsets.top;
  // `Appearance.setColorScheme` can update DynamicColorIOS before the hook
  // re-renders, so the app-level choice is the source of truth here.
  const systemColorScheme = useColorScheme();
  const isLight = appearance ? appearance === "light" : isLightAppearance(systemColorScheme);
  const initialFeedSnapshot = communityFeedSnapshots.get(communityFeedSnapshotKey(Number(user?.id || 0), city, "ALL", "", ""));
  const initialGroups = communityGroupSnapshots.get(normalizedLocationLabel(city).toLocaleLowerCase());
  const [posts, setPosts] = useState<CommunityPost[]>(() => initialFeedSnapshot?.posts || []);
  const [nationalPosts, setNationalPosts] = useState<CommunityPost[]>(() => initialFeedSnapshot?.nationalPosts || []);
  const [localHasMore, setLocalHasMore] = useState(() => initialFeedSnapshot?.localHasMore || false);
  const [nationalHasMore, setNationalHasMore] = useState(() => initialFeedSnapshot?.nationalHasMore || false);
  const [groups, setGroups] = useState<Community[]>(() => initialGroups || []);
  const [peopleSuggestions, setPeopleSuggestions] = useState<PeopleSuggestion[]>([]);
  const [referralLeadSuggestions, setReferralLeadSuggestions] = useState<PeopleSuggestion[]>([]);
  const [nearbyRideOffers, setNearbyRideOffers] = useState<RidePost[]>([]);
  // The Ask home should surface an actual trip when one is underway, rather
  // than making a rider hunt through a generic discovery card.
  const [rideActivityRows, setRideActivityRows] = useState<RidePost[]>([]);
  const activeRideActivity = useMemo(() => rideActivityRows.filter(isCurrentCommunityRide), [rideActivityRows]);
  const [driverPickupSequence, setDriverPickupSequence] = useState<RidePickupSequenceItem[]>([]);
  const [waitingEta, setWaitingEta] = useState<{id: string; minutes: number; expires: number} | null>(null);
  const [activeRideDriverLocation, setActiveRideDriverLocation] = useState<{
    rideId: string;
    phase?: string;
    latitude?: number;
    longitude?: number;
    ageSeconds?: number;
    stopsBefore?: number | null;
    pickingUp?: boolean | null;
    fixTime?: number;
    stale?: boolean;
    distanceMiles?: number | null;
    etaMinutes?: number | null;
    source?: "GEOAPIFY" | "GOOGLE_DIRECTIONS" | "ROUTED" | "STRAIGHT_LINE";
  } | null>(null);
  const [activeRideRouteCoordinates, setActiveRideRouteCoordinates] = useState<Array<{ latitude: number; longitude: number }>>([]);
  const activeRideRouteIdentityRef = useRef("");
  const activeRideRouteResumeRef = useRef(0);
  const activeRideJourneyRef = useRef<ScrollView>(null);
  const [activeRideJourneyFocusIndex, setActiveRideJourneyFocusIndex] = useState(0);
  const [driverPinEntry, setDriverPinEntry] = useState("");
  const [driverTripActionBusy, setDriverTripActionBusy] = useState(false);
  const [contactSuggestions, setContactSuggestions] = useState<FairFaresContact[]>([]);
  const [connections, setConnections] = useState<FairFaresContact[]>([]);
  const [peopleNetworkOpen, setPeopleNetworkOpen] = useState(false);
  const [peopleNetworkTab, setPeopleNetworkTab] = useState<"FOR_YOU" | "FRIENDS" | "MUTUALS" | "CONTACTS">("FOR_YOU");
  const [peopleSearchQuery, setPeopleSearchQuery] = useState("");
  const [peopleSearchResults, setPeopleSearchResults] = useState<PeopleSearchResult[]>([]);
  const [peopleSearchLoading, setPeopleSearchLoading] = useState(false);
  const [affiliationPromptReady, setAffiliationPromptReady] = useState(false);
  const [affiliationPromptDismissed, setAffiliationPromptDismissed] = useState(true);
  const [affiliationDraft, setAffiliationDraft] = useState("");
  const [affiliationType, setAffiliationType] = useState<"NEW_JOB" | "SCHOOL_COLLEGE">("NEW_JOB");
  const [affiliationSaving, setAffiliationSaving] = useState(false);
  const [savedContactMapPins, setSavedContactMapPins] = useState<PeopleMapMember[]>([]);
  const [contactSuggestionsLoading, setContactSuggestionsLoading] = useState(false);
  const [contactSuggestionsChecked, setContactSuggestionsChecked] = useState(false);
  const [peopleMapOpen, setPeopleMapOpen] = useState(false);
  const [peopleMapSetupOpen, setPeopleMapSetupOpen] = useState(false);
  const [peopleMapSetupStep, setPeopleMapSetupStep] = useState<1 | 2>(1);
  const [peopleMapPlannerOpen, setPeopleMapPlannerOpen] = useState(false);
  const [peopleMapInitialFocus, setPeopleMapInitialFocus] = useState<{ latitude: number; longitude: number } | null>(null);
  const [peopleMapListOpen, setPeopleMapListOpen] = useState(false);
  const [peopleMapCompany, setPeopleMapCompany] = useState("");
  const [peopleMapHousingFilter, setPeopleMapHousingFilter] = useState<"" | "NEED_PLACE" | "NEED_ROOMMATE" | "HAVE_PLACE">("");
  const [peopleMapFiltersExpanded, setPeopleMapFiltersExpanded] = useState(true);
  const [peopleMapMoreBusy, setPeopleMapMoreBusy] = useState(false);
  const [peopleMapCityPool, setPeopleMapCityPool] = useState<PeopleMapCityPool | null>(null);
  // A map pan should extend the explored area, not replace it. Keep every
  // city pool loaded during this map session so earlier pins stay visible and
  // returning to a city is instant.
  const [peopleMapLoadedPools, setPeopleMapLoadedPools] = useState<Record<string, PeopleMapCityPool>>({});
  const [peopleMapOverview, setPeopleMapOverview] = useState(false);
  const [peopleMapFollowFocus, setPeopleMapFollowFocus] = useState(true);
  const [peopleMapMember, setPeopleMapMember] = useState<MemberProfileTarget | null>(null);
  const [peopleMapContact, setPeopleMapContact] = useState<PeopleMapMember | null>(null);
  const [peopleMapMemberProfile, setPeopleMapMemberProfile] = useState<Awaited<ReturnType<typeof getCommunityUserProfile>> | null>(null);
  const [peopleMapMemberLoading, setPeopleMapMemberLoading] = useState(false);
  const peopleMapViewportKeyRef = useRef("");
  const peopleMapViewportRequestRef = useRef(0);
  // Reverse geocoding is a convenience, not the source of truth for map
  // discovery. Keep a small backend-provided city index as a session cache so
  // a pan can still attach the nearest FairFares city if native geocoding is
  // unavailable or names an area where there are no members.
  const peopleMapKnownCitiesRef = useRef<Array<{ city: string; latitude: number; longitude: number }>>([]);
  const peopleMapMemberRequestRef = useRef(0);
  const cachePeopleMapPool = useCallback((pool: PeopleMapCityPool, replace = false, select = true) => {
    const key = normalizedCityKey(pool.city) || pool.city.trim().toLocaleLowerCase();
    if (select) setPeopleMapCityPool(pool);
    setPeopleMapLoadedPools((current) => replace ? { [key]: pool } : { ...current, [key]: pool });
  }, []);
  const peopleMapPlannerEntrance = useRef(new Animated.Value(0)).current;
  const peopleMapPlannerPulse = useRef(new Animated.Value(0)).current;
  const peopleMapPromptPulse = useRef(new Animated.Value(0)).current;
  const [relocationPlannerOpen, setRelocationPlannerOpen] = useState(false);
  const [relocationCityDraft, setRelocationCityDraft] = useState(user?.localCity || user?.relocationCity || city || "");
  const [movingCityDraft, setMovingCityDraft] = useState(user?.relocationCity || "");
  const [relocationMonthDraft, setRelocationMonthDraft] = useState(user?.relocationCity ? user.relocationMonth || "" : "");
  const [relocationCompanyDraft, setRelocationCompanyDraft] = useState(user?.relocationCompany || "");
  const [relocationReasonDraft, setRelocationReasonDraft] = useState<RelocationReason>(user?.relocationCity ? user.relocationReason || "" : "");
  const [relocationCityOptions, setRelocationCityOptions] = useState<string[]>([]);
  const [peopleMapCompanyOptions, setPeopleMapCompanyOptions] = useState<string[]>([]);
  const [peopleMapCityInputFocused, setPeopleMapCityInputFocused] = useState(false);
  const [peopleMapCompanyInputFocused, setPeopleMapCompanyInputFocused] = useState(false);
  const [relocationCityOptionsLoading, setRelocationCityOptionsLoading] = useState(false);
  const [relocationSaving, setRelocationSaving] = useState(false);
  const [groupSuggestionCity, setGroupSuggestionCity] = useState(city);
  const [currentDeviceCity, setCurrentDeviceCity] = useState("");
  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [cityDraft, setCityDraft] = useState("");
  const [cityOptions, setCityOptions] = useState<string[]>([]);
  const [cityOptionsLoading, setCityOptionsLoading] = useState(false);
  const [locationRefreshKey, setLocationRefreshKey] = useState(0);
  const [feedCityPreferenceReady, setFeedCityPreferenceReady] = useState(false);
  const [locationResolving, setLocationResolving] = useState(false);
  const [lowestGasPrice, setLowestGasPrice] = useState<number | null>(null);
  const [gasPreviewCoordinates, setGasPreviewCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const category: string = "ALL";
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [actionNotice, setActionNotice] = useState<CommunityActionNotice | null>(null);
  const [actionNoticeRefreshKey, setActionNoticeRefreshKey] = useState(0);
  const actionNoticeMotion = useRef(new Animated.Value(0)).current;
  const actionNoticeVisible = useRef(false);
  const showActionNotice = useCallback((next: CommunityActionNotice) => {
    setActionNotice((current) => {
      const currentPriority = current?.priority ?? 0;
      const nextPriority = next.priority ?? 50;
      // Keep the most important outstanding action visible. A person should
      // never lose a just-created match to a routine ride status refresh.
      return current && current.id !== next.id && currentPriority > nextPriority ? current : next;
    });
  }, []);

  const affiliationPromptKey = useMemo(() => `fairfares.affiliation-prompt.v1.${Number(user?.id || 0)}`, [user?.id]);
  const showAffiliationPrompt = Boolean(user && !user.relocationCompany?.trim() && affiliationPromptReady && !affiliationPromptDismissed);
  // This is profile context, not a map location. Keep it explicit so people
  // understand why the map opens where it does without suggesting live tracking.
  const peopleMapSavedLocation = user?.localCity?.trim() || user?.relocationCity?.trim() || "";
  const peopleMapSavedAffiliation = user?.relocationCompany?.trim()
    ? `${user?.relocationReason === "SCHOOL_COLLEGE" ? "Studies at" : "Works at"} ${user.relocationCompany.trim()}`
    : "";
  const peopleMapSavedProfileContext = [peopleMapSavedLocation, peopleMapSavedAffiliation].filter(Boolean).join(" · ");

  useEffect(() => {
    let active = true;
    setAffiliationPromptReady(false);
    setAffiliationDraft("");
    setAffiliationType("NEW_JOB");
    if (!user?.id || user.relocationCompany?.trim()) {
      setAffiliationPromptDismissed(true);
      if (active) setAffiliationPromptReady(true);
      return () => { active = false; };
    }
    void AsyncStorage.getItem(affiliationPromptKey).then((value) => {
      if (!active) return;
      setAffiliationPromptDismissed(value === "dismissed");
      setAffiliationPromptReady(true);
    }).catch(() => {
      if (!active) return;
      setAffiliationPromptDismissed(false);
      setAffiliationPromptReady(true);
    });
    return () => { active = false; };
  }, [affiliationPromptKey, user?.id, user?.relocationCompany]);

  const dismissAffiliationPrompt = useCallback(() => {
    setAffiliationPromptDismissed(true);
    void AsyncStorage.setItem(affiliationPromptKey, "dismissed");
  }, [affiliationPromptKey]);

  const saveAffiliation = useCallback(async () => {
    const companyOrSchool = affiliationDraft.trim();
    if (!companyOrSchool || affiliationSaving) return;
    setAffiliationSaving(true);
    try {
      const response = await updateMobileProfile({ relocationCompany: companyOrSchool, relocationReason: affiliationType });
      if (response.user) onProfileUpdated(response.user);
      dismissAffiliationPrompt();
    } catch (error) {
      Alert.alert("Could not save", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setAffiliationSaving(false);
    }
  }, [affiliationDraft, affiliationSaving, affiliationType, dismissAffiliationPrompt, onProfileUpdated]);

  useEffect(() => {
    peopleMapPlannerEntrance.stopAnimation();
    peopleMapPlannerPulse.stopAnimation();
    if (!peopleMapPlannerOpen) {
      peopleMapPlannerEntrance.setValue(0);
      peopleMapPlannerPulse.setValue(0);
      return undefined;
    }
    peopleMapPlannerEntrance.setValue(0);
    const entrance = Animated.spring(peopleMapPlannerEntrance, {
      toValue: 1,
      damping: 15,
      stiffness: 155,
      mass: 0.82,
      useNativeDriver: true,
    });
    entrance.start();
    let pulse: Animated.CompositeAnimation | null = null;
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!active || reduceMotion) return;
      pulse = Animated.loop(Animated.sequence([
        Animated.timing(peopleMapPlannerPulse, { toValue: 1, duration: 1700, useNativeDriver: true }),
        Animated.timing(peopleMapPlannerPulse, { toValue: 0, duration: 1700, useNativeDriver: true }),
      ]));
      pulse.start();
    }).catch(() => undefined);
    return () => {
      active = false;
      entrance.stop();
      pulse?.stop();
    };
  }, [peopleMapPlannerEntrance, peopleMapPlannerOpen, peopleMapPlannerPulse]);

  useEffect(() => {
    peopleMapPromptPulse.stopAnimation();
    if (!peopleMapOpen) {
      peopleMapPromptPulse.setValue(0);
      return undefined;
    }
    let active = true;
    let pulse: Animated.CompositeAnimation | undefined;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!active || reduceMotion) return;
      pulse = Animated.loop(Animated.sequence([
        Animated.timing(peopleMapPromptPulse, { toValue: 1, duration: 1500, useNativeDriver: true }),
        Animated.timing(peopleMapPromptPulse, { toValue: 0, duration: 1500, useNativeDriver: true }),
      ]));
      pulse.start();
    }).catch(() => undefined);
    return () => {
      active = false;
      pulse?.stop();
    };
  }, [peopleMapOpen, peopleMapPromptPulse]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setActionNoticeRefreshKey((current) => current + 1);
        setLocationRefreshKey((current) => current + 1);
      }
    });
    return () => subscription.remove();
  }, []);
  const lastFeedScrollOffset = useRef(0);
  const heroEntrance = useRef(new Animated.Value(0)).current;
  const gasIconScale = useRef(new Animated.Value(1)).current;
  const gasIconShake = useRef(new Animated.Value(0)).current;
  const [loading, setLoading] = useState(!initialFeedSnapshot);
  const [feedReadyForSecondaryReads, setFeedReadyForSecondaryReads] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState("");
  const [detail, setDetail] = useState<CommunityPost | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [photoViewer, setPhotoViewer] = useState<{ images: string[]; index: number; returnToPost: CommunityPost | null } | null>(null);
  const memberProfileSheetRef = useRef<MemberProfileSheetHandle>(null);
  const pendingMemberProfileRef = useRef<MemberProfileTarget | null>(null);
  const pendingMapActionRef = useRef<{ type: "chat"; userId: number } | { type: "housing"; postId: string } | null>(null);
  const pendingPhotoViewerRef = useRef<{ images: string[]; index: number; returnToPost: CommunityPost | null } | null>(null);
  const pendingPhotoReturnRef = useRef<CommunityPost | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerReplyTarget, setAnswerReplyTarget] = useState<{ id: string; name: string } | null>(null);
  const [editingAnswerId, setEditingAnswerId] = useState("");
  const [expandedReplyThreads, setExpandedReplyThreads] = useState<Set<string>>(() => new Set());
  const [guestIdentity, setGuestIdentity] = useState("");
  const [guestRemaining, setGuestRemaining] = useState(6);
  const [guestBenefitsOpen, setGuestBenefitsOpen] = useState(false);
  const pendingGuestAuth = useRef<"signup" | "login" | "">("");
  const [form, setForm] = useState(emptyCommunityPostForm);
  const [listingCity, setListingCity] = useState("");
  const [housingCurrentCity, setHousingCurrentCity] = useState("");
  const [housingMoveAnswer, setHousingMoveAnswer] = useState<"" | "YES" | "NO">("");
  const [housingMoveMonth, setHousingMoveMonth] = useState("");
  const isNewHousingPost = !editingPostId && ["HAVE_PLACE", "NEED_PLACE", "NEED_ROOMMATE"].includes(form.category);
  const housingCitiesDiffer = Boolean(normalizedCityKey(housingCurrentCity) && normalizedCityKey(listingCity)
    && normalizedCityKey(housingCurrentCity) !== normalizedCityKey(listingCity));
  useEffect(() => {
    if (!composerOpen) return;
    setListingCity(groupSuggestionCity);
    setHousingCurrentCity(user?.localCity || "");
    setHousingMoveAnswer("");
    setHousingMoveMonth("");
  }, [composerOpen]);
  useEffect(() => {
    setHousingMoveAnswer("");
    setHousingMoveMonth("");
  }, [listingCity, housingCurrentCity, form.category]);
  const [postValidation, setPostValidation] = useState<{ title?: string; body?: string }>({});
  const composerLinkPreviewUrl = useMemo(() => communityLinkPreviewUrl(form.linkUrl, form.body), [form.linkUrl, form.body]);
  const composerLinkIsFromField = Boolean(form.linkUrl.trim());
  const [publishing, setPublishing] = useState(false);
  const [housingMatchesOpen, setHousingMatchesOpen] = useState(false);
  const [housingMatchesLoading, setHousingMatchesLoading] = useState(false);
  const [housingMatches, setHousingMatches] = useState<HousingPost[]>([]);
  const [housingMatchKind, setHousingMatchKind] = useState<"places" | "renters" | "roommates">("places");
  const [housingMatchCity, setHousingMatchCity] = useState("");
  const [housingMatchArea, setHousingMatchArea] = useState("");
  const [housingMatchIndex, setHousingMatchIndex] = useState(0);
  const [deferHousingMatchPill, setDeferHousingMatchPill] = useState(false);
  const [expandedHousingMatchId, setExpandedHousingMatchId] = useState("");
  const housingMatchSwipeX = useRef(new Animated.Value(0)).current;
  const hydratedHousingMatchRequestRef = useRef("");
  // Name results from the member's point of view. A host should see people
  // seeking a place; a renter should see available places; a roommate seeker
  // should see other roommate seekers.
  const housingMatchLabel = housingMatchKind === "renters"
    ? "people who need a place"
    : housingMatchKind === "roommates"
      ? "people who need a roommate"
      : "available places";
  const housingMatchSingularLabel = housingMatchKind === "renters"
    ? "person who needs a place"
    : housingMatchKind === "roommates"
      ? "person who needs a roommate"
      : "available place";
  // The dock is intentionally compact. Keep its copy scannable and reserve
  // the complete explanation for the match sheet after the member taps View.
  const housingMatchPillLabel = housingMatchKind === "renters"
    ? "renter matches"
    : housingMatchKind === "roommates"
      ? "roommate matches"
      : "place matches";
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(null);
  const [videoUploadPath, setVideoUploadPath] = useState<"preparing" | "direct-r2" | "relay" | null>(null);
  const [communityVideoProgress, setCommunityVideoProgress] = useState<Record<string, number>>({});
  const composerBaselineRef = useRef("");
  const [groupBusyId, setGroupBusyId] = useState("");
  const [expandedReactionTarget, setExpandedReactionTarget] = useState("");
  const [visibleVideoPostIds, setVisibleVideoPostIds] = useState<Set<string>>(() => new Set());
  const onFeedViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ isViewable?: boolean; item: CommunityFeedRow }> }) => {
    const next = new Set<string>();
    for (const item of viewableItems) {
      if (!item.isViewable || item.item.kind !== "post") continue;
      if ((item.item.post.media || []).some((media) => media.type === "VIDEO")) next.add(item.item.post.id);
    }
    setVisibleVideoPostIds((current) => current.size === next.size && [...current].every((id) => next.has(id)) ? current : next);
  }).current;
  const feedVideoViewabilityConfig = useRef({ itemVisiblePercentThreshold: 70 }).current;
  const reactionRequests = useRef(new Set<string>());
  const reactionLongPressTarget = useRef("");
  const groupLoadGeneration = useRef(0);
  const feedLoadGeneration = useRef(0);
  const fallbackNationalOffset = useRef(0);
  const manualFeedCity = useRef(false);
  const feedCityStorageKey = `fairfares.ask.feed-city.${Number(user?.id || 0) || "guest"}`;
  useEffect(() => { if (!detail) setPhotoViewer(null); }, [detail]);
  const communityReviews = useMemo(() => {
    const usable = testimonials.filter((item) => Number(item.rating || 0) >= 4 && String(item.message || "").trim().length > 0);
    return usable.length ? usable.slice(0, 8) : [communityReviewFallback];
  }, [testimonials]);
  const acrossCountryName = locationCountryCodeFromLabel(groupSuggestionCity || city) === "IN" ? "India" : "USA";
  const displayedGasPrice = lowestGasPrice ?? 3.54;
  const peopleDiscoveryMembers = useMemo<FloatingPersonSuggestion[]>(() => {
    const contactIds = new Set(contactSuggestions.map((suggestion) => suggestion.id));
    return [
      ...contactSuggestions.map((suggestion) => ({
        id: suggestion.id,
        name: suggestion.name,
        photoUrl: suggestion.photoUrl,
        city: suggestion.city,
        companyName: suggestion.companyName,
        housingIntent: suggestion.housingIntent,
        tag: "In your contacts",
      })),
      ...peopleSuggestions
        .filter((suggestion) => !contactIds.has(suggestion.id))
        .map((suggestion) => ({
          id: suggestion.id,
          name: suggestion.name,
          photoUrl: suggestion.photoUrl,
          companyName: suggestion.companyName,
          housingIntent: suggestion.housingIntent,
          tag: peopleSuggestionTag(suggestion.reason, suggestion.city, suggestion.housingIntent),
          ratingLabel: suggestion.ratingSummary?.count ? suggestion.ratingSummary.label : undefined,
          canDismiss: true,
          sourceSuggestion: suggestion,
        })),
    ].slice(0, floatingPersonPositions.length);
  }, [contactSuggestions, peopleSuggestions]);
  const peopleDiscoveryPrimaryTags = useMemo(() => peopleDiscoveryLocationTags(peopleDiscoveryMembers[0]), [peopleDiscoveryMembers]);
  const peopleMapMembers = useMemo<PeopleMapMember[]>(() => {
    if (peopleMapCityPool) {
      const loadedPools = Object.values(peopleMapLoadedPools);
      const pools = loadedPools.length ? loadedPools : [peopleMapCityPool];
      const cityPeople = pools.flatMap((pool) => pool.people.map((person) => ({
        ...person,
        source: "MUTUAL" as const,
        areaTotal: pool.total,
        companyMatchCount: pool.companyMatches,
        boosted: person.companyMatch,
      }))).filter((person, index, people) => people.findIndex((candidate) => candidate.id === person.id) === index);
      const intentFiltered = peopleMapHousingFilter ? cityPeople.filter((person) => person.housingIntent === peopleMapHousingFilter) : cityPeople;
      const loadedCities = new Set(pools.map((pool) => normalizedCityKey(pool.city)));
      return [...intentFiltered, ...savedContactMapPins.filter((contact) => loadedCities.has(normalizedCityKey(contact.city)))];
    }
    const contactIds = new Set(contactSuggestions.map((suggestion) => suggestion.id));
    return [
      ...contactSuggestions.map((suggestion) => ({ ...suggestion, source: "CONTACT" as const })),
      ...savedContactMapPins,
      ...peopleSuggestions.filter((suggestion) => !contactIds.has(suggestion.id)).map((suggestion) => ({
        id: suggestion.id,
        name: suggestion.name,
        photoUrl: suggestion.photoUrl,
        city: suggestion.city || "",
        latitude: Number(suggestion.latitude || 0),
        longitude: Number(suggestion.longitude || 0),
        source: "MUTUAL" as const,
      })),
    ];
  }, [contactSuggestions, peopleMapCityPool, peopleMapHousingFilter, peopleMapLoadedPools, peopleSuggestions, savedContactMapPins]);
  const peopleMapIntentCounts = useMemo(() => ({
    needPlace: peopleMapCityPool?.people.filter((person) => person.housingIntent === "NEED_PLACE").length || 0,
    havePlace: peopleMapCityPool?.people.filter((person) => person.housingIntent === "HAVE_PLACE").length || 0,
    roommates: peopleMapCityPool?.people.filter((person) => person.housingIntent === "NEED_ROOMMATE").length || 0,
  }), [peopleMapCityPool]);
  const peopleMapMoveSuggestion = useMemo(
    () => peopleMapCityPool?.people.find((person) => person.moving) || null,
    [peopleMapCityPool],
  );
  const peopleNetworkPeople = useMemo(() => {
    if (peopleNetworkTab === "FRIENDS") return connections.map((person) => ({ ...person, relationshipLabel: "Connected friend" }));
    if (peopleNetworkTab === "CONTACTS") return contactSuggestions.map((person) => ({ ...person, relationshipLabel: "In your contacts" }));
    const mutualsOnly = peopleNetworkTab === "MUTUALS";
    return peopleSuggestions
      .filter((person) => person.reason.toLowerCase().includes("mutual") === mutualsOnly)
      .map((person) => ({
        ...person,
        relationshipLabel: peopleSuggestionTag(person.reason, person.city, person.housingIntent),
      }));
  }, [connections, contactSuggestions, peopleNetworkTab, peopleSuggestions]);

  useEffect(() => {
    const query = peopleSearchQuery.trim();
    if (!peopleNetworkOpen || query.length < 2) {
      setPeopleSearchResults([]);
      setPeopleSearchLoading(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setPeopleSearchLoading(true);
      void searchPeople(query).then((results) => { if (!cancelled) setPeopleSearchResults(results); }).catch(() => { if (!cancelled) setPeopleSearchResults([]); }).finally(() => { if (!cancelled) setPeopleSearchLoading(false); });
    }, 260);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [peopleNetworkOpen, peopleSearchQuery]);

  useEffect(() => {
    if (!user?.id || !feedReadyForSecondaryReads || loading || refreshing) { setConnections([]); return; }
    void getPeopleConnections().then(setConnections).catch(() => setConnections([]));
  }, [feedReadyForSecondaryReads, loading, refreshing, user?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id || !feedReadyForSecondaryReads || loading || refreshing) {
      setContactSuggestions([]);
      return () => { cancelled = true; };
    }
    const cacheKey = `fairfares:people-contact-suggestions:v2:${user.id}`;
    void AsyncStorage.getItem(cacheKey).then((stored) => {
      if (cancelled || !stored) return;
      try {
        const cached = JSON.parse(stored) as { savedAt?: number; people?: FairFaresContact[] };
        if (Date.now() - Number(cached.savedAt || 0) < 6 * 60 * 60 * 1000 && Array.isArray(cached.people)) setContactSuggestions(cached.people);
      } catch { /* Ignore an invalid local cache. */ }
    });
    const timer = setTimeout(() => {
      void getPeopleContactPool()
        .then((people) => {
          if (cancelled) return;
          setContactSuggestions(people);
          void AsyncStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), people }));
        })
        .catch(() => { if (!cancelled) setContactSuggestions([]); });
    }, 700);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [feedReadyForSecondaryReads, loading, refreshing, user?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id || !feedReadyForSecondaryReads || loading || refreshing) {
      setReferralLeadSuggestions([]);
      return () => { cancelled = true; };
    }
    const timer = setTimeout(() => {
      void getReferralLeadSuggestions()
        .then((suggestions) => { if (!cancelled) setReferralLeadSuggestions(suggestions); })
        .catch(() => { if (!cancelled) setReferralLeadSuggestions([]); });
    }, 1050);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [feedReadyForSecondaryReads, loading, refreshing, user?.id, user?.relocationCompany, user?.relocationReason, user?.localCity, user?.relocationCity]);

  useEffect(() => {
    let cancelled = false;
    // Route recommendations are personal: start with the member's saved
    // current city, rather than the city currently selected for the feed.
    const routeCity = currentDeviceCity || groupSuggestionCity || city;
    if (!routeCity || !feedReadyForSecondaryReads || loading || refreshing) {
      setNearbyRideOffers([]);
      return () => { cancelled = true; };
    }
    const timer = setTimeout(() => {
      void getRides(routeCity, "", "", "CARPOOL_OFFER")
        .then((rides) => {
          if (cancelled) return;
          setNearbyRideOffers(rides);
        })
        .catch(() => { if (!cancelled) { setNearbyRideOffers([]); } });
    }, 1250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [city, currentDeviceCity, feedReadyForSecondaryReads, groupSuggestionCity, loading, refreshing]);


  const dismissPeopleSuggestion = useCallback((suggestion: PeopleSuggestion) => {
    setPeopleSuggestions((current) => current.filter((item) => item.id !== suggestion.id));
    void hidePeopleSuggestion(suggestion.id).catch(() => {
      // A dismissed card stays out of this session even if the device is offline.
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id || !feedReadyForSecondaryReads || loading || refreshing) {
      setPeopleSuggestions([]);
      return () => { cancelled = true; };
    }
    const cacheKey = `fairfares:people-suggestions:v1:${user.id}`;
    void AsyncStorage.getItem(cacheKey).then((stored) => {
      if (cancelled || !stored) return;
      try {
        const cached = JSON.parse(stored) as { savedAt?: number; people?: PeopleSuggestion[] };
        if (Date.now() - Number(cached.savedAt || 0) < 6 * 60 * 60 * 1000 && Array.isArray(cached.people)) setPeopleSuggestions(cached.people);
      } catch { /* Ignore an invalid local cache. */ }
    });
    const timer = setTimeout(() => {
      void getPeopleSuggestions()
        .then((suggestions) => {
          if (cancelled) return;
          setPeopleSuggestions(suggestions);
          void AsyncStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), people: suggestions }));
        })
        .catch(() => { if (!cancelled) setPeopleSuggestions([]); });
    }, 850);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [feedReadyForSecondaryReads, loading, refreshing, user?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id) {
      setRideActivityRows([]);
      return () => { cancelled = true; };
    }

    // Paint an active trip from the last successful read immediately after a
    // cold start. The network read below remains authoritative and replaces
    // this snapshot as soon as it completes.
    const snapshotKey = `${ACTIVE_RIDE_SNAPSHOT_KEY_PREFIX}.${user.id}`;
    void AsyncStorage.getItem(snapshotKey).then((stored) => {
      if (cancelled || !stored) return;
      try {
        const snapshot = JSON.parse(stored) as { savedAt?: number; rides?: RidePost[] };
        if (Date.now() - Number(snapshot.savedAt || 0) > 30 * 60 * 1000 || !Array.isArray(snapshot.rides)) return;
        const activeSnapshot = snapshot.rides.filter(isCurrentCommunityRide);
        if (activeSnapshot.length) setRideActivityRows(activeSnapshot);
      } catch {
        // Ignore a corrupt or outdated local snapshot.
      }
    }).catch(() => undefined);

    // The active-trip map is not a secondary notice: it is the driver's and
    // rider's live safety surface. Start this request immediately so the map
    // can paint with the feed instead of appearing after the old 2.5s notice
    // delay. Rental/housing reads remain deferred below.
    const rideRead = getRideActivitySummary(20, 0).then((result) => result.rides);
    void rideRead.then((rides) => {
      if (!cancelled) {
        setRideActivityRows(rides);
        void AsyncStorage.setItem(snapshotKey, JSON.stringify({ savedAt: Date.now(), rides: rides.filter(isCurrentCommunityRide) })).catch(() => undefined);
      }
    }).catch(() => {
      // Keep the current trip visible while connectivity recovers.
    });

    const timer = setTimeout(() => {
      // Rental and housing only power the secondary notice, so defer them
      // until the feed and the active-trip map have had priority.
      void Promise.allSettled([rideRead, getRentalBookings(), getHousingActivity()]).then(([rideResult, rentalResult, housingResult]) => {
        if (cancelled) return;
        const rides = rideResult.status === "fulfilled" ? rideResult.value.filter(isCurrentCommunityRide) : [] as RidePost[];
        const bookings = rentalResult.status === "fulfilled" ? rentalResult.value : [] as RentalServiceBooking[];
        const housingPosts = housingResult.status === "fulfilled" ? housingResult.value : [] as HousingActivityPost[];
        const actionableBooking = bookings.find((booking) => booking.status === "PICKUP_SUBMITTED" && booking.handoff?.pickupAcceptanceStatus === "PENDING")
        || bookings.find((booking) => booking.status === "RETURN_SUBMITTED" && booking.handoff?.returnReviewStatus === "CHARGES_PENDING")
        || bookings.find((booking) => booking.status === "PICKED_UP" && booking.extensionPaymentStatus === "PENDING" && Number(booking.extensionPaymentDue || 0) > 0)
        || bookings.find((booking) => ["MODIFIED", "CANCELLATION_REQUESTED"].includes(booking.status))
        || bookings.find((booking) => booking.status === "CONFIRMED" && booking.paymentStatus === "HOLD_PAID")
        || bookings.find((booking) => booking.status === "CONFIRMED" && booking.paymentStatus === "PAID" && booking.depositStatus !== "AUTHORIZED")
        || bookings.find((booking) => booking.status === "PICKED_UP" && booking.paymentStatus === "PAID")
        || bookings.find((booking) => booking.status === "CONFIRMED" && booking.paymentStatus === "PAID" && booking.depositStatus === "AUTHORIZED");

        if (actionableBooking) {
        const pickupReview = actionableBooking.status === "PICKUP_SUBMITTED" && actionableBooking.handoff?.pickupAcceptanceStatus === "PENDING";
        const returnReview = actionableBooking.status === "RETURN_SUBMITTED" && actionableBooking.handoff?.returnReviewStatus === "CHARGES_PENDING";
        const extensionDue = actionableBooking.extensionPaymentStatus === "PENDING" && Number(actionableBooking.extensionPaymentDue || 0) > 0;
        const modificationReview = actionableBooking.status === "MODIFIED";
        const cancellationReview = actionableBooking.status === "CANCELLATION_REQUESTED";
        const balanceDue = actionableBooking.paymentStatus === "HOLD_PAID";
        const depositDue = actionableBooking.paymentStatus === "PAID" && actionableBooking.depositStatus !== "AUTHORIZED";
        const rentalInProgress = actionableBooking.status === "PICKED_UP";
        const amount = extensionDue
          ? actionableBooking.extensionPaymentDueLabel || "approved amount"
          : balanceDue
            ? actionableBooking.dueAtPickupLabel || "remaining balance"
            : `$${Number(actionableBooking.depositAmount || 250).toFixed(2)}`;
        showActionNotice({
          id: `rental:${actionableBooking.id}:${actionableBooking.paymentStatus}:${actionableBooking.depositStatus || ""}:${actionableBooking.extensionPaymentStatus || ""}:${actionableBooking.handoff?.returnReviewStatus || ""}`,
          icon: pickupReview ? "📋" : returnReview ? "⚠️" : extensionDue ? "↗" : modificationReview || cancellationReview ? "⏳" : balanceDue ? "💳" : depositDue ? "🔒" : rentalInProgress ? "⏱" : "🚗",
          eyebrow: pickupReview ? "Pickup condition ready" : returnReview ? "Return review in progress" : extensionDue ? "Approved rental extension" : modificationReview ? "Rental modification review" : cancellationReview ? "Rental cancellation review" : balanceDue ? "Complete rental payment" : depositDue ? "Optional refundable deposit" : rentalInProgress ? "Rental in progress" : "Rental ready",
          title: pickupReview ? "Review pickup condition" : returnReview ? "Return review in progress" : extensionDue ? `Pay ${amount} to complete your extension` : modificationReview ? "Your rental changes are under review" : cancellationReview ? "Your cancellation request is under review" : balanceDue ? `Pay full remaining amount: ${amount}` : depositDue ? `Optional ${amount} refundable deposit` : rentalInProgress ? "Need more time with your rental?" : "Your rental is ready for pickup",
          body: pickupReview ? "Staff recorded vehicle photos and existing condition. Review and e-sign before the vehicle is released." : returnReview ? "Staff recorded return evidence. FairFares is reviewing the deposit outcome; you can view the photos and notes." : extensionDue ? "Your new return window is reserved. Complete secure payment to confirm it." : modificationReview ? "Your current booking remains reserved while FairFares reviews the requested changes." : cancellationReview ? "Your current booking remains reserved while FairFares reviews your cancellation request." : balanceDue ? "Your 10% hold secured the booking. Complete the full payment before pickup." : depositDue ? "Your rental is paid in full. This card authorization is optional and does not block identity verification, pickup, or return." : rentalInProgress ? "Extend the return time before the current return deadline. We will check availability first." : "Payment and the refundable deposit are complete. View pickup details; documents unlock after pickup.",
          actionLabel: pickupReview ? "Review & sign" : returnReview ? "View return details" : extensionDue ? "Pay extension" : modificationReview || cancellationReview ? "Manage rental" : balanceDue ? "Pay full amount" : depositDue ? "Optional deposit" : rentalInProgress ? "Extend rental" : "Manage rental",
          action: "rental",
          priority: pickupReview || returnReview || extensionDue || balanceDue ? 100 : 80,
          bookingId: actionableBooking.id,
          rentalAction: pickupReview ? "pickup" : returnReview ? "returnReview" : extensionDue ? "extension" : modificationReview || cancellationReview ? "manage" : balanceDue ? "balance" : depositDue ? "deposit" : rentalInProgress ? "extendRequest" : "manage",
        });
          return;
        }

        const housingInquiry = housingPosts.find((post) => (
        post.status === "ACTIVE"
        && post.expiryLabel !== "Expired"
        && Number(post.unreadInquiryCount || 0) > 0
        && Number(post.latestInquiryUserId || 0) > 0
      ));
        if (housingInquiry) {
        const inquiryCount = Number(housingInquiry.unreadInquiryCount || 0);
        showActionNotice({
          id: `housing:${housingInquiry.id}:${inquiryCount}:${housingInquiry.latestInquiryUserId}`,
          icon: "🏠",
          eyebrow: "Housing inquiry",
          title: inquiryCount === 1 ? "You have a new housing inquiry" : `You have ${inquiryCount} new housing inquiries`,
          body: `${housingInquiry.title} · ${housingInquiry.location}`,
          actionLabel: "Open Chitthi",
          action: "housing",
          priority: 85,
          housingPostId: housingInquiry.id,
          housingInquiryUserId: housingInquiry.latestInquiryUserId,
        });
          return;
        }

        const pendingDriverRequest = rides.find(isPendingDriverRequest);
        // A confirmed no-show is terminal, but it still needs one clear
        // in-app notice. Restrict it to recent server updates so an old Past
        // ride does not pop up on every app launch.
        const recentNoShowRide = rides.find((item) => {
          const status = String(item.dispatchStatus || item.status || "").toUpperCase();
          if (status !== "NO_SHOW") return false;
          const rawUpdated = String(item.dispatchRespondedAt || (item as RidePost & { updatedAt?: string }).updatedAt || "").trim();
          // SQLite timestamps are UTC but may omit the timezone suffix.
          // Normalize that form before comparing it with the device clock.
          const normalizedUpdated = rawUpdated && !/[zZ]|[+-]\d\d:?\d\d$/.test(rawUpdated)
            ? `${rawUpdated.replace(" ", "T")}Z`
            : rawUpdated;
          const updated = Date.parse(normalizedUpdated);
          return Number.isFinite(updated) && Date.now() - updated < 15 * 60 * 1000;
        });
        // Surface the no-show decision as soon as the server-side pickup
        // deadline opens. This keeps it visible even when the rider is on Ask
        // rather than Activity, without allowing an early report.
        const driverNoShowRide = rides.find((item) => rideNoShowEligible(item));
        const ride = driverNoShowRide || recentNoShowRide || pendingDriverRequest || rides.find((item) => ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(String(item.dispatchStatus || item.status || "").toUpperCase()));
        if (!ride) {
        // Keep the cached notice while the screen remounts, but remove it
        // once both live sources confirm there is no longer an action.
        if (rideResult.status === "fulfilled" && rentalResult.status === "fulfilled" && housingResult.status === "fulfilled") {
          setActionNotice(null);
        }
          return;
        }
      const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
      const incomingRequest = ride.activityRole === "DRIVER_NOTIFICATION" && ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status);
      const driverTrip = ride.activityRole === "DRIVER_NOTIFICATION";
      const driverNoShow = ride === driverNoShowRide;
      const noShow = status === "NO_SHOW";
      const rideTitle = noShow
        ? driverTrip ? "Rider didn't arrive" : "Driver didn't arrive"
        : driverNoShow
        ? "Your driver has not arrived"
        : incomingRequest
        ? "A rider is waiting for your response"
        : driverTrip && status === "ACCEPTED"
          ? "Your rider is confirmed"
          : driverTrip && status === "EN_ROUTE"
            ? "Continue to rider pickup"
            : driverTrip && status === "ARRIVED"
              ? "Your rider is at pickup"
              : status === "ACCEPTED"
                ? "Your ride was accepted"
                : status === "EN_ROUTE"
                  ? "Your driver is on the way"
                  : status === "ARRIVED"
                    ? "Your driver has arrived"
                    : "Your ride is in progress";
        showActionNotice({
        id: `ride:${ride.id}:${status}:${incomingRequest ? "incoming" : "trip"}`,
        icon: noShow ? "⚠️" : incomingRequest ? "🙋" : "🚗",
        eyebrow: incomingRequest ? "Carpool request" : driverTrip ? "Carpool trip" : "Ride update",
        title: rideTitle,
        body: noShow
          ? driverTrip
            ? "You did not arrive for this ride. Repeated missed pickups may affect your profile and could lead to account suspension."
            : "This ride was closed after a missed-pickup report and recorded in Past activity."
          : `${ride.origin || "Pickup"} → ${ride.destination || "Destination"}`,
        actionLabel: noShow ? "Open Activity" : driverNoShow ? "Report no-show" : incomingRequest ? "Review request" : driverTrip ? "Manage ride" : "Review ride",
        action: incomingRequest ? "ride-request" : "ride",
        priority: noShow ? 100 : incomingRequest ? 90 : 60,
        rideId: ride.id,
        });
      });
    }, 2_500);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [actionNoticeRefreshKey, feedReadyForSecondaryReads, loading, refreshing, showActionNotice, user?.id]);

  const activeAskRide = useMemo(() => {
    const isActive = (ride: RidePost) => isRideActiveForAsk(ride, new Date(), rideNoShowEligible(ride));
    const driverRides = activeRideActivity.filter((ride) => ride.activityRole === "DRIVER_NOTIFICATION" && isActive(ride))
      .sort((a, b) => (a.itineraryPickup ?? Infinity) - (b.itineraryPickup ?? Infinity));
    // The server promotes the next fixed pickup to EN_ROUTE when the rider at
    // the current stop boards. Prefer that operational state over an earlier
    // IN_PROGRESS rider so the driver is always shown pickup 2, then 3, etc.
    const priority = ["ARRIVED", "EN_ROUTE", "IN_PROGRESS", "ACCEPTED"];
    const sequenceOrdered = driverPickupSequence
      .map((pickup) => driverRides.find((ride) => ride.id === pickup.rideId))
      .filter((ride): ride is RidePost => Boolean(ride));
    const driverActive = priority
      .map((status) => sequenceOrdered.find((ride) => String(ride.dispatchStatus || ride.status || "").toUpperCase() === status)
        || driverRides.find((ride) => String(ride.dispatchStatus || ride.status || "").toUpperCase() === status))
      .find((ride): ride is RidePost => Boolean(ride));
    const riderQueue = orderRiderQueue(activeRideActivity.filter((ride) => ride.activityRole !== "DRIVER_NOTIFICATION" && isActive(ride)));
    const riderActive = riderQueue[0];
    if (riderActive
      && String(riderActive.dispatchStatus || riderActive.status || "").toUpperCase() !== "ACCEPTED"
      && String(driverActive?.dispatchStatus || driverActive?.status || "").toUpperCase() === "ACCEPTED") return riderActive;
    return driverActive || riderActive || null;
  }, [activeRideActivity, driverPickupSequence]);
  const activeAskRideIsDriver = activeAskRide?.activityRole === "DRIVER_NOTIFICATION";
  const [preStartDriverPoint, setPreStartDriverPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    if (!activeAskRideIsDriver || String(activeAskRide?.dispatchStatus || activeAskRide?.status || "").toUpperCase() !== "ACCEPTED") {
      setPreStartDriverPoint(null);
      return undefined;
    }
    let cancelled = false;
    void Location.getForegroundPermissionsAsync().then(async (permission) => {
      if (cancelled || !permission.granted) return;
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (!cancelled && position) setPreStartDriverPoint({ latitude: position.coords.latitude, longitude: position.coords.longitude });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [activeAskRideIsDriver, activeAskRide?.id, activeAskRide?.dispatchStatus, activeAskRide?.status]);
  const hydratedRideDetails = useRef(new Set<string>());
  useEffect(() => {
    const ride = activeAskRide;
    if (!ride) return;
    const hasCoordinates = [ride.originLat, ride.originLng, ride.destinationLat, ride.destinationLng]
      .every((value) => value != null && Number.isFinite(Number(value)) && Number(value) !== 0);
    const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
    const needsDriverTiming = ride.activityRole === "DRIVER_NOTIFICATION"
      && status === "ARRIVED"
      && !ride.canReportRiderNoShow
      && !ride.riderNoShowAt
      && !ride.dispatchRespondedAt;
    if ((hasCoordinates && !needsDriverTiming) || hydratedRideDetails.current.has(ride.id)) return;
    hydratedRideDetails.current.add(ride.id);
    let cancelled = false;
    void getRideActivityDetail(ride.id).then((detail) => {
      if (cancelled || !detail) return;
      setRideActivityRows((current) => current.map((row) => row.id === ride.id ? { ...row, ...detail } : row));
    }).catch(() => {
      // The summary remains usable when detail is temporarily unavailable.
    });
    return () => { cancelled = true; };
  }, [activeAskRide?.id, activeAskRide?.activityRole, activeAskRide?.dispatchStatus, activeAskRide?.status, activeAskRide?.originLat, activeAskRide?.originLng, activeAskRide?.destinationLat, activeAskRide?.destinationLng, activeAskRide?.canReportRiderNoShow, activeAskRide?.riderNoShowAt, activeAskRide?.dispatchRespondedAt]);
  const waitingForPickup = !activeAskRideIsDriver
    && String(activeAskRide?.dispatchStatus || activeAskRide?.status || "").toUpperCase() === "ACCEPTED"
    && (activeAskRide?.stopsBefore ?? 0) > 0;
  const [permissionVersion, refreshPermission] = useState(0);
  const trackingRideId = activeAskRideIsDriver && ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(String(activeAskRide?.dispatchStatus || activeAskRide?.status || "").toUpperCase())
    ? activeAskRide?.id : undefined;
  useEffect(() => {
    setDriverPinEntry("");
  }, [activeAskRide?.id, activeAskRide?.dispatchStatus, activeAskRide?.dispatchPhase]);

  // A location update alone cannot tell us about a cancellation, a new PIN
  // or the next stop. Sync the assigned trip separately, including on resume.
  useEffect(() => {
    if (!user?.id || driverTripActionBusy) return;
    let cancelled = false;
    let reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== "active") return;
      reading = true;
      try {
        const rows = (await getRideActivitySummary(20, 0)).rides;
        if (!cancelled) setRideActivityRows(rows);
      } catch {
        // A failed read is not a cancellation.
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => void refresh(), activeAskRide ? 10_000 : 45_000);
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { cancelled = true; clearInterval(timer); subscription.remove(); };
  }, [user?.id, activeAskRide?.id, driverTripActionBusy]);

  useEffect(() => {
    if (!trackingRideId) return;
    let cancelled = false;
    let watch: Location.LocationSubscription | undefined;
    const begin = async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (cancelled || !permission.granted) return;
      const subscription = await Location.watchPositionAsync(
        driverWatchOptions,
        position => {
          if (cancelled || Date.now() - position.timestamp > 60000) return;
          void publishDriverPosition(trackingRideId, position).catch(() => undefined);
        },
      );
      if (cancelled) subscription.remove();
      else watch = subscription;
    };
    void begin().catch(() => undefined);
    return () => { cancelled = true; watch?.remove(); };
  }, [trackingRideId, permissionVersion]);

  const activeDriverPickup = useMemo(() => driverPickupSequence.find((pickup) => pickup.rideId === activeAskRide?.id), [driverPickupSequence, activeAskRide?.id]);
  useEffect(() => {
    const driverRide = activeRideActivity.find((ride) => {
      const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
      return ride.activityRole === "DRIVER_NOTIFICATION" && ["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status);
    });
    if (!driverRide) {
      setDriverPickupSequence([]);
      return undefined;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await getRidePickupSequence(driverRide.id);
        if (!cancelled && response.ok) setDriverPickupSequence(response.pickups);
      } catch {
        if (!cancelled) setDriverPickupSequence([]);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [activeRideActivity]);

  useEffect(() => {
    if (!activeAskRide || !waitingForPickup && !["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(String(activeAskRide.dispatchStatus || activeAskRide.status || "").toUpperCase())) {
      setActiveRideDriverLocation(null);
      return;
    }
    let cancelled = false;
    let revision = 0;
    let fetching = false;
    const refresh = async () => {
      if (fetching || AppState.currentState !== "active") return;
      fetching = true;
      const requestRevision = ++revision;
      try {
        if (AppState.currentState !== "active") return;
        const response = await getRideDriverLocation(activeAskRide.id);
        if (cancelled || requestRevision !== revision) return;
        if (waitingForPickup) {
          const eta = tripEta("ACCEPTED", "PICKUP", response);
          setWaitingEta(eta ? {id: activeAskRide.id, ...eta} : null);
        }
        if (!response.available || !response.location) {
          // Keep the last real driver coordinate during a temporary API/GPS
          // gap. The map can show the car with a stale/last-known state; only
          // use the saved driver start when no GPS coordinate has ever arrived.
          setActiveRideDriverLocation(current => {
            if (!current || current.rideId !== activeAskRide.id) return null;
            return {
              ...current,
              ageSeconds: current.fixTime == null ? undefined : Math.max(0, (Date.now() - current.fixTime) / 1000),
              stale: true,
              etaMinutes: null,
            };
          });
          return;
        }
        const nextLocation = {
          rideId: activeAskRide.id,
          stopsBefore: response.stopsBefore,
          pickingUp: response.pickingUp,
          phase: response.phase || activeAskRide.dispatchPhase,
          latitude: response.location.latitude,
          longitude: response.location.longitude,
          ageSeconds: response.location.ageSeconds,
          fixTime: Date.now() - response.location.ageSeconds * 1000,
          stale: Boolean(response.stale),
          distanceMiles: response.trip?.distanceMiles,
          etaMinutes: response.trip?.etaMinutes,
          source: response.trip?.source,
        };
        // The endpoint is polled for live trips. Ignore an identical location
        // payload so an unchanged response cannot redraw the native map.
        setActiveRideDriverLocation((current) => {
          if (!current || current.rideId !== nextLocation.rideId || current.phase !== nextLocation.phase) return nextLocation;
          const unchangedPosition = Math.abs(Number(current.latitude) - nextLocation.latitude) < 0.00001
            && Math.abs(Number(current.longitude) - nextLocation.longitude) < 0.00001;
          const unchangedTripState = current.pickingUp === nextLocation.pickingUp && current.stopsBefore === nextLocation.stopsBefore && current.distanceMiles === nextLocation.distanceMiles
            && current.etaMinutes === nextLocation.etaMinutes
            && current.stale === nextLocation.stale
            && current.source === nextLocation.source
            && current.ageSeconds === nextLocation.ageSeconds;
          return unchangedPosition && unchangedTripState ? current : nextLocation;
        });
      } catch (error) {
        if (cancelled || requestRevision !== revision) return;
        const status = Number((error as { fairFaresHttpStatus?: number })?.fairFaresHttpStatus || 0);
        if (status >= 400 && status < 500) {
          setActiveRideDriverLocation(null);
          return;
        }
        // Keep the last pin on a transient network failure, but never its ETA.
        setActiveRideDriverLocation(current => {
          if (!current || current.rideId !== activeAskRide.id) return null;
          return {
            ...current,
            ageSeconds: current.fixTime == null ? undefined : Math.max(0, (Date.now() - current.fixTime) / 1000),
            stale: true,
            etaMinutes: null,
          };
        });
      } finally {
        if (requestRevision === revision) fetching = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 15_000);
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") {
        refreshPermission(version => version + 1);
        void refresh();
      } else { ++revision; fetching = false; setActiveRideDriverLocation(null); }
    });
    return () => { cancelled = true; clearInterval(timer); listener.remove(); };
  }, [waitingForPickup, activeAskRide?.id, activeAskRide?.dispatchStatus, activeAskRide?.dispatchPhase, activeAskRide?.status]);

  // The saved-matches pill is independent from the dark action notification.
  // A ride or rental can be the most urgent notice, but it must never prevent
  // a member's active housing request from retaining its matching places.
  useEffect(() => {
    if (!user?.id || !feedReadyForSecondaryReads || loading || refreshing || housingMatches.length) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const activity = await getHousingActivity();
          const candidate = activity.find((post) => (
            post.status === "ACTIVE"
            && post.expiryLabel !== "Expired"
            && /(need.*place|need.*roommate|have.*place)/i.test(`${post.modeLabel} ${post.categoryLabel}`)
          ));
          if (!candidate || hydratedHousingMatchRequestRef.current === candidate.id) return;
          hydratedHousingMatchRequestRef.current = candidate.id;
          const request = await getHousingListing(candidate.id);
          if (!request || cancelled) return;
          const requestCity = request.city || request.location || "";
          if (!requestCity) return;
          const requestedArea = String(request.area || "").trim();
          const requestBudget = String(request.rentMax || request.rentMin || "");
          const requestType = `${candidate.modeLabel} ${candidate.categoryLabel}`.toLowerCase();
          const matchKind = requestType.includes("have")
            ? "renters"
            : requestType.includes("roommate")
              ? "roommates"
              : "places";
          const searchNeed = matchKind === "roommates" ? "need_roommates" : matchKind === "renters" ? "have_place" : "need_place";
          let listings = await getHousing(requestCity, requestedArea, searchNeed, "", "", requestBudget);
          const usedArea = requestedArea && listings.length ? requestedArea : "";
          if (requestedArea && !listings.length) {
            listings = await getHousing(requestCity, "", searchNeed, "", "", requestBudget);
          }
          const matches = listings.filter((listing) => matchKind === "roommates"
            ? listing.roommateIntent
            : matchKind === "renters"
              ? listing.mode === "NEED_PLACE" || listing.category === "NEED_PLACE"
              : listing.mode === "HAVE_PLACE" || listing.category === "HAVE_PLACE").slice(0, 12);
          if (cancelled || !matches.length) return;
          setHousingMatches(matches);
          setHousingMatchKind(matchKind);
          setHousingMatchCity(normalizedLocationLabel(requestCity).split(",")[0].trim());
          setHousingMatchArea(usedArea);
          setHousingMatchIndex(0);
        } catch (error) {
          console.warn("Could not restore saved housing matches", error);
        }
      })();
    }, 900);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [feedReadyForSecondaryReads, housingMatches.length, loading, refreshing, user?.id]);

  const setActionNoticeVisibility = useCallback((visible: boolean) => {
    if (actionNoticeVisible.current === visible) return;
    actionNoticeVisible.current = visible;
    Animated.timing(actionNoticeMotion, { toValue: visible ? 1 : 0, duration: visible ? 220 : 180, useNativeDriver: false }).start();
  }, [actionNoticeMotion]);

  const dismissActionNotice = useCallback((noticeId: string) => {
    actionNoticeVisible.current = false;
    Animated.timing(actionNoticeMotion, { toValue: 0, duration: 280, useNativeDriver: false }).start(({ finished }) => {
      if (finished) setActionNotice((current) => current?.id === noticeId ? null : current);
    });
  }, [actionNoticeMotion]);

  useEffect(() => {
    if (!actionNotice) {
      actionNoticeVisible.current = false;
      actionNoticeMotion.setValue(0);
      return undefined;
    }
    actionNoticeMotion.stopAnimation();
    actionNoticeMotion.setValue(0);
    actionNoticeVisible.current = false;
    setActionNoticeVisibility(true);
    return undefined;
  }, [actionNotice?.id, actionNoticeMotion, setActionNoticeVisibility]);

  // Do not stack two notices above the navigation. If a time-sensitive ride
  // or rental update and saved housing matches arrive together, let the
  // actionable update have the dock for ten seconds, then hand the same slot
  // to the member's matching places.
  useEffect(() => {
    if (!actionNotice || !housingMatches.length || housingMatchesOpen) {
      setDeferHousingMatchPill(false);
      return undefined;
    }
    setDeferHousingMatchPill(true);
    const timer = setTimeout(() => setDeferHousingMatchPill(false), 10_000);
    return () => clearTimeout(timer);
  }, [actionNotice?.id, housingMatches.length, housingMatchesOpen]);

  const handleFeedScroll = useCallback((offset: number) => {
    const currentOffset = Math.max(0, offset);
    const delta = currentOffset - lastFeedScrollOffset.current;
    if (Math.abs(delta) >= 8) {
      setActionNoticeVisibility(delta < 0 || currentOffset <= 0);
      // Mirror the compact social-app dock behavior: shrink only after the
      // reader moves down into content, and restore as soon as they move back
      // toward the top. A tiny threshold avoids flicker from list bounce.
      if (currentOffset < 36 || delta < -8) onBottomTabsCompactChange?.(false);
      else if (currentOffset > 72 && delta > 8) onBottomTabsCompactChange?.(true);
      lastFeedScrollOffset.current = currentOffset;
    }
  }, [actionNotice?.action, onBottomTabsCompactChange, setActionNoticeVisibility]);

  const openMemberProfile = useCallback((author: MemberProfileTarget) => {
    if (!author.id) return;
    // iOS cannot reliably present the member modal over another page sheet.
    // Dismiss the underlying sheet first, then present the profile from its
    // onDismiss callback. This prevents a stuck presentation stack when the
    // profile closes.
    if (Platform.OS === "ios" && (detail || peopleNetworkOpen)) {
      pendingMemberProfileRef.current = author;
      if (detail) setDetail(null);
      else {
        setPeopleNetworkOpen(false);
        setPeopleSearchQuery("");
      }
      return;
    }
    memberProfileSheetRef.current?.open(author);
  }, [detail, peopleNetworkOpen]);

  const findPeopleFromContacts = useCallback(async () => {
    if (!user?.id) {
      onRequireLogin();
      return false;
    }
    if (Platform.OS === "web" || !(await Contacts.isAvailableAsync())) {
      Alert.alert("Contacts unavailable", "Contact matching is available in the FairFares Android and iOS apps.");
      return false;
    }
    setContactSuggestionsLoading(true);
    try {
      let permission = await Contacts.getPermissionsAsync();
      if (permission.status !== "granted" && permission.canAskAgain) permission = await Contacts.requestPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert("Allow Contacts access", "Allow Contacts to find FairFares members you already know. Your phone numbers are matched as hashes, not uploaded as an address book.");
        return false;
      }
      const response = await Contacts.getContactsAsync({
        fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Addresses, Contacts.Fields.Image],
        sort: Contacts.SortTypes.FirstName,
      });
      const phoneHashes = new Set<string>();
      response.data.forEach((contact) => {
        (contact.phoneNumbers || []).forEach((entry) => {
          contactDiscoveryVariants(String(entry.number || "")).forEach((value) => phoneHashes.add(contactDiscoveryHash(value)));
        });
      });
      const contactCities = new Map<string, { id: string; name: string; photoUrl: string; city: string; phoneHashes: string[] }>();
      response.data.forEach((contact) => {
        const contactHashes = new Set<string>();
        (contact.phoneNumbers || []).forEach((entry) => {
          contactDiscoveryVariants(String(entry.number || "")).forEach((value) => contactHashes.add(contactDiscoveryHash(value)));
        });
        const address = (contact.addresses || []).find((item) => String(item.city || "").trim());
        const city = String(address?.city || "").trim();
        const region = String(address?.region || "").trim();
        const label = normalizedLocationLabel(region ? `${city}, ${region}` : city);
        if (!contact.id || !city || !label || contactCities.has(contact.id)) return;
        contactCities.set(contact.id, { id: contact.id, name: String(contact.name || "Contact"), photoUrl: String(contact.image?.uri || ""), city: label, phoneHashes: [...contactHashes] });
      });
      const coordinateEntries = await Promise.all([...new Set([...contactCities.values()].map((contact) => contact.city))].slice(0, 40).map(async (city) => {
        const [point] = await Location.geocodeAsync(city).catch(() => []);
        return [city, point ? { latitude: point.latitude, longitude: point.longitude } : null] as const;
      }));
      const coordinates = new Map(coordinateEntries);
      const matchedPhoneHashes = new Set<string>();
      if (!phoneHashes.size) {
        setContactSuggestions([]);
        setSavedContactMapPins([...contactCities.values()].flatMap((contact, index) => {
          const point = coordinates.get(contact.city);
          return point ? [{ id: -(index + 1), name: contact.name, photoUrl: contact.photoUrl, city: contact.city, latitude: point.latitude, longitude: point.longitude, source: "EXTERNAL_CONTACT" as const, isExternalContact: true, savedContactAddress: true }] : [];
        }));
        setContactSuggestionsChecked(true);
        return true;
      }
      const peopleById = new Map<number, { id: number; name: string; photoUrl: string; city: string; latitude: number; longitude: number }>();
      const hashes = Array.from(phoneHashes);
      for (let offset = 0; offset < hashes.length; offset += 5000) {
        const found = await findChatPeopleByContactHashes(hashes.slice(offset, offset + 5000));
        found.people.forEach((person) => {
          if (person.phoneHash) matchedPhoneHashes.add(person.phoneHash);
          peopleById.set(person.id, { id: person.id, name: person.name, photoUrl: person.photoUrl, city: person.city || "", latitude: Number(person.latitude || 0), longitude: Number(person.longitude || 0) });
        });
      }
      // Address-book locations stay on-device. A contact becomes an invite pin
      // only when none of their numbers match an existing FairFares account.
      setSavedContactMapPins([...contactCities.values()].flatMap((contact, index) => {
        if (contact.phoneHashes.some((hash) => matchedPhoneHashes.has(hash))) return [];
        const point = coordinates.get(contact.city);
        return point ? [{ id: -(index + 1), name: contact.name, photoUrl: contact.photoUrl, city: contact.city, latitude: point.latitude, longitude: point.longitude, source: "EXTERNAL_CONTACT" as const, isExternalContact: true, savedContactAddress: true }] : [];
      }));
      const matches = Array.from(peopleById.values()).sort((left, right) => left.name.localeCompare(right.name));
      setContactSuggestions(matches);
      setContactSuggestionsChecked(true);
      return true;
    } catch (error) {
      Alert.alert("Contact search failed", error instanceof Error ? error.message : "Could not check your contacts.");
      return false;
    } finally {
      setContactSuggestionsLoading(false);
    }
  }, [onRequireLogin, user?.id]);

  const openPeopleMap = useCallback(async () => {
    if (!user?.id) { onRequireLogin(); return; }
    // Start at the member's saved city so their own city-level pin is the
    // default. Ask/feed city is only a fallback if no profile city is saved.
    const initialCity = user.localCity || user.relocationCity || city || groupSuggestionCity;
    // Saved profile data is shown in the header; it must not prefill filters.
    setRelocationCityDraft("");
    setRelocationCompanyDraft("");
    // Start every new map visit with the full people pool. Housing intent is
    // an explicit optional filter, never an inferred/default selection.
    setPeopleMapHousingFilter("");
    setPeopleMapListOpen(false);
    setPeopleMapFiltersExpanded(true);
    // Keep the filters in the map canvas from the first paint. This makes the
    // area/job/school and housing-need controls visible rather than hiding
    // them behind a separate Filter tap.
    // Filters live directly on the map, so people land on the map itself.
    setPeopleMapPlannerOpen(false);
    // First-time members should complete the lightweight profile form before
    // using the map filters. Work/school stays optional, but is asked here.
    const needsLocationSetup = !user.localCity?.trim() && !user.relocationCity?.trim();
    setPeopleMapSetupStep(1);
    setPeopleMapSetupOpen(needsLocationSetup);
    setPeopleMapOpen(true);
    setPeopleMapFollowFocus(true);
    setPeopleMapCityPool(null);
    setPeopleMapLoadedPools({});
    setPeopleMapOverview(false);
    setPeopleMapInitialFocus(null);
    // Ask once when the map is opened, rather than hiding contacts in a
    // separate screen. The permission prompt remains entirely OS-controlled.
    if (!contactSuggestionsChecked && !contactSuggestionsLoading) void findPeopleFromContacts();
    try {
      if (initialCity) {
        const area = await getPeopleMapCityPool(normalizedLocationLabel(initialCity));
        cachePeopleMapPool(area, true);
        setPeopleMapOverview(false);
        setPeopleMapInitialFocus({ latitude: area.latitude, longitude: area.longitude });
      } else {
        const overview = await getPeopleMapOverview();
        setPeopleMapCityPool(overview);
        setPeopleMapOverview(true);
      }
    } catch {
      // The map can still be searched if the initial city cannot load.
    }
  }, [cachePeopleMapPool, city, contactSuggestionsChecked, contactSuggestionsLoading, findPeopleFromContacts, user?.id, user?.localCity, user?.relocationCity, user?.relocationCompany, groupSuggestionCity, onRequireLogin]);

  const savePeopleMapSetup = useCallback(async () => {
    if (!user?.id) { onRequireLogin(); return; }
    const requestedCity = relocationCityDraft.trim();
    if (!requestedCity) {
      Alert.alert("Add your current city", "Choose a city and state to continue to the people map.");
      return;
    }
    setRelocationSaving(true);
    try {
      const options = await getAccommodationLocationOptions(requestedCity).catch(() => null);
      const savedCity = (options?.cities || []).map(normalizedLocationLabel).find((option) => option.split(",")[0].trim().toLocaleLowerCase() === requestedCity.split(",")[0].trim().toLocaleLowerCase()) || normalizedLocationLabel(requestedCity);
      if (peopleMapSetupStep === 1) {
        const response = await updateMobileProfile({ localCity: savedCity, confirmCurrentCity: true, relocationCompany: relocationCompanyDraft.trim() });
        if (response.user) onProfileUpdated(response.user);
        setRelocationCityDraft(savedCity);
        setPeopleMapSetupStep(2);
        return;
      }
      const response = await updateMobileProfile({ localCity: savedCity, confirmCurrentCity: true, relocationCity: movingCityDraft.trim() || undefined });
      if (response.user) onProfileUpdated(response.user);
      setRelocationCityDraft(savedCity);
      setPeopleMapSetupOpen(false);
      dismissAffiliationPrompt();
    } catch (error) {
      Alert.alert("Could not save your profile", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setRelocationSaving(false);
    }
  }, [dismissAffiliationPrompt, movingCityDraft, onProfileUpdated, onRequireLogin, peopleMapSetupStep, relocationCityDraft, relocationCompanyDraft, user?.id]);

  const openPostPhoto = (post: CommunityPost, images: string[], index: number) => {
    const openedFromPostSheet = detail?.id === post.id;
    const viewer = { images, index, returnToPost: openedFromPostSheet ? post : null };
    // The Community post is an iOS page sheet. Present the full-screen photo
    // only after that sheet is gone, just as we do for a member profile.
    if (Platform.OS === "ios" && openedFromPostSheet) {
      pendingPhotoViewerRef.current = viewer;
      setDetail(null);
      return;
    }
    setPhotoViewer(viewer);
  };

  const load = useCallback(async (quiet = false) => {
    const requestedFeedGeneration = feedLoadGeneration.current + 1;
    feedLoadGeneration.current = requestedFeedGeneration;
    fallbackNationalOffset.current = 0;
    setLoadingMore(false);
    const snapshotKey = communityFeedSnapshotKey(Number(user?.id || 0), groupSuggestionCity, category, appliedQuery, selectedGroup);
    const cached = communityFeedSnapshots.get(snapshotKey);
    if (cached) {
      setPosts(cached.posts);
      setNationalPosts(cached.nationalPosts);
      setLocalHasMore(cached.localHasMore);
      setNationalHasMore(cached.nationalHasMore);
    } else {
      // Never leave San Francisco (or any previous city) on screen while the
      // newly selected city's request is in flight.
      setPosts([]);
      setNationalPosts([]);
      setLocalHasMore(false);
      setNationalHasMore(false);
    }
    if (!quiet) setLoading(!cached);
    try {
      // Communities can be noticeably slower than the feed in production.
      // Load them independently so a slow Chitthi request never freezes Ask.
      const requestedGroupGeneration = groupLoadGeneration.current + 1;
      groupLoadGeneration.current = requestedGroupGeneration;
      void previewOrFallback(getChatCommunities(groupSuggestionCity), [] as Community[], 10000)
        .then((communityRows) => {
          if (groupLoadGeneration.current !== requestedGroupGeneration) return;
          const visibleGroups = (communityRows || []).filter((group) => group.joined || group.visibility === "PUBLIC");
          setGroups(visibleGroups);
          communityGroupSnapshots.set(normalizedLocationLabel(groupSuggestionCity).toLocaleLowerCase(), visibleGroups);
        })
        .catch(() => undefined);
      const feed = await previewOrFallback(
        getCommunityFeed({ q: appliedQuery, city: groupSuggestionCity, category: category === "ALL" ? "" : category, communityId: selectedGroup, layered: !selectedGroup, limit: 30 }),
        { ok: true, posts: [] as CommunityPost[], pagination: { hasMore: false } },
        10000,
      );
      if (feedLoadGeneration.current !== requestedFeedGeneration) return;
      const nextPosts = feed.sections?.local?.posts || feed.posts || [];
      let nextNationalPosts: CommunityPost[] = [];
      let nextLocalHasMore = false;
      let nextNationalHasMore = false;
      setPosts(nextPosts);
      // The local feed is the primary Ask surface. Paint it as soon as it is
      // available instead of keeping the whole screen behind the follow-up
      // nationwide request used to fill the lower section.
      if (feedLoadGeneration.current === requestedFeedGeneration) setLoading(false);
      if (feed.sections) {
        nextNationalPosts = feed.sections.national?.posts || [];
        nextLocalHasMore = Boolean(feed.sections.local?.hasMore);
        nextNationalHasMore = Boolean(feed.sections.national?.hasMore);
      } else if (!selectedGroup) {
        const nationwide = await previewOrFallback(
          getCommunityFeed({ q: appliedQuery, category: category === "ALL" ? "" : category, limit: 30 }),
          { ok: true, posts: [] as CommunityPost[], pagination: { hasMore: false } },
          10000,
        );
        if (feedLoadGeneration.current !== requestedFeedGeneration) return;
        fallbackNationalOffset.current = nationwide.posts?.length || 0;
        const localIds = new Set((feed.posts || []).map((post) => post.id));
        const selectedCountry = locationCountryCodeFromLabel(groupSuggestionCity) || "US";
        nextNationalPosts = (nationwide.posts || []).filter((post) => isActivePublicCountryPost(post, groupSuggestionCity, localIds, selectedCountry));
        nextLocalHasMore = Boolean(feed.pagination?.hasMore);
        nextNationalHasMore = Boolean(nationwide.pagination?.hasMore);
      } else {
        nextLocalHasMore = Boolean(feed.pagination?.hasMore);
      }
      setNationalPosts(nextNationalPosts);
      setLocalHasMore(nextLocalHasMore);
      setNationalHasMore(nextNationalHasMore);
      communityFeedSnapshots.set(snapshotKey, { posts: nextPosts, nationalPosts: nextNationalPosts, localHasMore: nextLocalHasMore, nationalHasMore: nextNationalHasMore, updatedAt: Date.now() });
    } catch { if (feedLoadGeneration.current === requestedFeedGeneration) { setPosts([]); setNationalPosts([]); setLocalHasMore(false); setNationalHasMore(false); } }
    finally { if (feedLoadGeneration.current === requestedFeedGeneration) { setLoading(false); setRefreshing(false); setFeedReadyForSecondaryReads(true); } }
  }, [appliedQuery, category, city, groupSuggestionCity, selectedGroup, user?.id]);

  useEffect(() => {
    // Resolve the persisted city before asking the API for a feed. Previously
    // a returning member could start one full local/national feed request for
    // the profile city and immediately start another for their saved Ask city.
    // That duplicate work was visible as a slower Ask opening.
    if (!feedCityPreferenceReady) return;
    void load();
  }, [feedCityPreferenceReady, load]);
  useEffect(() => {
    if (loading) {
      heroEntrance.setValue(0);
      return;
    }
    const animation = Animated.sequence([
      Animated.delay(120),
      Animated.timing(heroEntrance, {
        toValue: 1,
        duration: 720,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [heroEntrance, loading]);
  useEffect(() => {
    let cancelled = false;
    let animation: Animated.CompositeAnimation | null = null;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (cancelled || reduceMotion) return;
      animation = Animated.sequence([
        Animated.delay(450),
        // Use a pronounced zoom (1 → 3) while
        // transforming only the glyph layer; the fixed icon slot/card never
        // changes size or participates in layout.
        Animated.spring(gasIconScale, { toValue: 2.6, damping: 8, stiffness: 190, mass: 0.65, useNativeDriver: true }),
        Animated.sequence([
          Animated.timing(gasIconShake, { toValue: -1, duration: 55, useNativeDriver: true }),
          Animated.timing(gasIconShake, { toValue: 1, duration: 75, useNativeDriver: true }),
          Animated.timing(gasIconShake, { toValue: -0.7, duration: 65, useNativeDriver: true }),
          Animated.timing(gasIconShake, { toValue: 0.45, duration: 60, useNativeDriver: true }),
          Animated.timing(gasIconShake, { toValue: 0, duration: 55, useNativeDriver: true }),
        ]),
        Animated.spring(gasIconScale, { toValue: 1, damping: 11, stiffness: 150, mass: 0.7, useNativeDriver: true }),
      ]);
      animation.start();
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      animation?.stop();
      gasIconScale.stopAnimation();
      gasIconShake.stopAnimation();
    };
  }, [gasIconScale, gasIconShake]);
  useEffect(() => {
    let cancelled = false;
    manualFeedCity.current = false;
    setFeedCityPreferenceReady(false);
    void AsyncStorage.getItem(feedCityStorageKey).then((storedCity) => {
      if (cancelled) return;
      const normalized = normalizedLocationLabel(storedCity || "");
      // A member can choose a city before AsyncStorage finishes. In that
      // case, the older saved city must never overwrite their new choice.
      // Preserve a manually entered city even when it has not yet been
      // enriched with a state/country by the geocoder. This is important for
      // smaller cities and for simulator/offline testing.
      if (!manualFeedCity.current && normalized.trim().length >= 2) {
        manualFeedCity.current = true;
        setGroupSuggestionCity(normalized);
      }
    }).catch(() => undefined).finally(() => {
      if (!cancelled) setFeedCityPreferenceReady(true);
    });
    return () => { cancelled = true; };
  }, [feedCityStorageKey]);
  useEffect(() => {
    let cancelled = false;
    if (!feedCityPreferenceReady || manualFeedCity.current) return () => { cancelled = true; };
    const fallbackCity = normalizedLocationLabel(city);
    if (fallbackCity) setGroupSuggestionCity(fallbackCity);
    if (Platform.OS === "web") return () => { cancelled = true; };
    setLocationResolving(true);
    void (async () => {
      try {
        if (!fallbackCity) {
          const cached = await readCachedDeviceCity();
          const cachedCity = normalizedLocationLabel(cached?.city || "");
          if (cachedCity && !cancelled) {
            setCurrentDeviceCity(cachedCity);
            if (!manualFeedCity.current) setGroupSuggestionCity(cachedCity);
          }
        }
        const result = await resolveCurrentDeviceCity({ allowCachedFallback: true });
        if (!result || cancelled) return;
        setGasPreviewCoordinates({ latitude: result.latitude, longitude: result.longitude });
        const currentCity = normalizedLocationLabel(result.city);
        if (currentCity) {
          setCurrentDeviceCity(currentCity);
          if (!manualFeedCity.current) setGroupSuggestionCity(currentCity);
          if (user?.id) void recordCurrentCityObservation(currentCity).catch(() => undefined);
        }
      } catch {
        // The selected feed city remains the fallback when device location is unavailable.
      } finally {
        if (!cancelled) setLocationResolving(false);
      }
    })();
    return () => { cancelled = true; };
  }, [city, feedCityPreferenceReady, locationRefreshKey, user?.id]);
  useEffect(() => {
    if (Platform.OS === "web" || gasPreviewCoordinates) return;
    let cancelled = false;
    void (async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted || cancelled) return;
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .catch(() => Location.getLastKnownPositionAsync({ maxAge: 2 * 60 * 1000, requiredAccuracy: 1000 }));
      if (!position || cancelled) return;
      setGasPreviewCoordinates({ latitude: position.coords.latitude, longitude: position.coords.longitude });
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [gasPreviewCoordinates, locationRefreshKey, user?.id]);
  useEffect(() => {
    let cancelled = false;
    // Ask only reads the last result saved when Cheap Gas was explicitly
    // opened. GasStationsScreen resolves the device location before writing
    // this cache, so applying a second radius check here can incorrectly
    // discard the valid result when the next GPS fix drifts. Housing and Ask
    // city selections never write this device-scoped cache.
    setLowestGasPrice(null);
    // The home card is a last-reported teaser. Keep it stable for an hour;
    // opening Cheap Gas still uses the stricter ten-minute freshness window.
    void readGasCache("regular", undefined, 5, 60 * 60 * 1000).then((result) => {
      if (cancelled) return;
      const prices = (result?.stations || [])
        .map((station) => Number(station.price))
        .filter((price) => Number.isFinite(price) && price > 0);
      setLowestGasPrice(prices.length ? Math.min(...prices) : null);
    });
    return () => { cancelled = true; };
  }, [gasPriceRefreshKey, locationRefreshKey, user?.id]);
  useEffect(() => {
    if (!cityPickerOpen || cityDraft.trim().length < 2) { setCityOptions([]); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      setCityOptionsLoading(true);
      void getAccommodationLocationOptions(cityDraft.trim()).then((result) => {
        if (cancelled) return;
        const requestedParts = cityDraft.split(",").map((part) => part.trim()).filter(Boolean);
        const requestedCity = requestedParts[0]?.toLocaleLowerCase() || "";
        const requestedKey = normalizedCityKey(cityDraft);
        const requestedRegion = requestedKey.split(",")[1] || "";
        const options = (result?.cities || [])
          .map(normalizedLocationLabel)
          .filter((value) => Boolean(normalizedCityKey(value)))
          .filter((value) => normalizedCityKey(value).split(",")[0].startsWith(requestedCity))
          .filter((value) => !requestedRegion || normalizedCityKey(value).split(",")[1] === requestedRegion)
          .filter((value, index, values) => value && values.indexOf(value) === index)
          .slice(0, 8);
        setCityOptions(options);
      }).finally(() => { if (!cancelled) setCityOptionsLoading(false); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [cityDraft, cityPickerOpen]);

  useEffect(() => {
    const cityQuery = peopleMapSetupOpen && peopleMapSetupStep === 2 ? movingCityDraft : relocationCityDraft;
    if ((!relocationPlannerOpen && !peopleMapPlannerOpen && !peopleMapOpen) || (!relocationPlannerOpen && !peopleMapPlannerOpen && !peopleMapSetupOpen && !peopleMapCityInputFocused) || cityQuery.trim().length < 2) {
      setRelocationCityOptions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setRelocationCityOptionsLoading(true);
      void getAccommodationLocationOptions(cityQuery.trim()).then((result) => {
        if (cancelled) return;
        const requestedCity = cityQuery.split(",")[0]?.trim().toLocaleLowerCase() || "";
        const options = (result?.cities || [])
          .map(normalizedLocationLabel)
          .filter((value) => Boolean(normalizedCityKey(value)))
          .filter((value) => normalizedCityKey(value).split(",")[0].startsWith(requestedCity))
          .filter((value, index, values) => value && values.indexOf(value) === index)
          .slice(0, 6);
        setRelocationCityOptions(options);
      }).finally(() => { if (!cancelled) setRelocationCityOptionsLoading(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [movingCityDraft, peopleMapCityInputFocused, peopleMapOpen, peopleMapPlannerOpen, peopleMapSetupOpen, peopleMapSetupStep, relocationCityDraft, relocationPlannerOpen]);

  useEffect(() => {
    if (!peopleMapOpen || (!peopleMapFiltersExpanded && !peopleMapSetupOpen) || !peopleMapCompanyInputFocused || relocationCompanyDraft.trim().length < 2) {
      setPeopleMapCompanyOptions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void getPeopleMapAffiliationOptions(relocationCompanyDraft.trim(), relocationCityDraft.trim())
        .then((options) => { if (!cancelled) setPeopleMapCompanyOptions(options.slice(0, 5)); })
        .catch(() => { if (!cancelled) setPeopleMapCompanyOptions([]); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [peopleMapCompanyInputFocused, peopleMapFiltersExpanded, peopleMapOpen, peopleMapSetupOpen, relocationCityDraft, relocationCompanyDraft]);

  useEffect(() => {
    if (peopleMapOpen || relocationPlannerOpen || peopleMapPlannerOpen) return;
    setRelocationCityDraft(user?.localCity || user?.relocationCity || city || "");
    setRelocationMonthDraft(user?.relocationCity ? user.relocationMonth || "" : "");
    setRelocationCompanyDraft(user?.relocationCompany || "");
    setRelocationReasonDraft(user?.relocationCity ? user.relocationReason || "" : "");
  }, [city, peopleMapOpen, peopleMapPlannerOpen, relocationPlannerOpen, user?.id, user?.localCity, user?.relocationCity, user?.relocationCompany, user?.relocationMonth, user?.relocationReason]);

  const searchPeopleMap = useCallback(async () => {
    if (!user?.id) { onRequireLogin(); return; }
    const typedArea = relocationCityDraft.trim();
    const companyQuery = relocationCompanyDraft.trim();
    // Keep the currently explored city when someone changes only the
    // company/school field.  Otherwise Denver + Meta followed by Oracle
    // becomes a nationwide exact-company lookup; an empty Oracle result then
    // leaves the previous Meta pins onscreen.  A company-only search is still
    // nationwide when there is no city already in scope.
    const query = typedArea || peopleMapCityPool?.city || (companyQuery ? "" : groupSuggestionCity || city || user.localCity || user.relocationCity);
    if (!query && !companyQuery) { Alert.alert("Choose a search", "Search by an area, a company or school, or both."); return; }
    // Cancel any reverse-geocode request from the old viewport before a
    // deliberate search replaces its area/company filters.
    const searchRequestId = peopleMapViewportRequestRef.current + 1;
    peopleMapViewportRequestRef.current = searchRequestId;
    setPeopleMapCompany(companyQuery);
    setRelocationSaving(true);
    try {
      const options = query ? await getAccommodationLocationOptions(query).catch(() => null) : null;
      const destination = query ? (options?.cities || []).map(normalizedLocationLabel).find(
        (value) => value.split(",")[0].trim().toLocaleLowerCase() === query.split(",")[0].trim().toLocaleLowerCase()
          && (!query.includes(",") || value.toLocaleLowerCase() === normalizedLocationLabel(query).toLocaleLowerCase())
      ) || normalizedLocationLabel(query) : "";
      const pool = await getPeopleMapCityPool(destination, companyQuery);
      if (peopleMapViewportRequestRef.current !== searchRequestId) return;
      // A company/school-only result deliberately has no single city centre.
      // It fits the returned city-level pins instead. Only validate a centre
      // when the person actually entered an area.
      if (destination && !pool.latitude && !pool.longitude) throw new Error("City not found. Choose a city and state from the suggestions.");
      if (!destination && companyQuery && !pool.people.length) {
        Alert.alert("No people found", `No visible FairFares members match “${companyQuery}” yet.`);
        return;
      }
      setPeopleMapFollowFocus(true);
      cachePeopleMapPool(pool, true);
      setPeopleMapOverview(false);
      setPeopleMapListOpen(false);
      setPeopleMapFiltersExpanded(false);
      setPeopleMapPlannerOpen(false);
    } catch (error) {
      Alert.alert("Could not load city", error instanceof Error ? error.message : "Please try again.");
    } finally { setRelocationSaving(false); }
  }, [cachePeopleMapPool, city, groupSuggestionCity, onRequireLogin, peopleMapCityPool?.city, relocationCityDraft, relocationCompanyDraft, user?.id, user?.localCity, user?.relocationCity]);

  const loadMoreMapPeople = async () => {
    if (!peopleMapCityPool || peopleMapCityPool.nextOffset == null || peopleMapMoreBusy) return;
    const pool = peopleMapCityPool;
    setPeopleMapMoreBusy(true);
    try {
      const next = await getPeopleMapCityPool(pool.city, peopleMapCompany, pool.nextOffset ?? 0);
      const mergedPool = {
        ...next, people: [...pool.people, ...next.people.filter((person) => !pool.people.some((existing) => existing.id === person.id))],
      };
      setPeopleMapCityPool((current) => current === pool ? mergedPool : current);
      setPeopleMapLoadedPools((current) => ({ ...current, [normalizedCityKey(pool.city) || pool.city.trim().toLocaleLowerCase()]: mergedPool }));
    } catch (error) {
      Alert.alert("Could not load more people", error instanceof Error ? error.message : "Please try again.");
    } finally { setPeopleMapMoreBusy(false); }
  };

  const loadPeopleForMapViewport = useCallback(async (region: PeopleMapRegion) => {
    // The footprint-aware pin layout intentionally zooms out for a dense
    // city. Do not mistake that valid city-level viewport for a world view
    // and skip loading the next area when the user pans there.
    if (!peopleMapOpen || !user?.id || peopleMapPlannerOpen || peopleMapOverview || region.latitudeDelta > 5 || region.longitudeDelta > 5) return;
    // Keep an explicit company/school-only result set intact while the map
    // fits its multiple city centres.
    if (!peopleMapCityPool?.city && peopleMapCompany) return;
    const viewportKey = `${region.latitude.toFixed(2)},${region.longitude.toFixed(2)}`;
    if (viewportKey === peopleMapViewportKeyRef.current) return;
    peopleMapViewportKeyRef.current = viewportKey;
    const requestId = peopleMapViewportRequestRef.current + 1;
    peopleMapViewportRequestRef.current = requestId;
    // This is a manual map movement. Preserve the visible viewport while the
    // newly reached city is fetched and merged into the existing pin cache.
    setPeopleMapFollowFocus(false);
    try {
      let reverseDestination = "";
      try {
        const [address] = await Location.reverseGeocodeAsync({ latitude: region.latitude, longitude: region.longitude });
        const city = String(address?.city || address?.subregion || "").trim();
        const state = String(address?.region || "").trim();
        reverseDestination = normalizedLocationLabel(state ? `${city}, ${state}` : city);
      } catch {
        // Fall through to the member-city index below.
      }
      if (peopleMapViewportRequestRef.current !== requestId) return;
      if (!peopleMapKnownCitiesRef.current.length) {
        const overview = await getPeopleMapOverview();
        peopleMapKnownCitiesRef.current = overview.people
          .filter((person) => person.city && Number.isFinite(person.latitude) && Number.isFinite(person.longitude))
          .map((person) => ({ city: person.city, latitude: person.latitude, longitude: person.longitude }));
      }
      const latitudeLimit = Math.max(.2, region.latitudeDelta * .58);
      const longitudeLimit = Math.max(.2, region.longitudeDelta * .58);
      const nearestVisibleCity = peopleMapKnownCitiesRef.current
        .filter((candidate) => Math.abs(candidate.latitude - region.latitude) <= latitudeLimit && Math.abs(candidate.longitude - region.longitude) <= longitudeLimit)
        .sort((left, right) => {
          const leftDistance = Math.hypot(left.latitude - region.latitude, (left.longitude - region.longitude) * Math.cos(region.latitude * Math.PI / 180));
          const rightDistance = Math.hypot(right.latitude - region.latitude, (right.longitude - region.longitude) * Math.cos(region.latitude * Math.PI / 180));
          return leftDistance - rightDistance;
        })[0]?.city || "";
      // Try the geographic name first, then the nearest actual FairFares city
      // that is visible in this viewport. A no-member city never replaces or
      // clears the pins already on screen.
      const destinations = [reverseDestination, nearestVisibleCity]
        .map((value) => normalizedLocationLabel(value))
        .filter((value, index, all) => Boolean(value) && all.indexOf(value) === index);
      for (const destination of destinations) {
        const cacheKey = normalizedCityKey(destination) || destination.trim().toLocaleLowerCase();
        // This candidate is already attached; still try the next nearby city
        // because reverse geocoding can return a broad metro label.
        if (peopleMapLoadedPools[cacheKey]) continue;
        const pool = await getPeopleMapCityPool(destination, peopleMapCompany);
        if (peopleMapViewportRequestRef.current !== requestId) return;
        if (!pool.people.length) continue;
        // Cache-only: keep the user's pan and merge these new pins with every
        // previously explored city rather than replacing anything.
        cachePeopleMapPool(pool, false, false);
        setPeopleMapListOpen(false);
        return;
      }
    } catch {
      // The current pins remain intact; the next pan can retry the city index.
    }
  }, [cachePeopleMapPool, peopleMapCityPool?.city, peopleMapCompany, peopleMapLoadedPools, peopleMapOpen, peopleMapOverview, peopleMapPlannerOpen, user?.id]);

  const closePeopleMap = useCallback(() => {
    // Invalidate reverse-geocoding and city-pool work started by the map before
    // the page-sheet closes, so it cannot update the Ask screen afterward.
    peopleMapViewportRequestRef.current += 1;
    peopleMapViewportKeyRef.current = "";
    setPeopleMapListOpen(false);
    setPeopleMapSetupOpen(false);
    setPeopleMapPlannerOpen(false);
    setPeopleMapMember(null);
    setPeopleMapContact(null);
    setPeopleMapMemberProfile(null);
    setPeopleMapMemberLoading(false);
    peopleMapMemberRequestRef.current += 1;
    setPeopleMapOpen(false);
  }, []);

  const openMapMemberProfile = useCallback((member: MemberProfileTarget) => {
    if (!member.id) return;
    // Keep the card inside the existing map page-sheet. Presenting another
    // native modal above it can leave iOS with a black, unresponsive screen.
    const requestId = peopleMapMemberRequestRef.current + 1;
    peopleMapMemberRequestRef.current = requestId;
    setPeopleMapContact(null);
    setPeopleMapMember(member);
    setPeopleMapMemberProfile({ id: member.id, name: member.name, photoUrl: member.photoUrl, listings: [] });
    setPeopleMapMemberLoading(true);
    void getCommunityUserProfile(member.id).then((profile) => {
      if (peopleMapMemberRequestRef.current === requestId) setPeopleMapMemberProfile(profile);
    }).catch(() => {
      // The immediately-visible member card remains useful even when profile
      // details are briefly unavailable.
    }).finally(() => {
      if (peopleMapMemberRequestRef.current === requestId) setPeopleMapMemberLoading(false);
    });
  }, []);

  const openMapContactInvite = useCallback((contact: PeopleMapMember) => {
    peopleMapMemberRequestRef.current += 1;
    setPeopleMapMember(null);
    setPeopleMapMemberProfile(null);
    setPeopleMapMemberLoading(false);
    setPeopleMapContact(contact);
  }, []);

  const sendMapContactInvite = useCallback(async () => {
    if (!peopleMapContact) return;
    try {
      await Share.share({
        message: `Hi ${peopleMapContact.name}, join me on FairFares to find trusted people, housing, and roommates in ${peopleMapContact.city}.`,
      });
    } catch {
      Alert.alert("Couldn't open sharing", "Please try sending the invite again.");
    }
  }, [peopleMapContact]);

  const openMapChat = useCallback(() => {
    if (!peopleMapMember?.id) return;
    pendingMapActionRef.current = { type: "chat", userId: peopleMapMember.id };
    closePeopleMap();
  }, [closePeopleMap, peopleMapMember?.id]);

  const openMapListing = useCallback((postId: string) => {
    pendingMapActionRef.current = { type: "housing", postId };
    closePeopleMap();
  }, [closePeopleMap]);

  const handlePeopleMapDismiss = useCallback(() => {
    const action = pendingMapActionRef.current;
    pendingMapActionRef.current = null;
    if (!action) return;
    requestAnimationFrame(() => {
      if (action.type === "chat") onOpenUserChat(action.userId);
      else onOpenHousing(action.postId);
    });
  }, [onOpenHousing, onOpenUserChat]);

  const saveRelocationPlan = useCallback(async () => {
    if (!user?.id) {
      onRequireLogin();
      return;
    }
    const destination = relocationCityDraft.trim();
    if (!destination) {
      Alert.alert("Add a destination", "Choose the city you are moving to before turning on relocation connections.");
      return;
    }
    if (!relocationReasonDraft) {
      Alert.alert("Why are you moving?", "Choose the reason that best fits your move so we can prioritize the right people.");
      return;
    }
    setRelocationSaving(true);
    try {
      const result = await updateMobileProfile({
        relocationCity: destination,
        relocationMonth: relocationMonthDraft.trim(),
        relocationCompany: relocationCompanyDraft.trim(),
        relocationReason: relocationReasonDraft,
      });
      onProfileUpdated(result.user);
      const mapPool = await getPeopleMapCityPool(destination, relocationCompanyDraft.trim());
      setPeopleMapFollowFocus(true);
      cachePeopleMapPool(mapPool, true);
      setRelocationPlannerOpen(false);
      setPeopleMapPlannerOpen(false);
    } catch (error) {
      Alert.alert("Could not load relocation connections", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setRelocationSaving(false);
    }
  }, [cachePeopleMapPool, onProfileUpdated, onRequireLogin, relocationCityDraft, relocationCompanyDraft, relocationMonthDraft, relocationReasonDraft, user?.id]);

  const chooseFeedCity = (value: string) => {
    const nextCity = normalizedLocationLabel(value);
    // The picker normally supplies a fully-qualified city from autocomplete,
    // but a network/geocoder miss must not prevent someone from using a real
    // city they typed themselves (for example, Kamareddy). The feed endpoint
    // can still search that city and refine it when location data becomes
    // available later.
    if (nextCity.trim().length < 2) {
      Alert.alert("Enter a city", "Type at least two letters or choose a suggestion.");
      return;
    }
    manualFeedCity.current = true;
    setSelectedGroup("");
    setFeedReadyForSecondaryReads(false);
    setGroupSuggestionCity(nextCity);
    setCityPickerOpen(false);
    void AsyncStorage.setItem(feedCityStorageKey, nextCity);
  };

  const useCurrentFeedLocation = async () => {
    if (Platform.OS === "web") return;
    const granted = await requestUserLocationPermission({
      title: "Location needed",
      requestMessage: "Allow location to show posts and groups near your current city.",
      settingsMessage: "Enable location for FairFares in Settings to show posts and groups near your current city.",
    });
    if (!granted) return;
    setLocationResolving(true);
    try {
      const result = await resolveCurrentDeviceCity({ allowCachedFallback: true });
      if (!result) {
        Alert.alert("Location unavailable", "We couldn't detect your current location. Try again or enter your city manually.");
        return;
      }
      const currentCity = normalizedLocationLabel(result.city);
      if (!currentCity) {
        Alert.alert("Location unavailable", "We couldn't detect your city. Try again or enter your city manually.");
        return;
      }
      manualFeedCity.current = false;
      setSelectedGroup("");
      setGasPreviewCoordinates({ latitude: result.latitude, longitude: result.longitude });
      setCurrentDeviceCity(currentCity);
      setGroupSuggestionCity(currentCity);
      setCityPickerOpen(false);
      void AsyncStorage.removeItem(feedCityStorageKey);
    } catch {
      Alert.alert("Location unavailable", "We couldn't detect your current location. Try again or enter your city manually.");
    } finally {
      setLocationResolving(false);
    }
  };
  useEffect(() => {
    if (!initialPostId) return;
    setDetailBusy(true);
    void getCommunityPost(initialPostId).then((post) => {
      if (post) setDetail(post);
      else Alert.alert("Post unavailable", "This community post was removed or is no longer available.");
    }).catch((error) => Alert.alert("Post unavailable", message(error))).finally(() => {
      setDetailBusy(false);
      onInitialPostOpened?.();
    });
  }, [initialPostId, onInitialPostOpened]);
  useEffect(() => { onBottomTabsHiddenChange?.(composerOpen || Boolean(detail)); }, [composerOpen, detail, onBottomTabsHiddenChange]);
  useEffect(() => {
    setEditingAnswerId("");
    setAnswerReplyTarget(null);
    setAnswer("");
  }, [detail?.id]);

  const composerFingerprint = (value: typeof form) => JSON.stringify(value);

  const discardCommunityComposer = () => {
    const emptyForm = emptyCommunityPostForm();
    composerBaselineRef.current = composerFingerprint(emptyForm);
    setForm(emptyForm);
    setPostValidation({});
    setEditingPostId("");
    setComposerOpen(false);
  };

  const requestCommunityComposerClose = () => {
    if (publishing) return;
    const changed = Boolean(composerBaselineRef.current)
      && composerFingerprint(form) !== composerBaselineRef.current;
    if (!changed) {
      discardCommunityComposer();
      return;
    }
    Alert.alert(
      editingPostId ? "Discard post changes?" : "Discard this post?",
      editingPostId ? "Your unsaved changes will be lost." : "Your unfinished post will be lost.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: discardCommunityComposer },
      ],
    );
  };

  const openCommunityPostEditor = (post: CommunityPost) => {
    const editorForm = {
      type: post.type,
      category: post.category,
      title: post.title,
      body: post.body,
      area: post.area,
      linkUrl: post.linkUrl,
      communityId: post.community?.id || "",
      media: [...(post.media || post.images.map((url) => ({ url, type: "IMAGE" as const })))],
      details: { ...emptyDetails, ...post.details },
      expiresInDays: 45,
    };
    composerBaselineRef.current = composerFingerprint(editorForm);
    setEditingPostId(post.id);
    setForm(editorForm);
    setPostValidation({});
    setDetail(null);
    setComposerOpen(true);
  };

  const openComposer = () => {
    if (!user) { onRequireLogin(); return; }
    setEditingPostId("");
    const newForm = {
      ...emptyCommunityPostForm(),
      area: groupSuggestionCity,
      communityId: selectedGroup,
    };
    composerBaselineRef.current = composerFingerprint(newForm);
    setForm(newForm);
    setPostValidation({});
    setComposerOpen(true);
  };

  const loadMore = async (section: "local" | "national" = "local") => {
    const sectionHasMore = section === "local" ? localHasMore : nationalHasMore;
    if (loadingMore || !sectionHasMore) return;
    setLoadingMore(true);
    const requestedFeedGeneration = feedLoadGeneration.current;
    try {
      const feed = await getCommunityFeed({ q: appliedQuery, city: groupSuggestionCity, category: category === "ALL" ? "" : category, communityId: selectedGroup, layered: !selectedGroup, offset: section === "local" ? posts.length : nationalPosts.length, localOffset: posts.length, nationalOffset: nationalPosts.length, includeLocal: section === "local", includeNational: section === "national", limit: 30 });
      const nextLocal = feed.sections?.local?.posts || feed.posts || [];
      const nationwide = !feed.sections && !selectedGroup && section === "national"
        ? await getCommunityFeed({ q: appliedQuery, category: category === "ALL" ? "" : category, offset: fallbackNationalOffset.current, limit: 30 })
        : null;
      if (feedLoadGeneration.current !== requestedFeedGeneration) return;
      if (nationwide) fallbackNationalOffset.current += nationwide.posts?.length || 0;
      const localIds = new Set([...posts, ...nextLocal].map((post) => post.id));
        const selectedCountry = locationCountryCodeFromLabel(groupSuggestionCity) || "US";
        const nextNational = feed.sections?.national?.posts || (nationwide?.posts || []).filter((post) => isActivePublicCountryPost(post, groupSuggestionCity, localIds, selectedCountry));
      if (section === "local") {
        setPosts((current) => [...current, ...nextLocal.filter((post) => !current.some((item) => item.id === post.id))]);
        setLocalHasMore(Boolean(feed.sections?.local?.hasMore ?? feed.pagination?.hasMore));
      } else {
        setNationalPosts((current) => [...current, ...nextNational.filter((post) => !current.some((item) => item.id === post.id))]);
        setNationalHasMore(Boolean(feed.sections?.national?.hasMore ?? nationwide?.pagination?.hasMore));
      }
    } catch (error) { if (feedLoadGeneration.current === requestedFeedGeneration) Alert.alert("Could not load more", message(error)); }
    finally { if (feedLoadGeneration.current === requestedFeedGeneration) setLoadingMore(false); }
  };

  const openDetail = async (post: CommunityPost) => {
    setDetail(post); setDetailBusy(true);
    try {
      if (!user) {
        const guest = await ensureCommunityGuestSession();
        setGuestIdentity(guest.guestId);
        setGuestRemaining(guest.remaining);
      }
      const refreshed = await getCommunityPost(post.id);
      setDetail(refreshed);
      // Detail fetches the authoritative post, including a video that may
      // have completed while this feed card was still rendering its local
      // upload state. Keep both views in sync when the sheet is closed.
      if (refreshed) {
        setPosts((current) => current.map((item) => item.id === refreshed.id ? refreshed : item));
        setNationalPosts((current) => current.map((item) => item.id === refreshed.id ? refreshed : item));
        setCommunityVideoProgress((current) => {
          const next = { ...current };
          delete next[refreshed.id];
          return next;
        });
      }
    }
    catch (error) { Alert.alert("Could not open post", message(error)); }
    finally { setDetailBusy(false); }
  };

  const mutatePost = (id: string, update: (post: CommunityPost) => CommunityPost) => {
    setPosts((current) => current.map((post) => post.id === id ? update(post) : post));
    setNationalPosts((current) => current.map((post) => post.id === id ? update(post) : post));
    setDetail((current) => current?.id === id ? update(current) : current);
  };

  useEffect(() => {
    if (!user?.id) return;
    let stopped = false;
    const resume = async () => {
      const completed = await resumePendingCommunityVideoUploads((postId, progress) => {
        if (!stopped) setCommunityVideoProgress((current) => ({ ...current, [postId]: progress }));
      });
      if (stopped || !completed.length) return;
      setPosts((current) => current.map((post) => completed.find((item) => item.id === post.id) || post));
      setCommunityVideoProgress((current) => {
        const next = { ...current };
        completed.forEach((post) => delete next[post.id]);
        return next;
      });
    };
    void resume();
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") void resume(); });
    return () => { stopped = true; subscription.remove(); };
  }, [user?.id]);

  const optimisticReaction = <T extends { viewerReaction: string; reactionCount: number; reactionCounts?: Record<string, number> }>(item: T, reaction: string): T => {
    const previous = item.viewerReaction;
    const selecting = previous !== reaction;
    const counts = { ...(item.reactionCounts || {}) };
    if (previous) counts[previous] = Math.max(0, Number(counts[previous] || 0) - 1);
    if (selecting) counts[reaction] = Number(counts[reaction] || 0) + 1;
    return {
      ...item,
      viewerReaction: selecting ? reaction : "",
      reactionCount: Math.max(0, Number(item.reactionCount || 0) + (previous ? -1 : 0) + (selecting ? 1 : 0)),
      reactionCounts: counts,
    };
  };

  const reactPost = async (post: CommunityPost, reaction: string) => {
    const requestKey = `post-${post.id}`;
    if (reactionRequests.current.has(requestKey)) return;
    reactionRequests.current.add(requestKey);
    const previousReaction = post.viewerReaction;
    const previousReactionCount = post.reactionCount;
    const previousReactionCounts = post.reactionCounts;
    mutatePost(post.id, (value) => {
      const optimistic = optimisticReaction(value, reaction);
      return { ...optimistic, reacted: Boolean(optimistic.viewerReaction) };
    });
    try {
      const result = await reactToCommunityContent({ postId: post.id }, reaction);
      mutatePost(post.id, (value) => ({ ...value, reacted: result.active, viewerReaction: result.reaction, reactionCount: result.count, reactionCounts: result.counts }));
    } catch (error) {
      mutatePost(post.id, (value) => ({ ...value, reacted: Boolean(previousReaction), viewerReaction: previousReaction, reactionCount: previousReactionCount, reactionCounts: previousReactionCounts }));
      Alert.alert("Reaction not saved", message(error));
    } finally { reactionRequests.current.delete(requestKey); }
  };

  const reactAnswer = async (answerItem: CommunityAnswer, reaction: string) => {
    const requestKey = `answer-${answerItem.id}`;
    if (reactionRequests.current.has(requestKey)) return;
    reactionRequests.current.add(requestKey);
    const previousReaction = answerItem.viewerReaction;
    const previousReactionCount = answerItem.reactionCount;
    const previousReactionCounts = answerItem.reactionCounts;
    setDetail((current) => current ? { ...current, answers: current.answers?.map((item) => item.id === answerItem.id ? optimisticReaction(item, reaction) : item) } : current);
    try {
      const result = await reactToCommunityContent({ answerId: answerItem.id }, reaction);
      setDetail((current) => current ? { ...current, answers: current.answers?.map((item) => item.id === answerItem.id ? { ...item, reactionCount: result.count, viewerReaction: result.reaction, reactionCounts: result.counts } : item) } : current);
    } catch (error) {
      setDetail((current) => current ? { ...current, answers: current.answers?.map((item) => item.id === answerItem.id ? { ...item, viewerReaction: previousReaction, reactionCount: previousReactionCount, reactionCounts: previousReactionCounts } : item) } : current);
      Alert.alert("Reaction not saved", message(error));
    } finally { reactionRequests.current.delete(requestKey); }
  };

  const normalizedReactionCount = (counts: Record<string, number> | undefined, reaction: string) => {
    if (reaction === "LIKE") return Number(counts?.LIKE || 0) + Number(counts?.HELPFUL || 0);
    if (reaction === "LOVE") return Number(counts?.LOVE || 0) + Number(counts?.THANKS || 0);
    if (reaction === "CARE") return Number(counts?.CARE || 0) + Number(counts?.SUPPORT || 0);
    return Number(counts?.[reaction] || 0);
  };

  const reactionBreakdown = (counts: Record<string, number> | undefined, total: number, viewerReaction = "") => {
    const detailed = reactionOptions
      .map((option) => ({ ...option, count: normalizedReactionCount(counts, option.value) }))
      .filter((option) => option.count > 0);
    if (detailed.length || total <= 0) return detailed;
    // Older deployed API responses contain only `reactionCount`. Keep the
    // Admin-style summary visible until those servers return per-emoji counts.
    const fallback = reactionOptions.find((option) => option.value === viewerReaction) || reactionOptions[0];
    return [{ ...fallback, count: total }];
  };

  const reactionStats = (counts: Record<string, number> | undefined, total: number, viewerReaction = "") => total > 0 ? (
    <View style={styles.answerReactionStats}>
      {reactionBreakdown(counts, total, viewerReaction).map((option) => <Text key={option.value} style={styles.activityText}>{option.count} {option.emoji} {option.label}</Text>)}
    </View>
  ) : null;

  const reactionPicker = (target: string, viewerReaction: string, count: number, counts: Record<string, number> | undefined, onReact: (reaction: string) => void, iconOnly = false, compact = false) => {
    const selected = reactionOptions.find((option) => option.value === viewerReaction);
    return <View style={[styles.reactionControl, compact && styles.compactPostAction]}>
      {expandedReactionTarget === target ? <View style={styles.reactionTray}>{reactionOptions.map((option) => <TouchableOpacity key={option.value} style={styles.reactionChoice} onPress={(event) => { event.stopPropagation(); reactionLongPressTarget.current = ""; setExpandedReactionTarget(""); onReact(option.value); }} accessibilityLabel={`${option.label} reaction`}><Text style={styles.reactionChoiceEmoji}>{option.emoji}</Text></TouchableOpacity>)}</View> : null}
      <TouchableOpacity
        style={[styles.reactionSummary, iconOnly && styles.reactionSummaryIconOnly, compact && styles.compactReactionSummary]}
        onPress={(event) => {
          event.stopPropagation();
          if (reactionLongPressTarget.current === target) {
            reactionLongPressTarget.current = "";
            return;
          }
          setExpandedReactionTarget((current) => current === target ? "" : target);
        }}
        onLongPress={(event) => {
          event.stopPropagation();
          reactionLongPressTarget.current = target;
          setExpandedReactionTarget(target);
        }}
        delayLongPress={250}
        accessibilityLabel={`${selected?.label || "Like"}${count ? `, ${count} reactions` : ""}. Choose reaction`}
        accessibilityHint="Tap to show all seven reactions"
        accessibilityState={{ expanded: expandedReactionTarget === target }}
      ><Text style={styles.reactionSummaryEmoji}>{selected?.emoji || "👍"}</Text>{!iconOnly ? <Text style={[styles.reactionSummaryText, isLight && styles.textBodyLight, selected && styles.reactionSummaryTextActive]}>{selected?.label || "Like"}</Text> : null}{count ? <Text style={[styles.reactionTotal, isLight && styles.textSecondaryLight]}>{count}</Text> : null}</TouchableOpacity>
    </View>
  };

  const toggleSave = async (post: CommunityPost) => {
    if (!user) { onRequireLogin(); return; }
    try { const result = await saveCommunityPost(post.id); mutatePost(post.id, (value) => ({ ...value, saved: result.saved })); }
    catch (error) { Alert.alert("Post not saved", message(error)); }
  };

  const updatePostTextField = (field: "title" | "body", value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setPostValidation((current) => current[field] ? { ...current, [field]: undefined } : current);
  };

  const dismissHousingMatch = useCallback((direction: "left" | "right" = "left") => {
    Animated.timing(housingMatchSwipeX, { toValue: direction === "left" ? -420 : 420, duration: 180, useNativeDriver: true }).start(() => {
      housingMatchSwipeX.setValue(0);
      setHousingMatchIndex((index) => index + 1);
    });
  }, [housingMatchSwipeX]);

  const findHousingMatches = useCallback(async (requestCity: string, budget: string, requestedArea = "", kind: "places" | "renters" | "roommates" = "places") => {
    setHousingMatchesLoading(true);
    setHousingMatchIndex(0);
    setExpandedHousingMatchId("");
    housingMatchSwipeX.setValue(0);
    try {
      const searchNeed = kind === "roommates" ? "need_roommates" : kind === "renters" ? "have_place" : "need_place";
      const preferredArea = requestedArea.trim();
      let listings = await getHousing(requestCity, preferredArea, searchNeed, "", "", budget);
      // An area is a preference, not a reason to hide all viable places. If
      // the neighborhood has none, fall back to the wider selected city.
      const usedArea = preferredArea && listings.length ? preferredArea : "";
      if (preferredArea && !listings.length) listings = await getHousing(requestCity, "", searchNeed, "", "", budget);
      const matches = listings.filter((listing) => kind === "roommates"
        ? listing.roommateIntent
        : kind === "renters"
          ? listing.mode === "NEED_PLACE" || listing.category === "NEED_PLACE"
          : listing.mode === "HAVE_PLACE" || listing.category === "HAVE_PLACE").slice(0, 12);
      setHousingMatches(matches);
      setHousingMatchKind(kind);
      setHousingMatchCity(normalizedLocationLabel(requestCity).split(",")[0].trim());
      setHousingMatchArea(usedArea);
      // A just-published request has an explicit next step. Open the match
      // deck directly when places are available.
      if (matches.length) setHousingMatchesOpen(true);
    } catch {
      setHousingMatches([]);
      setHousingMatchKind("places");
      setHousingMatchCity("");
      setHousingMatchArea("");
    } finally { setHousingMatchesLoading(false); }
  }, [housingMatchSwipeX]);

  const closeHousingMatches = useCallback(() => {
    setExpandedHousingMatchId("");
    setHousingMatchesOpen(false);
  }, []);

  // Housing owns its publisher, while Ask owns the richer swipeable matching
  // sheet. This handoff keeps one match experience across both entry points.
  useEffect(() => {
    if (!initialHousingMatchRequest) return undefined;
    if (Array.isArray(initialHousingMatchRequest.matches)) {
      setHousingMatchIndex(0);
      setExpandedHousingMatchId("");
      housingMatchSwipeX.setValue(0);
      setHousingMatches(initialHousingMatchRequest.matches);
      setHousingMatchKind(initialHousingMatchRequest.kind || "places");
      setHousingMatchCity(normalizedLocationLabel(initialHousingMatchRequest.city).split(",")[0].trim());
      setHousingMatchArea(initialHousingMatchRequest.area || "");
      setHousingMatchesLoading(false);
      if (initialHousingMatchRequest.matches.length) setHousingMatchesOpen(true);
      onInitialHousingMatchOpened?.();
      return undefined;
    }
    let cancelled = false;
    void findHousingMatches(
      initialHousingMatchRequest.city,
      initialHousingMatchRequest.budget || "",
      initialHousingMatchRequest.area || "",
      initialHousingMatchRequest.kind || "places"
    ).finally(() => {
      if (!cancelled) onInitialHousingMatchOpened?.();
    });
    return () => { cancelled = true; };
  }, [findHousingMatches, housingMatchSwipeX, initialHousingMatchRequest, onInitialHousingMatchOpened]);

  const housingMatchPan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderMove: Animated.event([null, { dx: housingMatchSwipeX }], { useNativeDriver: true }),
    onPanResponderRelease: (_event, gesture) => {
      if (Math.abs(gesture.dx) > 90) dismissHousingMatch(gesture.dx < 0 ? "left" : "right");
      else Animated.spring(housingMatchSwipeX, { toValue: 0, useNativeDriver: true }).start();
    },
  }), [dismissHousingMatch, housingMatchSwipeX]);

  const publish = async () => {
    const housingLocation = isNewHousingPost ? {
      currentCity: normalizedLocationLabel(housingCurrentCity),
      moving: housingCitiesDiffer && housingMoveAnswer === "YES",
      moveMonth: housingMoveMonth.trim(),
      // Housing posts automatically update the member's city-level People
      // Map presence. No separate discovery choice is needed.
      showOnMap: housingCitiesDiffer && housingMoveAnswer === "YES",
      showCurrentOnMap: !housingCitiesDiffer,
    } : undefined;
    if (isNewHousingPost && (!normalizedCityKey(listingCity) || !normalizedCityKey(housingCurrentCity))) {
      Alert.alert("Choose city and state", "Enter your current city and the listing city, such as Houston, TX or Denver, CO.");
      return;
    }
    if (isNewHousingPost && housingCitiesDiffer && !housingMoveAnswer) {
      Alert.alert("Confirm your move", "Choose whether you are moving to the listing city.");
      return;
    }
    if (housingLocation?.moving && housingLocation.moveMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(housingLocation.moveMonth)) {
      Alert.alert("Check move month", "Use YYYY-MM, such as 2027-01, or leave it blank.");
      return;
    }

    const titleLength = form.title.trim().length;
    const bodyLength = form.body.trim().length;
    const validation = {
      title: titleLength < 6 ? (titleLength ? "Use at least 6 characters for the title." : "Add a clear title.") : undefined,
      body: bodyLength < 12 ? (bodyLength ? "Add a little more detail (at least 12 characters)." : "Add helpful details for your post.") : undefined,
    };
    if (validation.title || validation.body) {
      setPostValidation(validation);
      return;
    }
    let preparedVideo: CommunityVideoFile | null = null;
    const hasQueuedVideo = form.media.some((item) => item.pendingVideo);
    let openedHousingMatches = false;
    let matchRequest: { city: string; budget: string; area: string; kind: "places" | "renters" | "roommates" } | null = null;
    setPublishing(true);
    try {
      // A video post remains private to its author until R2 verifies the
      // media. Its durable upload job runs independently of this page sheet.
      let media = form.media.filter((item) => !item.pendingVideo).map((item) => ({ url: item.url, type: item.type }));
      const pendingVideo = form.media.find((item) => item.pendingVideo)?.pendingVideo;
      if (pendingVideo) {
        setVideoUploadProgress(0);
        setVideoUploadPath("preparing");
        preparedVideo = await prepareCommunityVideoForFeed(pendingVideo, (progress) => setVideoUploadProgress(Math.max(0, Math.min(0.18, progress * 0.18))));
        if (!editingPostId && !housingLocation) {
          const nextTitle = form.title.trim();
          const nextBody = form.body.trim();
          const nextLinkUrl = form.linkUrl.trim();
          const nextDetails = { ...form.details };
          const uploadProgressKey = `pending-${Date.now()}`;
          let createdPostId = "";
          const created = await createCommunityVideoPost(
            { ...form, media, city: groupSuggestionCity, title: nextTitle, body: nextBody, area: form.area.trim(), linkUrl: nextLinkUrl, details: nextDetails },
            preparedVideo,
            (progress) => setCommunityVideoProgress((current) => ({ ...current, [createdPostId || uploadProgressKey]: progress })),
          );
          createdPostId = created.post.id;
          setPosts((current) => [created.post, ...current]);
          setCommunityVideoProgress((current) => {
            const next = { ...current, [createdPostId]: current[uploadProgressKey] || 0 };
            delete next[uploadProgressKey];
            return next;
          });
          void created.completion.then((completed) => {
            if (completed) setPosts((current) => current.map((post) => post.id === completed.id ? completed : post));
            setCommunityVideoProgress((current) => { const next = { ...current }; delete next[createdPostId]; return next; });
          }).catch(() => {
            // The durable outbox retries on the next foreground session. Keep
            // the author-visible card instead of misleadingly publishing it.
          });
          const emptyForm = emptyCommunityPostForm();
          composerBaselineRef.current = composerFingerprint(emptyForm);
          setForm(emptyForm);
          setPostValidation({});
          setComposerOpen(false);
          return;
        }
        const uploaded = await uploadCommunityVideo(preparedVideo, (progress) => setVideoUploadProgress(0.18 + Math.max(0, Math.min(1, progress)) * 0.82), setVideoUploadPath);
        setVideoUploadPath(uploaded.uploadPath);
        media = form.media.map((item) => item.pendingVideo ? uploaded.media : { url: item.url, type: item.type });
      }
      const nextTitle = form.title.trim();
      const nextBody = form.body.trim();
      const nextLinkUrl = form.linkUrl.trim();
      const nextDetails = { ...form.details };
      if (editingPostId) {
        const postId = editingPostId;
        await updateCommunityPost(postId, { title: nextTitle, body: nextBody, linkUrl: nextLinkUrl, details: nextDetails, media });
        // The save has succeeded. Do not hold this page-sheet open behind a
        // full local-and-national feed refresh: that extra request made an
        // Edit tap appear stuck when the feed was slow. Update the card the
        // member sees immediately and reconcile it quietly in the background.
        mutatePost(postId, (post) => ({
          ...post,
          title: nextTitle,
          body: nextBody,
          linkUrl: nextLinkUrl,
          details: nextDetails,
          media,
          images: media.filter((item) => item.type === "IMAGE").map((item) => item.url),
        }));
        void load(true);
      } else {
        const shouldShowMatches = isNewHousingPost && ["NEED_PLACE", "NEED_ROOMMATE", "HAVE_PLACE"].includes(form.category);
        const matchCity = normalizedLocationLabel(listingCity);
        const matchBudget = form.details.budget.trim();
        const result = await createCommunityPost({ ...form, housingLocation, media, city: isNewHousingPost ? normalizedLocationLabel(listingCity) : groupSuggestionCity, title: nextTitle, body: nextBody, area: form.area.trim(), linkUrl: nextLinkUrl });
        setPosts((current) => [result.post, ...current]);
        if (result.user) onProfileUpdated(result.user);
        if (shouldShowMatches) {
          openedHousingMatches = true;
          matchRequest = {
            city: matchCity,
            budget: matchBudget,
            area: form.area.trim(),
            kind: form.category === "HAVE_PLACE" ? "renters" : form.category === "NEED_ROOMMATE" ? "roommates" : "places",
          };
        }
      }
      const emptyForm = emptyCommunityPostForm();
      composerBaselineRef.current = composerFingerprint(emptyForm);
      setForm(emptyForm);
      setPostValidation({});
      setComposerOpen(false);
      if (matchRequest) {
        // Allow the sheet to begin dismissing before showing the bottom
        // notice. Do not use InteractionManager here: the people-card's
        // continuous animation keeps an interaction active indefinitely and
        // would prevent this lookup from ever starting.
        const request = matchRequest;
        setTimeout(() => void findHousingMatches(request.city, request.budget, request.area, request.kind), 280);
      }
      if (!openedHousingMatches) Alert.alert(editingPostId ? "Post updated" : "Posted", editingPostId ? "Your changes are live." : "Your post is now live in Ask Community.");
      setEditingPostId("");
    } catch (error) {
      Alert.alert(hasQueuedVideo ? "Video not uploaded" : "Could not publish", hasQueuedVideo ? `${message(error)} Your post is still a draft. Try posting again when the connection is better.` : message(error));
    } finally {
      void removePreparedCommunityVideo(preparedVideo);
      setVideoUploadProgress(null);
      setVideoUploadPath(null);
      setPublishing(false);
    }
  };

  const addCommunityPhotos = async () => {
    if (form.media.length >= 4) { Alert.alert("Attachment limit", "A post can have up to four attachments."); return; }
    try {
      const images = await pickCompressedImages(4 - form.media.length);
      setForm((current) => ({ ...current, media: [...current.media, ...images.map((url) => ({ url, type: "IMAGE" as const }))].slice(0, 4) }));
    } catch (error) { Alert.alert("Photos not added", message(error)); }
  };

  const addCommunityVideo = async () => {
    if (form.media.some((item) => item.type === "VIDEO")) { Alert.alert("Video already added", "Each post can include one video."); return; }
    if (form.media.length >= 4) { Alert.alert("Attachment limit", "Remove an attachment before adding a video."); return; }
    try {
      const video = await pickCommunityVideo();
      if (!video) return;
      setForm((current) => ({ ...current, media: [...current.media, { url: video.uri, type: "VIDEO" as const, pendingVideo: video }].slice(0, 4) }));
    } catch (error) { Alert.alert("Video not added", message(error)); }
  };

  const chooseCommunityAttachment = () => Alert.alert(
    "Add to your post",
    "Choose photos or one video.",
    [
      { text: "Photos", onPress: () => void addCommunityPhotos() },
      { text: "Video", onPress: () => void addCommunityVideo() },
      { text: "Cancel", style: "cancel" },
    ],
  );

  const submitAnswer = async () => {
    if (!detail || !answer.trim()) return;
    if (!user && guestRemaining <= 0) { setGuestBenefitsOpen(true); return; }
    const replyThreadId = answerReplyTarget?.id || "";
    const postId = detail.id;
    const submittedBody = answer.trim();
    setDetailBusy(true);
    try {
      const result = await answerCommunityPost(postId, submittedBody, replyThreadId);
      setAnswer("");
      setAnswerReplyTarget(null);
      if (replyThreadId) setExpandedReplyThreads((current) => new Set([...current, replyThreadId]));
      if (!user && typeof result.guestRemaining === "number") {
        setGuestRemaining(result.guestRemaining);
        // A guest who has chosen to join a discussion can opt into the system
        // prompt here. The app then alerts only for replies to that guest's
        // own Ask Community comments.
        void onRequestGuestNotifications?.();
      }
      const now = new Date().toISOString();
      const optimisticAnswer: CommunityAnswer = {
        id: result.answerId,
        body: submittedBody,
        parentAnswerId: replyThreadId,
        author: user
          ? { id: user.id, name: user.name, photoUrl: user.profilePhotoUrl || "" }
          : { id: 0, name: guestIdentity || "Guest", photoUrl: "", isGuest: true },
        reactionCount: 0,
        reactionCounts: {},
        viewerReaction: "",
        accepted: false,
        canEdit: Boolean(user),
        createdAt: now,
        updatedAt: now,
      };
      setDetail((current) => current?.id === postId
        ? {
            ...current,
            answerCount: current.answerCount + 1,
            latestAnswer: { id: optimisticAnswer.id, body: optimisticAnswer.body, author: optimisticAnswer.author, createdAt: optimisticAnswer.createdAt },
            answers: [...(current.answers || []), optimisticAnswer],
          }
        : current);
      void getCommunityPost(postId)
        .then((fresh) => setDetail((current) => current?.id === postId ? fresh : current))
        .catch(() => undefined);
      void load(true);
    }
    catch (error) {
      if (!user && message(error).toLowerCase().includes("unlimited community")) setGuestBenefitsOpen(true);
      else Alert.alert("Answer not posted", message(error));
    }
    finally { setDetailBusy(false); }
  };

  const beginAnswerEdit = (item: CommunityAnswer) => {
    setAnswerReplyTarget(null);
    setEditingAnswerId(item.id);
    setAnswer(item.body);
  };

  const cancelAnswerEdit = () => {
    setEditingAnswerId("");
    setAnswer("");
  };

  const saveAnswerEdit = async () => {
    if (!detail || !editingAnswerId || answer.trim().length < 2) return;
    const postId = detail.id;
    const answerId = editingAnswerId;
    const submittedBody = answer.trim();
    setDetailBusy(true);
    try {
      await updateCommunityAnswer(answerId, submittedBody);
      setEditingAnswerId("");
      setAnswer("");
      setDetail((current) => current?.id === postId
        ? {
            ...current,
            answers: (current.answers || []).map((item) => item.id === answerId ? { ...item, body: submittedBody, updatedAt: new Date().toISOString() } : item),
          }
        : current);
      void getCommunityPost(postId)
        .then((fresh) => setDetail((current) => current?.id === postId ? fresh : current))
        .catch(() => undefined);
      void load(true);
    } catch (error) {
      Alert.alert("Comment not updated", message(error));
    } finally {
      setDetailBusy(false);
    }
  };

  const acceptAnswer = async (answerId: string) => {
    if (!detail || detailBusy) return;
    const postId = detail.id;
    setDetailBusy(true);
    try {
      await acceptCommunityAnswer(postId, answerId);
      setDetail((current) => current?.id === postId
        ? {
            ...current,
            acceptedAnswerId: answerId,
            answers: (current.answers || []).map((item) => ({ ...item, accepted: item.id === answerId })),
          }
        : current);
      void getCommunityPost(postId)
        .then((fresh) => setDetail((current) => current?.id === postId ? fresh : current))
        .catch(() => undefined);
      void load(true);
    } catch (error) {
      Alert.alert("Answer not accepted", message(error));
    } finally {
      setDetailBusy(false);
    }
  };

  const editableAnswerBody = (item: CommunityAnswer, bodyStyle: object) => editingAnswerId === item.id ? (
    <View style={styles.answerEditBox}>
      <TextInput autoFocus style={[styles.inlineReplyInput, styles.answerEditInput]} value={answer} onChangeText={setAnswer} multiline maxLength={1800} placeholder="Edit your comment…" placeholderTextColor={theme.colors.muted} />
      <View style={styles.answerEditActions}>
        <TouchableOpacity onPress={cancelAnswerEdit}><Text style={styles.replyAction}>Cancel</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.inlineReplySend, answer.trim().length < 2 && styles.disabled]} disabled={answer.trim().length < 2 || detailBusy} onPress={() => void saveAnswerEdit()}><Text style={styles.sendAnswerText}>{detailBusy ? "…" : "Save"}</Text></TouchableOpacity>
      </View>
    </View>
  ) : <Text style={bodyStyle}>{item.body}</Text>;

  const confirmDelete = (post: CommunityPost) => Alert.alert("Delete post?", "This removes the post from all community feeds.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: async () => { try { await deleteCommunityPost(post.id); setPosts((current) => current.filter((item) => item.id !== post.id)); setNationalPosts((current) => current.filter((item) => item.id !== post.id)); setDetail(null); } catch (error) { Alert.alert("Could not delete", message(error)); } } },
  ]);

  const beginGuestAuth = (mode: "signup" | "login") => {
    pendingGuestAuth.current = mode;
    setGuestBenefitsOpen(false);
    setDetail(null);
    if (Platform.OS !== "ios") {
      setTimeout(() => {
        if (pendingGuestAuth.current !== mode) return;
        pendingGuestAuth.current = "";
        mode === "signup" ? onRequireSignup() : onRequireLogin();
      }, 550);
    }
  };

  const finishGuestAuth = () => {
    if (!pendingGuestAuth.current) return;
    const mode = pendingGuestAuth.current;
    pendingGuestAuth.current = "";
    setTimeout(() => mode === "signup" ? onRequireSignup() : onRequireLogin(), 80);
  };

  const handleDetailDismiss = () => {
    finishGuestAuth();
    const photo = pendingPhotoViewerRef.current;
    pendingPhotoViewerRef.current = null;
    if (photo) {
      requestAnimationFrame(() => setPhotoViewer(photo));
      return;
    }
    const author = pendingMemberProfileRef.current;
    pendingMemberProfileRef.current = null;
    if (!author) return;
    requestAnimationFrame(() => memberProfileSheetRef.current?.open(author));
  };

  const handlePeopleNetworkDismiss = () => {
    const author = pendingMemberProfileRef.current;
    pendingMemberProfileRef.current = null;
    if (author) requestAnimationFrame(() => memberProfileSheetRef.current?.open(author));
  };

  const closePhotoViewer = () => {
    pendingPhotoReturnRef.current = Platform.OS === "ios" ? photoViewer?.returnToPost || null : null;
    setPhotoViewer(null);
  };

  const handlePhotoViewerDismiss = () => {
    if (Platform.OS !== "ios") return;
    const post = pendingPhotoReturnRef.current;
    pendingPhotoReturnRef.current = null;
    if (post) requestAnimationFrame(() => setDetail(post));
  };

  const completedStatus = (post: CommunityPost): CommunityPost["fulfillmentStatus"] => post.category === "HAVE_PLACE" ? "FILLED" : post.category === "CARPOOL_RIDE" ? "ARRANGED" : post.category === "NEED_PLACE" || post.category === "NEED_ROOMMATE" ? "FOUND" : "RESOLVED";
  const managePost = (post: CommunityPost) => Alert.alert("Manage post", "Choose an action.", [
    { text: post.expiresAt && new Date(post.expiresAt).getTime() <= Date.now() ? "Renew for 45 days" : post.fulfillmentStatus === "OPEN" ? `Mark ${completedStatus(post).toLowerCase()}` : "Reopen post", onPress: async () => { try { const expired = Boolean(post.expiresAt && new Date(post.expiresAt).getTime() <= Date.now()); const status = expired || post.fulfillmentStatus !== "OPEN" ? "OPEN" : completedStatus(post); await updateCommunityPostStatus(post.id, status); mutatePost(post.id, (value) => ({ ...value, fulfillmentStatus: status, canAnswer: status === "OPEN", expiresAt: expired ? new Date(Date.now() + 45 * 86400000).toISOString() : value.expiresAt })); } catch (error) { Alert.alert("Status not changed", message(error)); } } },
    { text: "Edit", onPress: () => openCommunityPostEditor(post) },
    { text: "Delete", style: "destructive", onPress: () => confirmDelete(post) },
    { text: "Cancel", style: "cancel" },
  ]);

  const report = (post: CommunityPost) => {
    if (!user) { onRequireLogin(); return; }
    const submitReport = (reason: string) => void reportCommunityContent({ postId: post.id }, reason)
      .then(() => Alert.alert("Report received", "Moderators will review this post."))
      .catch((error) => Alert.alert("Report not submitted", message(error)));
    Alert.alert("Report post", "Choose the closest reason.", [
    { text: "Spam", onPress: () => submitReport("SPAM") },
    { text: "Unsafe", onPress: () => submitReport("UNSAFE") },
    { text: "Cancel", style: "cancel" },
    ]);
  };

  const groupOptions = useMemo(() => groups.filter((group) => group.joined), [groups]);
  const suggestedCommunities = useMemo(() => {
    const currentCity = normalizedCityKey(groupSuggestionCity);
    return groups
      .filter((group) => {
        if (group.visibility !== "PUBLIC") return false;
        const groupCity = normalizedCityKey(group.suggestionCity || group.area || "");
        return Boolean(currentCity && groupCity === currentCity);
      })
      .sort((left, right) => Number(left.joined) - Number(right.joined) || right.memberCount - left.memberCount);
  }, [groupSuggestionCity, groups]);
  const setDetailField = (key: keyof typeof emptyDetails, value: string) => setForm((current) => ({ ...current, details: { ...current.details, [key]: value } }));

  useStoreReview(Number(user?.id || 0), rideActivityRows, Boolean(blockStoreReview || composerOpen ||
    peopleNetworkOpen || peopleMapOpen || relocationPlannerOpen || cityPickerOpen || housingMatchesOpen || groupBusyId));

  const joinSuggestedCommunity = async (group: Community) => {
    if (!user) { onRequireLogin(); return; }
    if (group.joined) { onOpenCommunity(group.id); return; }
    setGroupBusyId(group.id);
    try {
      await joinChatCommunity(group.id, group.suggestionCity || groupSuggestionCity, group.suggestionPurpose || "COMMUNITY");
      recordStoreActivity(Number(user.id), "community:" + group.id);
      setGroups((current) => current.map((item) => item.id === group.id
        ? { ...item, joined: true, memberCount: item.memberCount + 1 }
        : item));
    } catch (error) {
      Alert.alert("Could not join", message(error));
    } finally {
      setGroupBusyId("");
    }
  };

  const renderCommunitySuggestions = () => (suggestedCommunities.length || referralLeadSuggestions.length) ? (
    <>
    {suggestedCommunities.length ? <View style={[styles.inlineCommunities, styles.inlineCommunitiesFeatured, isLight && styles.inlineCommunitiesLight]}>
      <View style={styles.inlineCommunityHead}><View style={{ flex: 1, paddingRight: 8 }}><Text style={styles.inlineCommunityEyebrow}>{tr("SUGGESTED", "సూచనలు")} · {groupSuggestionCity.split(",", 1)[0].toUpperCase()}</Text><Text style={styles.inlineCommunityTitle}>{tr("Join communities", "కమ్యూనిటీల్లో చేరండి")}</Text></View><View style={styles.inlineCommunitySwipe}><Text style={styles.inlineCommunitySwipeText}>{tr("Swipe", "స్వైప్ చేయండి")}</Text><Text style={styles.inlineCommunitySwipeArrow}>→</Text></View></View>
      <Text style={styles.inlineCommunityBody}>{tr("Connect with local members and conversations near you.", "మీ ప్రాంతంలోని సభ్యులతో పరిచయం పెంచుకోండి. స్థానిక చర్చల్లో పాల్గొనండి.")}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.inlineCommunityRail}>
        {suggestedCommunities.map((group) => <View key={group.id} style={[styles.inlineCommunityCard, styles.inlineCommunityCardFeatured, isLight && styles.inlineCommunityCardLight]}><UserAvatar photoUrl={group.photoUrl} style={styles.inlineCommunityPhoto} imageStyle={styles.inlineCommunityPhotoImage} fallback={<Text style={styles.inlineCommunityPhotoGlyph}>🏘️</Text>} /><Text style={styles.inlineCommunityName} numberOfLines={2}>{group.name}</Text><Text style={styles.inlineCommunityMeta} numberOfLines={1}>{group.area || group.suggestionCity || groupSuggestionCity}</Text><Text style={styles.inlineCommunityMembers}>{group.memberCount} {group.memberCount === 1 ? tr("member", "సభ్యుడు") : tr("members", "సభ్యులు")}</Text><TouchableOpacity style={[styles.inlineJoinButton, group.joined && styles.inlineJoinedButton]} disabled={Boolean(groupBusyId)} accessibilityRole="button" accessibilityLabel={`${group.joined ? tr("Open", "తెరవండి") : tr("Join", "చేరండి")} ${group.name}`} onPress={() => void joinSuggestedCommunity(group)}><Text style={[styles.inlineJoinText, group.joined && styles.inlineJoinedText]}>{groupBusyId === group.id ? "…" : group.joined ? tr("Open", "తెరవండి") : tr("Join", "చేరండి")}</Text></TouchableOpacity></View>)}
      </ScrollView>
    </View> : null}
    {referralLeadSuggestions.length ? <View style={[styles.referralLeads, isLight && styles.referralLeadsLight]}>
      <View style={styles.referralLeadsHead}><View><Text style={styles.inlineCommunityEyebrow}>YOUR NETWORK</Text><Text style={styles.referralLeadsTitle}>Ask for leads</Text></View><Text style={styles.referralLeadsHint}>Swipe →</Text></View>
      <Text style={styles.referralLeadsBody}>People at your company or school, ranked by connection strength.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.referralLeadsRail}>
        {referralLeadSuggestions.map((person) => <View key={`lead-${person.id}`} style={[styles.referralLeadCard, isLight && styles.referralLeadCardLight]}>
          <UserAvatar photoUrl={person.photoUrl} style={styles.referralLeadAvatar} imageStyle={styles.referralLeadAvatarImage} fallback={<Text style={styles.referralLeadInitials}>{initials(person.name)}</Text>} />
          <Text style={styles.referralLeadName} numberOfLines={1}>{person.name}</Text>
          <Text style={styles.referralLeadReason} numberOfLines={2}>{person.reason}</Text>
          <TouchableOpacity style={styles.referralLeadAsk} onPress={() => onOpenUserChat(person.id)} accessibilityRole="button" accessibilityLabel={`Ask ${person.name} for a lead`}><Text style={styles.referralLeadAskText}>Ask</Text></TouchableOpacity>
        </View>)}
      </ScrollView>
    </View> : null}
    </>
  ) : null;

  const communityInsertIndex = Math.min(3, posts.length - 1);

  const renderPostImages = (post: CommunityPost, interactive = false, playVideo = false) => {
    const media = post.media?.length ? post.media : post.images.map((url) => ({ url, type: "IMAGE" as const }));
    const visible = media.slice(0, 4);
    const photos = media.filter((item) => item.type === "IMAGE").map((item) => item.url);
    const autoPlayVideo = playVideo || visibleVideoPostIds.has(post.id);
    if (!visible.length) return null;
    if (visible.length === 1 && visible[0].type === "IMAGE") {
      return <CommunitySinglePostPhoto
        image={visible[0].url}
        interactive={interactive}
        label={`Open listing photo 1 of ${photos.length}`}
        onPress={() => openPostPhoto(post, photos, 0)}
      />;
    }
    // A feed card should use its full visual area. Portrait videos retain their
    // center framing while the native player crops the outer edges instead of
    // leaving contrasting black side bars around the content.
    if (visible.length === 1) return <View style={styles.postMediaSingle}><CommunityPostVideo video={visible[0].url} style={styles.postMediaSingleImage} contentFit="cover" autoPlay={autoPlayVideo} /></View>;
    return <View style={styles.postMediaGrid}>
      {visible.map((item, index) => {
        const cellStyle = [
          styles.postMediaCell,
          visible.length === 2 && styles.postMediaCellTwo,
          visible.length === 3 && index === 0 && styles.postMediaCellThreeHero,
          visible.length === 3 && index > 0 && styles.postMediaCellThreeSmall,
          visible.length === 4 && styles.postMediaCellFour,
        ];
        if (item.type === "VIDEO") return <View key={`${item.url}-${index}`} style={cellStyle}><CommunityPostVideo video={item.url} style={styles.postMediaImage} autoPlay={autoPlayVideo} /></View>;
        const photoIndex = photos.indexOf(item.url);
        const imageCell = <Image source={{ uri: absoluteUrl(item.url) }} style={styles.postMediaImage} resizeMode="cover" />;
        return interactive ? <TouchableOpacity key={`${item.url}-${index}`} accessibilityRole="button" accessibilityLabel={`Open listing photo ${photoIndex + 1} of ${photos.length}`} activeOpacity={0.78} onPress={() => openPostPhoto(post, photos, photoIndex)} style={cellStyle}>{imageCell}</TouchableOpacity> : <View key={`${item.url}-${index}`} style={cellStyle}>{imageCell}</View>;
      })}
    </View>;
  };

  const renderPost = (post: CommunityPost, showingPostDetail = false) => {
    const facts = communityPostFacts(post);
    const videoStillUploading = post.uploadState === "UPLOADING";
    const PostOpenContainer: React.ElementType = showingPostDetail || videoStillUploading ? View : TouchableOpacity;
    const postOpenProps = showingPostDetail || videoStillUploading ? {} : { activeOpacity: 0.92, onPress: () => void openDetail(post), accessible: false };
    return (
    <View key={post.id} style={[styles.postCard, isLight && styles.postCardLight]}>
      <PostOpenContainer style={styles.postOpenArea} {...postOpenProps}>
      <View style={styles.postHead}>
        <TouchableOpacity onPress={(event) => { event.stopPropagation(); void openMemberProfile(post.author); }} accessibilityRole="button" accessibilityLabel={`View ${post.author.name}'s profile`}><FeedCharacterAvatar photoUrl={post.author.photoUrl} name={post.author.name} delay={(post.id.length % 5) * 170} /></TouchableOpacity>
        <TouchableOpacity style={styles.postAuthor} onPress={(event) => { event.stopPropagation(); void openMemberProfile(post.author); }} accessibilityRole="button" accessibilityLabel={`View ${post.author.name}'s profile`}><Text style={[styles.author, styles.postAuthorSoft, styles.feedAuthorTypography, isLight && styles.textPrimaryLight]} numberOfLines={1}>{post.author.name}</Text><View style={styles.authorMetaLine}><Text style={[styles.meta, styles.postMeta, styles.feedMetaTypography, isLight && styles.textSecondaryLight]} numberOfLines={1}>{post.community?.name || (isHousingCommunityPost(post) ? "Housing listing" : communityPostLocation(post.area, post.city) || "FairFares Community")} · {relativeTime(post.createdAt)}{post.author.ratingSummary?.count ? ` · ★ ${post.author.ratingSummary.average.toFixed(1)} (${post.author.ratingSummary.count})` : ""}</Text></View></TouchableOpacity>
      </View>
      <Text style={[styles.postTitle, styles.postTitleSoft, styles.feedTitleTypography, isLight && styles.textPrimaryLight]}>{post.title}</Text>
      {post.fulfillmentStatus !== "OPEN" ? <View style={styles.resolvedBadge}><Text style={[styles.resolvedText, styles.postBadgeSoft]}>✓ {post.fulfillmentStatus === "ARRANGED" ? "Ride arranged" : post.fulfillmentStatus.charAt(0) + post.fulfillmentStatus.slice(1).toLowerCase()}</Text></View> : null}
      <Text style={[styles.postBody, styles.feedBodyTypography, isLight && styles.textBodyLight]} numberOfLines={showingPostDetail ? undefined : 4}>{post.body}</Text>
      {post.uploadState === "UPLOADING" ? <View style={[styles.videoUploadCard, isLight && styles.videoUploadCardLight]}>
        <View style={styles.videoUploadRing}><Text style={styles.videoUploadPercent}>{Math.round((communityVideoProgress[post.id] || 0) * 100)}%</Text></View>
        <View style={styles.videoUploadCopy}><Text style={[styles.videoUploadTitle, isLight && styles.textPrimaryLight]}>Uploading your video</Text><Text style={[styles.videoUploadBody, isLight && styles.textSecondaryLight]}>Only you can see this until it finishes. You can keep using FairFares.</Text></View>
      </View> : null}
      {facts.length ? <View style={styles.detailFacts}>{facts.map((fact) => <View key={fact.id} style={[styles.fact, fact.wide && styles.factWide]}><Text style={[styles.factLabel, isLight && styles.textSecondaryLight]}>{fact.wide ? "⌖  " : ""}{fact.label}</Text><Text style={[styles.factValue, isLight && styles.textPrimaryLight]} numberOfLines={2}>{fact.value}</Text></View>)}</View> : null}
      {post.linkUrl || firstWebUrl(post.body) ? <SharedLinkCard url={post.linkUrl || firstWebUrl(post.body)} /> : null}
      </PostOpenContainer>
      {/* Photos always open the zoomable viewer. They sit outside the post
          navigation target, so this works in both the feed and post sheet. */}
      {renderPostImages(post, true, showingPostDetail)}
      {post.reactionCount ? <View style={[styles.activitySummary, isLight && styles.activitySummaryLight]}><View style={styles.reactionBreakdown}>{reactionBreakdown(post.reactionCounts, post.reactionCount, post.viewerReaction).map((option) => <Text key={option.value} style={styles.activityText}>{option.count} {option.emoji} {option.label}</Text>)}</View></View> : null}
      {!videoStillUploading ? <View style={[styles.postActions, compactPostActions && styles.postActionsCompact, isLight && styles.postActionsLight]}>
        {reactionPicker(`post-${post.id}`, post.viewerReaction, post.reactionCount, post.reactionCounts, (reaction) => void reactPost(post, reaction), false, compactPostActions)}
        <TouchableOpacity style={[styles.footerCommentAction, compactPostActions && styles.compactPostAction]} onPress={() => void openDetail(post)} accessibilityLabel={`${post.answerCount} comments`}><Text style={[styles.footerIcon, compactPostActions && styles.compactFooterIcon, isLight && styles.textBodyLight]}>◯</Text><Text numberOfLines={1} style={[styles.footerActionLabel, compactPostActions && styles.compactFooterActionLabel, isLight && styles.textBodyLight]}>Comment{post.answerCount ? ` ${post.answerCount}` : ""}</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.footerIconAction, compactPostActions && styles.compactPostAction]} onPress={(event) => { event.stopPropagation(); const url = `https://www.fairfare.space/community/open?postId=${encodeURIComponent(post.id)}&share=3`; const summary = `${post.title}\n${post.body.slice(0, 180)}`; void Share.share(Platform.OS === "ios" ? { title: post.title, message: summary, url } : { title: post.title, message: `${summary}\n\n${url}` }); }} accessibilityLabel="Share"><Text style={[styles.footerShareIcon, compactPostActions && styles.compactFooterIcon, isLight && styles.textBodyLight]}>↗</Text><Text numberOfLines={1} style={[styles.footerActionLabel, compactPostActions && styles.compactFooterActionLabel, isLight && styles.textBodyLight]}>Share</Text></TouchableOpacity>
        {post.sourceKind === "HOUSING" && post.sourceId ? <TouchableOpacity style={[styles.viewListingButton, compactPostActions && styles.compactPostAction]} onPress={(event) => { event.stopPropagation(); onOpenHousing(post.sourceId); }} accessibilityRole="button" accessibilityLabel={`View housing details: ${post.title}`}><Text style={[styles.viewListingIcon, compactPostActions && styles.compactFooterIcon]}>⌂</Text><Text numberOfLines={1} style={[styles.viewListingButtonText, compactPostActions && styles.compactViewListingButtonText, isLight && styles.textBodyLight]}>Details</Text><Text style={[styles.viewListingArrow, compactPostActions && styles.compactViewListingArrow, isLight && styles.textSecondaryLight]}>›</Text></TouchableOpacity> : null}
      </View>
      : null}
    </View>
    );
  };

  const renderCommunityReview = () => <CommunityReviewCard reviews={communityReviews} city={city} isLight={isLight} />;

  const renderLocalMore = () => {
    const label = posts.length ? `Show more posts near ${groupSuggestionCity.split(",", 1)[0] || "you"}` : "Show more posts";
    return (
      <TouchableOpacity style={styles.loadMore} disabled={loadingMore} onPress={() => void loadMore("local")} accessibilityRole="button" accessibilityLabel={label}>
        <Text style={styles.loadMoreText}>{loadingMore ? "Loading…" : label}</Text>
      </TouchableOpacity>
    );
  };

  const renderNationalMore = () => {
    const label = "Show more posts from across the USA";
    return (
      <TouchableOpacity style={styles.loadMore} disabled={loadingMore} onPress={() => void loadMore("national")} accessibilityRole="button" accessibilityLabel={label}>
        <Text style={styles.loadMoreText}>{loadingMore ? "Loading…" : label}</Text>
      </TouchableOpacity>
    );
  };

  const feedRows = useMemo<CommunityFeedRow[]>(() => {
    const rows: CommunityFeedRow[] = [];
    posts.forEach((post, index) => {
      rows.push({ key: `local-${post.id}`, kind: "post", post });
      if (category === "ALL" && index === communityInsertIndex) rows.push({ key: "community-suggestions", kind: "communities" });
    });
    if (category === "ALL" && posts.length === 0) rows.push({ key: "community-suggestions", kind: "communities" });
    if (!posts.length) rows.push({ key: "local-empty", kind: "local-empty" });
    // Put paging directly after local posts. Previously users had to scroll
    // through the nationwide section before they could discover the next page
    // of listings from their own metro.
    if (!selectedGroup && posts.length && localHasMore) rows.push({ key: "local-more", kind: "local-more" });
    if (!selectedGroup && nationalPosts.length) {
      rows.push({ key: "national-heading", kind: "national-heading" });
      rows.push({ key: "community-testimonial", kind: "testimonial" });
    }
    if (!selectedGroup) {
      nationalPosts.forEach((post) => {
        rows.push({ key: `national-${post.id}`, kind: "post", post });
      });
      if (nationalHasMore) rows.push({ key: "national-more", kind: "national-more" });
    }
    if (!posts.length && !nationalPosts.length) rows.push({ key: "feed-empty", kind: "empty" });
    return rows;
  }, [category, communityInsertIndex, localHasMore, nationalHasMore, nationalPosts, posts, selectedGroup]);

  // The detail sheet is intentionally stateful, but opening a comment must not
  // replace FlatList's render callback. On iOS that made every visible card
  // eligible for a costly update before the sheet could animate in.
  const feedRenderContext = useRef<{
    renderPost: (post: CommunityPost) => React.ReactElement;
    renderCommunitySuggestions: () => React.ReactElement | null;
    renderCommunityReview: () => React.ReactElement;
    renderLocalMore: () => React.ReactElement;
    renderNationalMore: () => React.ReactElement;
    groupSuggestionCity: string;
    acrossCountryName: string;
  } | null>(null);
  feedRenderContext.current = {
    renderPost,
    renderCommunitySuggestions,
    renderCommunityReview,
    renderLocalMore,
    renderNationalMore,
    groupSuggestionCity,
    acrossCountryName,
  };

  const renderFeedRow = useCallback(({ item }: { item: CommunityFeedRow }) => {
    const context = feedRenderContext.current;
    if (!context) return null;
    if (item.kind === "post") return context.renderPost(item.post);
    if (item.kind === "communities") return context.renderCommunitySuggestions();
    if (item.kind === "local-empty") return <View style={styles.localFeedNote}><Text style={styles.localFeedNoteTitle}>{t("noPostsNear", { city: context.groupSuggestionCity.split(",", 1)[0] || t("yourCity") })}</Text><Text style={styles.localFeedNoteBody}>{t("noPostsNearBody")}</Text></View>;
    if (item.kind === "local-more") return context.renderLocalMore();
    if (item.kind === "national-more") return context.renderNationalMore();
    if (item.kind === "national-heading") return <View style={styles.nationalSectionHead}><View><Text style={styles.nationalEyebrow}>DISCOVER MORE</Text><Text style={styles.nationalTitle}>Across {context.acrossCountryName === "India" ? "India" : "the USA"}</Text><Text style={styles.nationalBody}>Active public posts from FairFares communities nationwide.</Text></View><Text style={styles.nationalIcon}>{context.acrossCountryName === "India" ? "🇮🇳" : "🇺🇸"}</Text></View>;
    if (item.kind === "testimonial") return context.renderCommunityReview();
    return <Text style={styles.feedEndNote}>{t("firstPostNear", { city: context.groupSuggestionCity.split(",", 1)[0] || t("yourCity") })}</Text>;
  }, []);

  const renderInlineReplyComposer = (parent: CommunityAnswer) => answerReplyTarget?.id === parent.id ? (
    <View style={styles.inlineReplyComposer}>
      <View style={styles.replyingTo}><Text style={styles.replyingToText}>Replying to {answerReplyTarget.name}</Text><TouchableOpacity onPress={() => { setAnswerReplyTarget(null); setAnswer(""); }}><Text style={styles.replyingToClose}>×</Text></TouchableOpacity></View>
      {!user ? <Text style={styles.inlineGuestAllowance}>{guestRemaining} of 6 guest messages left</Text> : null}
      <TextInput autoFocus style={styles.inlineReplyInput} value={answer} onChangeText={setAnswer} multiline placeholder={guestRemaining > 0 || user ? "Write a reply…" : "Write your reply, then sign up to post…"} placeholderTextColor={theme.colors.muted} editable />
      <TouchableOpacity style={[styles.inlineReplySend, !answer.trim() && styles.disabled]} disabled={!answer.trim() || detailBusy} onPress={() => void submitAnswer()}><Text style={styles.sendAnswerText}>{detailBusy ? "…" : "Reply"}</Text></TouchableOpacity>
      {!user && guestRemaining <= 0 ? <TouchableOpacity onPress={() => setGuestBenefitsOpen(true)}><Text style={styles.guestSignupHint}>Sign up for unlimited comments and replies</Text></TouchableOpacity> : null}
    </View>
  ) : null;

  const renderNestedReply = (item: CommunityAnswer, allAnswers: CommunityAnswer[], depth: number): React.ReactNode => {
    const replies = allAnswers.filter((reply) => reply.parentAnswerId === item.id);
    const expanded = expandedReplyThreads.has(item.id);
    const visibleReplies = expanded ? replies : replies.slice(-2);
    const hiddenReplyCount = Math.max(0, replies.length - visibleReplies.length);
    return <View key={item.id} style={[styles.inlineReply, depth > 1 && styles.inlineReplyNested]}>
      <TouchableOpacity style={styles.inlineReplyHead} onPress={() => void openMemberProfile(item.author)} accessibilityRole="button" accessibilityLabel={`View ${item.author.name}'s profile`}><UserAvatar photoUrl={item.author.photoUrl} style={styles.inlineReplyAvatar} imageStyle={styles.avatarImage} fallback={<Text style={styles.latestCommentInitials}>{initials(item.author.name)}</Text>} /><View style={styles.postAuthor}><Text style={styles.inlineReplyAuthor}>{item.author.name}</Text><Text style={styles.meta}>{relativeTime(item.createdAt)}</Text></View></TouchableOpacity>
      {editableAnswerBody(item, styles.inlineReplyBody)}
      {reactionStats(item.reactionCounts, item.reactionCount, item.viewerReaction)}
      <View style={styles.answerActions}>{reactionPicker(`answer-${item.id}`, item.viewerReaction, item.reactionCount, item.reactionCounts, (reaction) => void reactAnswer(item, reaction))}{item.canEdit ? <TouchableOpacity onPress={() => beginAnswerEdit(item)}><Text style={styles.replyAction}>Edit</Text></TouchableOpacity> : null}<TouchableOpacity onPress={() => { setEditingAnswerId(""); setAnswerReplyTarget({ id: item.id, name: item.author.name }); setAnswer(""); }}><Text style={styles.replyAction}>Reply</Text></TouchableOpacity></View>
      {visibleReplies.length ? <View style={[styles.inlineReplies, depth < 2 ? styles.inlineRepliesNested : styles.inlineRepliesDeep]}>{visibleReplies.map((reply) => renderNestedReply(reply, allAnswers, depth + 1))}{hiddenReplyCount ? <TouchableOpacity style={styles.moreRepliesButton} onPress={() => setExpandedReplyThreads((current) => new Set([...current, item.id]))}><Text style={styles.moreRepliesText}>View {hiddenReplyCount} more {hiddenReplyCount === 1 ? "reply" : "replies"}</Text></TouchableOpacity> : expanded && replies.length > 2 ? <TouchableOpacity style={styles.moreRepliesButton} onPress={() => setExpandedReplyThreads((current) => { const next = new Set(current); next.delete(item.id); return next; })}><Text style={styles.moreRepliesText}>Show fewer replies</Text></TouchableOpacity> : null}</View> : null}
      {renderInlineReplyComposer(item)}
    </View>;
  };

  const renderAnswer = (item: CommunityAnswer, allAnswers: CommunityAnswer[] = []) => {
    const replies = allAnswers.filter((reply) => reply.parentAnswerId === item.id);
    const expanded = expandedReplyThreads.has(item.id);
    const visibleReplies = expanded ? replies : replies.slice(-2);
    const hiddenReplyCount = Math.max(0, replies.length - visibleReplies.length);
    return (
    <View key={item.id} style={styles.answerCard}>
      <View style={styles.postHead}><TouchableOpacity style={styles.answerAuthorButton} onPress={() => void openMemberProfile(item.author)} accessibilityRole="button" accessibilityLabel={`View ${item.author.name}'s profile`}><UserAvatar photoUrl={item.author.photoUrl} style={styles.answerAvatar} imageStyle={styles.avatarImage} fallback={<Text style={styles.avatarInitials}>{initials(item.author.name)}</Text>} /><View style={styles.postAuthor}><Text style={styles.author}>{item.author.name}</Text><Text style={styles.meta}>{relativeTime(item.createdAt)}</Text></View></TouchableOpacity>{item.accepted ? <Text style={[styles.accepted, isLight && styles.acceptedLight]}>✓ Accepted</Text> : null}</View>
      {editableAnswerBody(item, styles.answerBody)}
      {reactionStats(item.reactionCounts, item.reactionCount, item.viewerReaction)}
      <View style={styles.answerActions}>{reactionPicker(`answer-${item.id}`, item.viewerReaction, item.reactionCount, item.reactionCounts, (reaction) => void reactAnswer(item, reaction))}{item.canEdit ? <TouchableOpacity onPress={() => beginAnswerEdit(item)}><Text style={styles.replyAction}>Edit</Text></TouchableOpacity> : null}<TouchableOpacity onPress={() => { setEditingAnswerId(""); setAnswerReplyTarget({ id: item.id, name: item.author.name }); setAnswer(""); }}><Text style={styles.replyAction}>Reply</Text></TouchableOpacity>{detail?.canEdit && detail.type === "QUESTION" && !item.accepted ? <TouchableOpacity disabled={detailBusy} onPress={() => void acceptAnswer(item.id)}><Text style={[styles.acceptAction, detailBusy && styles.disabled]}>Accept answer</Text></TouchableOpacity> : null}</View>
      {replies.length ? <View style={styles.inlineReplies}>{visibleReplies.map((reply) => renderNestedReply(reply, allAnswers, 1))}{hiddenReplyCount ? <TouchableOpacity style={styles.moreRepliesButton} onPress={() => setExpandedReplyThreads((current) => new Set([...current, item.id]))}><Text style={styles.moreRepliesText}>View {hiddenReplyCount} more {hiddenReplyCount === 1 ? "reply" : "replies"}</Text></TouchableOpacity> : expanded && replies.length > 2 ? <TouchableOpacity style={styles.moreRepliesButton} onPress={() => setExpandedReplyThreads((current) => { const next = new Set(current); next.delete(item.id); return next; })}><Text style={styles.moreRepliesText}>Show fewer replies</Text></TouchableOpacity> : null}</View> : null}
      {renderInlineReplyComposer(item)}
    </View>
    );
  };

  const recommendationCity = currentDeviceCity || groupSuggestionCity || city;
  const rideOrigin = shortRideLocation(recommendationCity);
  const listing = useMemo(() => nextDriverListing(activeRideActivity, language), [activeRideActivity, language]);
  const rankedRideOffers = [...nearbyRideOffers]
    .filter(ride => ride.type === "CARPOOL_OFFER" && !ride.isExpired && !ride.bookingClosed
      && ride.id !== listing?.ride.id && (!user?.id || ride.ownerUserId !== user.id))
    .sort((a, b) => {
      const aPrice = Math.max(0, Number(a.contributionPerSeat || 0));
      const bPrice = Math.max(0, Number(b.contributionPerSeat || 0));
      return aPrice - bPrice || rideDepartureTime(a) - rideDepartureTime(b);
    });
  const routeOptions = (() => {
    const seen = new Set<string>();
    const live = rankedRideOffers.flatMap((ride) => {
      const destination = shortRideLocation(ride.destination);
      const key = destination.toLocaleLowerCase();
      if (!destination || seen.has(key)) return [];
      seen.add(key);
      return [{ destination, ride }];
    });
    // Keep the member's own route out of the unpriced suggestions.
    if (listing) seen.add(shortRideLocation(listing.ride.destination).toLocaleLowerCase());
    const popular = fallbackRideDestinations(recommendationCity)
      .filter(destination => !seen.has(destination.toLocaleLowerCase()))
      .map(destination => ({ destination, ride: null }));
    return [...live, ...popular].slice(0, 4);
  })();
  // A confirmed future trip belongs in the compact ride card, rather than
  // looking like an empty ride-discovery state. Once its calendar day begins,
  // the operational trip card takes over and guides the driver/rider through
  // pickup and drop-off.
  const listingTime = listing?.ride.pickupTime || tr("Time pending", "సమయం ఇంకా నిర్ణయించలేదు");
  const scheduledRidePreviews = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return activeRideActivity
      .filter((ride) => {
        const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
        if (status !== "ACCEPTED" || !ride.pickupDate) return false;
        const departure = new Date(`${ride.pickupDate}T00:00:00`);
        return Number.isFinite(departure.getTime()) && departure.getTime() > today.getTime();
      })
      .sort((first, second) => rideDepartureTime(first) - rideDepartureTime(second));
  }, [activeRideActivity]);
  const scheduledRideSummary = (ride: RidePost) => {
    const departure = new Date(`${ride.pickupDate}T00:00:00`);
    const date = departure.toLocaleDateString(language === "te" ? "te-IN" : "en-US", { month: "short", day: "numeric" });
    return tr(`You have a ride on ${date}`, `${date}న మీ ప్రయాణం ఉంది`);
  };
  const activeRideStatus = String(activeAskRide?.dispatchStatus || activeAskRide?.status || "").toUpperCase();
  const liveTrip = Boolean(activeAskRide && ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(activeRideStatus));
  const activeRidePhase = String(activeAskRide?.dispatchPhase || "PICKUP").toUpperCase();
  const activeRideIsDropoff = activeRidePhase === "DROPOFF" || activeRidePhase === "ONBOARD";
  // Keep the arrival handoff open across navigation. Opening Chitthi can
  // unmount this screen, so a transient local boolean alone would wrongly
  // dismiss the prompt when the driver returns. The server-backed ARRIVED
  // status is the source of truth; only Start trip or Cancel ride clears it.
  const driverArrivalDecisionRequired = activeAskRideIsDriver && activeRideStatus === "ARRIVED" && !activeRideIsDropoff;
  const activeRideMapDriverLocation = activeRideDriverLocation?.rideId === activeAskRide?.id && (activeRideDriverLocation?.phase || "PICKUP") === activeRidePhase && (liveTrip || waitingForPickup) ? activeRideDriverLocation : null;
  // Each active card has exactly one operational target: its fixed pickup or
  // (after all pickups) its fixed destination. Never use a rider's live
  // position for sequencing.
  const activeRidePickup = activeAskRide
    ? rideMapPoint(
      activeRideIsDropoff ? activeAskRide.destinationLat : activeAskRide.originLat,
      activeRideIsDropoff ? activeAskRide.destinationLng : activeAskRide.originLng,
    )
    : null;
  // A confirmed ride still has a fixed driver-route origin before the driver
  // starts live sharing. Render that honest starting point rather than hiding
  // the map behind an "Open your trip" fallback.
  const activeRideDriverStart = activeAskRide ? rideMapPoint(activeAskRide.matchedRouteOriginLat, activeAskRide.matchedRouteOriginLng) : null;
  const activeRideLiveDriverPoint = rideMapPoint(activeRideMapDriverLocation?.latitude, activeRideMapDriverLocation?.longitude);
  // Do not let a previous simulator/device location in another city turn this
  // compact pickup map into a world map. A real on-trip driver may be away
  // from the rider, but never thousands of miles from their confirmed route.
  const routeAnchor = activeRideDriverStart ?? activeRidePickup;
  const activeRideLiveDriverIsRelevant = Boolean(activeRideLiveDriverPoint && routeAnchor
    && rideMapDistanceMiles(activeRideLiveDriverPoint, routeAnchor) <= Math.max(250, activeRidePickup ? rideMapDistanceMiles(activeRidePickup, routeAnchor) + 50 : 0));
  const hasActiveRideDriverLocation = Boolean(activeRideLiveDriverPoint && activeRideLiveDriverIsRelevant);
  const activeDriverLocationFresh = hasActiveRideDriverLocation && !activeRideMapDriverLocation?.stale && Number(activeRideMapDriverLocation?.ageSeconds ?? Infinity) <= 90;
  // A rider's point is always their agreed pickup point — never their moving
  // phone location. That keeps the handoff predictable while the compact map
  // follows the driver's shared position.
  const activeRideRouteEnd = activeAskRide
    ? rideMapPoint(activeAskRide.matchedRouteDestinationLat, activeAskRide.matchedRouteDestinationLng)
    : null;
  const activeRideDriverStops = useMemo(() => {
    if (!activeAskRideIsDriver) return [];
    const pickups = driverPickupSequence
      .filter((pickup) => Number.isFinite(pickup.pickupLatitude) && Number.isFinite(pickup.pickupLongitude))
      .map((pickup) => ({
        latitude: pickup.pickupLatitude,
        longitude: pickup.pickupLongitude,
        label: `${tr("Rider", "రైడర్")} ${pickup.order} ${tr("pickup", "పికప్")}`,
        navigationLabel: pickup.pickupLabel || `${tr("Rider", "రైడర్")} ${pickup.order} ${tr("pickup", "పికప్")}`,
        rideId: pickup.rideId,
      }));
    // The pickup sequence is loaded independently. Keep the active rider on
    // the map during the short interval before that request completes.
    if (activeRidePickup && !pickups.some((pickup) => pickup.rideId === activeAskRide?.id)) {
      const pickupLabel = activeAskRide?.origin || `${tr("Rider", "రైడర్")} 1 ${tr("pickup", "పికప్")}`;
      pickups.unshift({
        latitude: activeRidePickup.latitude,
        longitude: activeRidePickup.longitude,
        label: pickupLabel,
        navigationLabel: pickupLabel,
        rideId: activeAskRide?.id || "",
      });
    }
    return pickups;
  }, [activeAskRide?.id, activeAskRideIsDriver, activeRidePickup, driverPickupSequence, language]);
  // Maps always receives the *remaining* agreed plan. Completed pickups are
  // intentionally absent. Mixed trips use server-issued stop positions.
  const activeRideRemainingStops = useMemo(() => {
    if (!activeAskRideIsDriver) return [];
    const isActive = (ride: RidePost) => ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(String(ride.dispatchStatus || ride.status || "").toUpperCase());
    const driverRides = activeRideActivity.filter((ride) => ride.activityRole === "DRIVER_NOTIFICATION" && isActive(ride)
      && (!activeAskRide?.matchedRideId || ride.matchedRideId === activeAskRide.matchedRideId));
    const pickups = activeRideDriverStops.filter((stop) => {
      const ride = driverRides.find((item) => item.id === stop.rideId);
      if (!ride) return false;
      const phase = String(ride.dispatchPhase || "PICKUP").toUpperCase();
      return phase !== "ONBOARD" && phase !== "DROPOFF";
    });
    const rawDropoffs = driverRides
      .map((ride) => {
        const point = rideMapPoint(ride.destinationLat, ride.destinationLng);
        return point ? {
          latitude: point.latitude,
          longitude: point.longitude,
          label: ride.destination || `${tr("Rider", "రైడర్")} ${ride.dispatchDropoffOrder || 1} ${tr("drop-off", "డ్రాప్-ఆఫ్")}`,
          navigationLabel: ride.destination || `${tr("Rider", "రైడర్")} ${ride.dispatchDropoffOrder || 1} ${tr("drop-off", "డ్రాప్-ఆఫ్")}`,
          rideId: ride.id,
          phase: String(ride.dispatchPhase || "PICKUP").toUpperCase(),
          order: Number(ride.dispatchDropoffOrder || 0),
        } : null;
      })
      .filter((stop): stop is { latitude: number; longitude: number; label: string; navigationLabel: string; rideId: string; phase: string; order: number } => Boolean(stop));
    const locked = rawDropoffs
      .filter((stop) => stop.phase === "DROPOFF")
      .sort((left, right) => (left.order || 999) - (right.order || 999))[0];
    const orderedDropoffs: Array<{ latitude: number; longitude: number; label: string; navigationLabel: string; rideId: string }> = [];
    const candidates = rawDropoffs.filter((stop) => stop.rideId !== locked?.rideId);
    if (locked) {
      orderedDropoffs.push({ ...locked, label: `${tr("Rider", "రైడర్")} ${Math.max(1, locked.order || 1)} ${tr("drop-off", "డ్రాప్-ఆఫ్")}` });
    }
    // The server owns the route plan. Never re-sort destinations in the app:
    // otherwise the driver's navigation and rider ETA cards can disagree.
    candidates
      .sort((left, right) => (left.order || 999999) - (right.order || 999999) || left.rideId.localeCompare(right.rideId))
      .forEach((next) => orderedDropoffs.push({ ...next, label: `${tr("Rider", "రైഡర్")} ${Math.max(1, next.order || orderedDropoffs.length + 1)} ${tr("drop-off", "డ്രాప్-ఆఫ్")}` }));
    const byRide = new Map(driverRides.map(ride => [ride.id, ride]));
    return [...pickups, ...orderedDropoffs].map((stop, index) => ({
      position: (index >= pickups.length ? byRide.get(stop.rideId)?.itineraryDropoff
        : byRide.get(stop.rideId)?.itineraryPickup) ?? index + 1,
      ...stop,
      isDropoff: index >= pickups.length,
      label: stop.label || `${tr("Pickup", "పికప్")} ${index + 1}`,
    })).sort((a, b) => a.position - b.position);
  }, [activeAskRide?.matchedRideId, activeAskRideIsDriver, activeRideActivity, activeRideDriverStart, activeRideDriverStops, activeRideLiveDriverPoint, activeRidePickup, language]);
  // This is the driver-facing, human readable version of the same stop plan
  // used by the map. It deliberately uses the fixed pickup/drop-off order
  // from the server instead of trying to infer a route in the UI.
  const activeRideJourneyStops = useMemo(() => {
    if (!activeAskRideIsDriver || !activeRideRemainingStops.length) return [] as Array<{
      ride?: RidePost; rideId: string; kind: "PICKUP" | "DROPOFF"; order: number; riderName: string; photoUrl?: string; location: string; current: boolean;
    }>;
    const ridesById = new Map(activeRideActivity
      .filter((ride) => ride.activityRole === "DRIVER_NOTIFICATION")
      .map((ride) => [ride.id, ride]));
    return activeRideRemainingStops.map((stop, index) => {
      const ride = ridesById.get(stop.rideId);
      const isDropoff = stop.isDropoff;
      const parsedOrder = Number((stop.label.match(/\d+/) || [String(index + 1)])[0]);
      return {
        ride,
        rideId: stop.rideId,
        kind: isDropoff ? "DROPOFF" : "PICKUP",
        order: Number.isFinite(parsedOrder) ? parsedOrder : index + 1,
        riderName: ride?.ownerName || (isDropoff ? "Rider" : "Next rider"),
        photoUrl: ride?.ownerPhotoUrl,
        location: shortRideLocation(stop.navigationLabel || (isDropoff ? ride?.destination || "Destination" : ride?.origin || "Pickup")),
        current: stop.rideId === activeAskRide?.id && isDropoff === (activeAskRide?.dispatchPhase === "DROPOFF"),
      };
    });
  }, [activeAskRide?.id, activeAskRide?.dispatchPhase, activeAskRideIsDriver, activeRideActivity, activeRideRemainingStops]);
  const activeRideJourneyRiderCount = useMemo(
    () => new Set(activeRideJourneyStops.map((stop) => stop.rideId)).size,
    [activeRideJourneyStops],
  );
  const activeRideJourneyNextStop = activeRideJourneyStops.find((stop) => stop.current) || activeRideJourneyStops[0] || null;
  const activeRideJourneyKey = activeRideJourneyStops.map((stop) => `${stop.kind}:${stop.rideId}`).join("|");
  // Every phase advances by removing the completed stop, so the next active
  // rider is first in the remaining plan. Reset the rail to its centred first
  // position whenever that plan changes.
  useEffect(() => {
    if (!activeRideJourneyKey) return undefined;
    setActiveRideJourneyFocusIndex(0);
    const frame = requestAnimationFrame(() => activeRideJourneyRef.current?.scrollTo({ x: 0, animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [activeRideJourneyKey]);
  const agreedPickup = rideMapPoint(activeAskRide?.originLat, activeAskRide?.originLng);
  const agreedDestination = rideMapPoint(activeAskRide?.destinationLat, activeAskRide?.destinationLng);
  const plannedMap = plannedTripMap(agreedPickup, agreedDestination);
  const riderRoute = activeAskRideIsDriver ? null : riderMapRoute(
    liveTrip, activeRideIsDropoff, activeRidePickup,
    agreedPickup,
    activeRideDriverStart, hasActiveRideDriverLocation ? activeRideLiveDriverPoint : null
  );
  const routeOrigin = activeAskRideIsDriver
    ? (hasActiveRideDriverLocation ? activeRideLiveDriverPoint : preStartDriverPoint ?? activeRideDriverStart)
    : riderRoute?.origin;
  const mapOriginLabel = hasActiveRideDriverLocation
    ? activeDriverLocationFresh ? tr("Driver live location", "డ్రైవర్ ప్రత్యక్ష స్థానం") : tr("Last driver location", "డ్రైవర్ చివరి స్థానం")
    : activeAskRideIsDriver && preStartDriverPoint
      ? tr("Your current location", "మీ ప్రస్తుత స్థానం")
    : riderRoute?.kind === "pickup" ? tr("Your pickup", "మీ పికప్") : tr("Driver start", "డ్రైవర్ ప్రారంభ స్థలం");
  const activeRideMapDestination = activeAskRideIsDriver
    ? activeRideRemainingStops[0] || activeRidePickup
    : activeRidePickup;
  const activeMapRider = activeAskRideIsDriver
    ? activeRideActivity.find((ride) => ride.id === activeRideRemainingStops[0]?.rideId)
    : null;
  // The preview can end at the destination while navigation still targets pickup.
  // Once a trip is active, a rider must see only the operational leg for
  // their own stop. The full planned route is preview-only; showing it during
  // pickup made multi-rider trips look as if the rider should follow every
  // other passenger's stop.
  const showPlannedRoute = !liveTrip && !activeAskRideIsDriver && (!riderRoute || riderRoute.kind === "stop" ||
    (riderRoute.kind === "start" && activeRidePickup && rideMapDistanceMiles(riderRoute.origin, activeRidePickup) < 0.05));
  // Before the driver starts, preview the operational leg (driver start to
  // this rider's pickup), rather than drawing the rider's full trip and then
  // placing a car at the pickup pin.
  const mapStart = showPlannedRoute
    ? (activeRideDriverStart ?? plannedMap?.origin)
    : routeOrigin ?? plannedMap?.origin ?? activeRideMapDestination;
  const mapEnd = showPlannedRoute
    ? (activeRidePickup ?? plannedMap?.destination)
    : activeRideMapDestination ?? plannedMap?.destination ?? mapStart;
  const activeRideCanRenderMap = Boolean(activeAskRide
    && (!activeAskRide.isExpired || rideNoShowEligible(activeAskRide))
    && (!["EXPIRED", "CANCELLED", "RIDER_CANCELLED", "NO_SHOW", "DELETED", "DECLINED", "COMPLETED"].includes(activeRideStatus)
      || rideNoShowEligible(activeAskRide))
    && mapStart && mapEnd);
  // Every matched rider needs the driver-to-pickup leg, including the first
  // stop whose stopsBefore value is zero. Later riders use waitingForPickup;
  // onboard/drop-off legs are covered by liveTrip.
  const routeActive = liveTrip || activeRideStatus === "ACCEPTED";
  const routeDriverPoint = activeRideLiveDriverIsRelevant ? activeRideLiveDriverPoint : activeRideDriverStart;
  const nextRouteStop = activeRideRemainingStops[0];
  const selectedRoute = selectActiveRideRoute({
    driver: activeAskRideIsDriver,
    rideId: activeAskRide?.id || "",
    phase: activeRidePhase,
    pickup: activeRidePickup,
    destination: agreedDestination,
    nextStop: nextRouteStop
      ? {
        ...nextRouteStop,
        phase: activeRideActivity.find((ride) => ride.id === nextRouteStop.rideId)?.dispatchPhase || (nextRouteStop.isDropoff ? "DROPOFF" : "PICKUP"),
      }
      : null,
  });
  const routeRideId = selectedRoute.rideId;
  const routePhase = selectedRoute.phase;
  const routeTarget = selectedRoute.target;
  useEffect(() => {
    if (!activeAskRide || !routeRideId || !routeActive || !routeDriverPoint || !routeTarget || !activeRideCanRenderMap) {
      setActiveRideRouteCoordinates([]);
      activeRideRouteIdentityRef.current = "";
      return undefined;
    }
    const routeIdentity = `${routeRideId}:${routePhase}:${routeTarget.latitude}:${routeTarget.longitude}`;
    if (activeRideRouteResumeRef.current !== locationRefreshKey) {
      activeRideRouteResumeRef.current = locationRefreshKey;
      activeRideRouteIdentityRef.current = "";
    }
    if (activeRideRouteIdentityRef.current === routeIdentity) return undefined;
    activeRideRouteIdentityRef.current = routeIdentity;
    setActiveRideRouteCoordinates([]);
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await getActiveRideRoute({
          rideId: routeRideId,
          phase: routePhase,
          targetStop: routeTarget,
          driverLatitude: routeDriverPoint.latitude,
          driverLongitude: routeDriverPoint.longitude,
        });
        if (!cancelled && result.ok && result.coordinates?.length) setActiveRideRouteCoordinates(result.coordinates);
      } catch {
        // Keep the coordinate pins visible during a transient route-provider
        // failure. The polyline may fall back to the dashed coordinate line;
        // retaining an old polyline here could point to a different stop.
      }
    };
    void refresh();
    return () => { cancelled = true; };
  }, [activeAskRide?.id, routeRideId, routePhase, routeActive, routeDriverPoint?.latitude, routeDriverPoint?.longitude, routeTarget?.latitude, routeTarget?.longitude, activeRideCanRenderMap, locationRefreshKey]);
  const activeRidePickupWaypoints = useMemo(() => {
    // The active map ends at the current operational stop. Do not also pass
    // that same stop as a waypoint; future stops remain in the itinerary and
    // are loaded when the current stop is completed.
    return [] as Array<{ latitude: number; longitude: number; label?: string; navigationLabel?: string }>;
  }, []);
  const activeRideEtaLabel = activeDriverLocationFresh && activeRideMapDriverLocation?.etaMinutes != null && activeRideMapDriverLocation.source !== "STRAIGHT_LINE"
    ? tr(`${activeRideMapDriverLocation.etaMinutes} min`, `${activeRideMapDriverLocation.etaMinutes} నిమి.`) : "";
  const stopName = (activeRideIsDropoff ? activeAskRide?.destination : activeAskRide?.origin) || "";
  const travelStatus = tr(
    tripHeading(activeAskRideIsDriver, activeRideIsDropoff, stopName),
    tripHeading(activeAskRideIsDriver, activeRideIsDropoff, stopName, true)
  );
  const before = activeRideMapDriverLocation?.stopsBefore ?? activeAskRide?.stopsBefore;
  const onlyPickups = waitingForPickup && !activeAskRide?.mixedStops;
  const progress = !activeAskRideIsDriver && before != null && (waitingForPickup || activeRideIsDropoff) && activeRideStatus !== "ARRIVED"
    ? tr(progressLabel(before, onlyPickups), progressLabel(before, onlyPickups, true)) : "";
  const waitTime = waitingForPickup && waitingEta && waitingEta.id === activeAskRide?.id && waitingEta.expires > Date.now()
    ? tr(`${waitingEta.minutes} min`, `${waitingEta.minutes} నిమి.`) : "";
  const awaitingStart = riderStartNotice(activeRideStatus, activeAskRideIsDriver, activeRidePhase, activeAskRide?.stopsBefore);
  const startHint = awaitingStart && !(activeAskRide && rideNoShowEligible(activeAskRide))
    ? tr("We’ll notify you when your driver is on the way.", "డ్రైవర్ బయలుదేరగానే మీకు తెలియజేస్తాం.")
    : "";
  const activeRideStatusText = activeAskRide && rideNoShowEligible(activeAskRide)
    ? tr("Driver didn’t arrive", "డ్రైవర్ రాలేదు")
    : awaitingStart
    ? tr("Your driver hasn’t started yet", "డ్రైవర్ ఇంకా బయలుదేరలేదు")
    : waitingForPickup ? [progress, waitTime].filter(Boolean).join(" · ")
    : activeRideStatus === "ARRIVED"
    ? activeRideIsDropoff ? tr("You reached the destination", "గమ్యానికి చేరుకున్నారు")
      : activeAskRideIsDriver ? tr("You have arrived", "పికప్‌కు చేరుకున్నారు") : tr("Driver has arrived", "డ్రైవర్ వచ్చారు")
    : activeRideStatus === "IN_PROGRESS" && progress ? ((activeRideMapDriverLocation?.pickingUp ?? activeAskRide?.pickingUp)
      ? tr("Picking up another rider", "మరో ప్రయాణికుడిని ఎక్కించుకుంటున్నారు") : progress)
    : activeRideStatus === "IN_PROGRESS" ? tr("Ride in progress", "ప్రయాణం కొనసాగుతోంది")
    : activeRideStatus === "EN_ROUTE" ? travelStatus : tr("Ride confirmed", "ప్రయాణం ఖరారైంది");
  const distanceKm = Math.max(0.1, Number(activeRideMapDriverLocation?.distanceMiles || 0) * 1.609);
  const distance = distanceKm.toFixed(distanceKm < 10 ? 1 : 0);
  const activeRideDistanceText = activeDriverLocationFresh && activeRideMapDriverLocation?.distanceMiles != null
    ? tr(`${distance} km away`, `${distance} కి.మీ. దూరంలో`) : "";
  const age = Math.floor(Number(activeRideMapDriverLocation?.ageSeconds || 0) / 60);
  const activeRideMapStatus = awaitingStart || waitingForPickup ? activeRideStatusText : !liveTrip
    ? tr("Confirmed · Route preview", "ఖరారైంది · ప్రయాణ మార్గం")
    : activeRideStatus === "ARRIVED" ? activeRideStatusText
    : activeDriverLocationFresh
      ? [activeRideStatusText, activeRideEtaLabel, activeRideDistanceText].filter(Boolean).join(" · ")
      : hasActiveRideDriverLocation && age < 1 ? tr("Last known location", "చివరి లొకేషన్")
      : hasActiveRideDriverLocation ? tr(`Last shared ${age} min ago`, `చివరి సమాచారం ${age} నిమిషాల క్రితం`)
      : tr("Waiting for driver GPS", "డ్రైవర్ లొకేషన్ కోసం వేచి చూస్తున్నాం");
  const activeRideRouteLabel = activeAskRide
    ? `${shortRideLocation(activeAskRide.origin || "Pickup")} → ${shortRideLocation(activeAskRide.destination || "Destination")}`
    : "";
  const driverGroup = activeAskRideIsDriver && activeAskRide?.matchedRideId
    ? rideActivityRows.filter(r => r.activityRole === "DRIVER_NOTIFICATION" && r.matchedRideId === activeAskRide.matchedRideId
      && ["EN_ROUTE", "ARRIVED", "ACCEPTED", "IN_PROGRESS", "COMPLETED"].includes(r.dispatchStatus || "")) : [];
  const finishedStops = driverGroup.filter(r => r.dispatchStatus === "COMPLETED").length;
  const boarded = driverGroup.filter(r => r.dispatchStatus === "IN_PROGRESS").length;
  const activeDriverPickupLabel = activeAskRideIsDriver && activeRideIsDropoff
    ? `${tr("Destination", "గమ్యం")} ${driverGroup.length > 1 ? `${finishedStops + 1}/${driverGroup.length}` : "1"}`
    : activeAskRideIsDriver && activeDriverPickup
    ? `${tr("Pickup", "పికప్")} ${driverGroup.length ? `${boarded + 1}/${driverGroup.length}` : `${activeDriverPickup.order}/${driverPickupSequence.length}`}${!activeRideEtaLabel && activeDriverPickup.etaMinutes ? ` · ${activeDriverPickup.etaMinutes} ${tr("min", "నిమి.")}` : ""}`
    : "";
  // After the driver confirms pickup N, the next primary action is not a
  // generic "start trip". It advances the pickup loop to N + 1. Keeping this
  // explicit prevents the driver from having to remember which rider is next.
  const nextDriverPickup = useMemo(() => {
    if (!activeAskRideIsDriver || !activeDriverPickup) return null;
    return driverPickupSequence
      .filter((pickup) => pickup.order > activeDriverPickup.order)
      .sort((a, b) => a.order - b.order)[0] || null;
  }, [activeAskRideIsDriver, activeDriverPickup, driverPickupSequence]);
  const startFromArrivalLabel = nextDriverPickup
    ? tr(`Start to pickup ${nextDriverPickup.order}`, `పికప్ ${nextDriverPickup.order}కు బయలుదేరండి`)
    : tr("Start to destination 1", "గమ్యం 1కి బయలుదేరండి");
  const openActiveRideMap = () => {
    if (!activeRideMapDestination) { onOpenRides("activity", activeAskRide?.id); return; }
    // Always navigate to the stored coordinate. Passing a display label to
    // Apple/Google Maps lets their geocoder reinterpret it and can send the
    // driver to a different place than the agreed pickup.
    const pointText = (point: { latitude: number; longitude: number; navigationLabel?: string }) => `${point.latitude},${point.longitude}`;
    // Google Maps accepts a full waypoint route on iOS and Android. This is
    // intentionally a universal link: with Google Maps installed it opens the
    // native app; otherwise it opens a usable directions page. Apple Maps only
    // accepts a single intermediate stop, which would silently omit riders 2+.
    if (activeAskRideIsDriver) {
      const waypointText = activeRidePickupWaypoints.map(pointText).join("|");
      // This link is opened on the driver's phone. Deliberately omit `origin`
      // in every case so Google Maps starts from that phone's actual current
      // location. A stored/share coordinate is rendered as "Dropped pin" and
      // may be stale; it remains useful only for the in-app snapshot/ETA.
      const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pointText(activeRideMapDestination))}&travelmode=driving${waypointText ? `&waypoints=${encodeURIComponent(waypointText)}` : ""}`;
      void Linking.openURL(url).catch(() => onOpenRides("activity", activeAskRide?.id));
      return;
    }
    // After boarding, route to the rider's destination even when the
    // driver's phone is reporting from inside the same vehicle.
    const destination = !activeRideIsDropoff && activeRideStatus === "EN_ROUTE" && activeDriverLocationFresh
      ? activeRideLiveDriverPoint || activeRideMapDestination : activeRideMapDestination;
    const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pointText(destination))}&travelmode=driving`;
    void Linking.openURL(url).catch(() => onOpenRides("activity", activeAskRide?.id));
  };
  const openNextPickupRoute = (nextRide?: RidePost) => {
    if (!activeAskRideIsDriver) {
      openActiveRideMap();
      return;
    }
    const pointText = (point: { latitude: number; longitude: number; navigationLabel?: string }) => `${point.latitude},${point.longitude}`;
    // Start from the driver's current/shared point and include every future
    // agreed stop. Completed stops are excluded, so Maps never routes the
    // driver backwards to a rider who is already onboard or dropped off.
    const nextIsDropoff = String(nextRide?.dispatchPhase || "").toUpperCase() === "DROPOFF";
    const freshPoint = nextRide ? rideMapPoint(
      nextIsDropoff ? nextRide.destinationLat : nextRide.originLat,
      nextIsDropoff ? nextRide.destinationLng : nextRide.originLng,
    ) : null;
    const freshNextStop = freshPoint && nextRide ? {
      ...freshPoint,
      navigationLabel: nextIsDropoff ? nextRide.destination || "Destination" : nextRide.origin || "Pickup",
    } : null;
    const futureStops = activeRideRemainingStops.filter(stop =>
      !(stop.rideId === activeAskRide?.id && stop.isDropoff === (activeAskRide?.dispatchPhase === "DROPOFF")) &&
      !(stop.rideId === nextRide?.id && stop.isDropoff === nextIsDropoff));
    const plannedStops = freshNextStop ? [freshNextStop, ...futureStops] : futureStops;
    const destination = plannedStops[plannedStops.length - 1] || activeRideRouteEnd;
    if (!destination) {
      openActiveRideMap();
      return;
    }
    const waypointText = plannedStops.slice(0, -1).map(pointText).join("|");
    // External navigation always starts from the driver's device location.
    // Do not pass a saved coordinate as `origin`: Maps labels that as a
    // dropped pin instead of using the driver's live current position.
    const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pointText(destination))}&travelmode=driving${waypointText ? `&waypoints=${encodeURIComponent(waypointText)}` : ""}`;
    void Linking.openURL(url).catch(() => openActiveRideMap());
  };
  const reportMissingDriver = async (ride: RidePost) => {
    if (driverTripActionBusy) return;
    setDriverTripActionBusy(true);
    try {
      await respondToRideDispatch(ride.id, "RIDER_NO_SHOW", { reason: "Driver did not arrive" });
      setRideActivityRows(rows => rows.filter(row => row.id !== ride.id));
      Alert.alert(tr("Driver didn’t arrive", "డ్రైవర్ రాలేదు"), tr("Your report was recorded. This ride has ended and was moved to Past activity.", "మీ రిపోర్ట్ నమోదైంది. ఈ రైడ్ ముగిసి గత రైడ్స్‌లోకి మార్చబడింది."));
    } catch (error) {
      Alert.alert(tr("Could not report missed pickup", "రిపోర్ట్ చేయలేకపోయాం"), error instanceof Error ? error.message : tr("Please try again.", "మళ్లీ ప్రయత్నించండి."));
    } finally {
      setDriverTripActionBusy(false);
    }
  };
  const confirmMissingDriver = (ride: RidePost) => {
    const te = language === "te";
    Alert.alert(
      te ? "డ్రైవర్ రాలేదా?" : "Driver didn’t arrive?",
      te ? "పికప్ దగ్గర మీరు వేచి ఉన్నా డ్రైవర్ రాకపోతేనే రిపోర్ట్ చేయండి. ఈ రైడ్ ముగుస్తుంది. ఇది డ్రైవర్ రికార్డులో నమోదవుతుంది."
        : "Only report if you waited at the pickup point and the driver didn’t arrive. This ends your ride and records a missed pickup against the driver.",
      [
        { text: te ? "ఇంకాస్త వేచి చూస్తాను" : "Keep waiting", style: "cancel" },
        { text: te ? "రిపోర్ట్ చేయండి" : "Report no-show", style: "destructive", onPress: () => void reportMissingDriver(ride) },
      ],
    );
  };
  const cancelActiveAskRide = () => {
    if (!activeAskRide || !canCancelPickup(activeAskRide)) return;
    Alert.alert("Cancel ride?", cancellationWarning(activeAskRide), [
      { text: "Keep ride", style: "cancel" },
      {
        text: "Cancel ride", style: "destructive", onPress: () => {
          void (async () => {
            try {
              setDriverTripActionBusy(true);
              const updated = await respondToRideDispatch(activeAskRide.id, activeAskRideIsDriver ? "CANCELLED" : "RIDER_CANCELLED");
              if (activeAskRideIsDriver) await stopActiveRideLocationSharing(activeAskRide.id);
              setRideActivityRows((current) => current.map((ride) => ride.id === activeAskRide.id ? { ...ride, ...updated } : ride));
            } catch (error) {
              Alert.alert("Could not cancel ride", error instanceof Error ? error.message : "Please try again.");
            } finally {
              setDriverTripActionBusy(false);
            }
          })();
        }
      },
    ]);
  };
  const explainBackgroundLocationSetupWithCooldown = async (rideId: string) => {
    const promptKey = `${BACKGROUND_LOCATION_SETUP_PROMPT_KEY}.${rideId}`;
    if (await AsyncStorage.getItem(promptKey).catch(() => null)) return;
    await AsyncStorage.setItem(promptKey, String(Date.now())).catch(() => undefined);
    Alert.alert(
      "Allow Always Location",
      "For reliable live trip sharing when your phone is locked or you switch apps, set FairFares location to Always in Settings. Foreground sharing will continue for this ride.",
      [
        { text: "Not now", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings().catch(() => undefined) },
      ],
    );
  };

  const beginActiveRideLocationSharing = async (rideId: string) => {
    const permission = await requestActiveTripLocationPermission();
    if (!permission.foreground) return;
    if (!permission.notifications) void explainAndroidNotificationSetup(rideId);

    refreshPermission(version => version + 1);
    // A last-known position makes the rider's map useful immediately. A fresh
    // GPS reading is deliberately requested afterwards, so acquiring a precise
    // fix never makes "Start to pickup" feel stuck.
    try {
      const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 30000, requiredAccuracy: 100 });
      if (lastKnown) {
        await updateRideDriverLocation(rideId, lastKnown.coords.latitude, lastKnown.coords.longitude, lastKnown.timestamp);
      }
    } catch {
      // The background task or fresh reading below can still provide a point.
    }

    try {
      const sharing = permission.background
        ? await startActiveRideLocationSharing(rideId)
        : { backgroundAvailable: false };
      if (!sharing.backgroundAvailable) {
        void explainBackgroundLocationSetupWithCooldown(rideId);
      }
    } catch {
      // Foreground sharing continues below; the one-time setup explanation
      // tells the driver how to enable reliable sharing outside the app.
      void explainBackgroundLocationSetupWithCooldown(rideId);
    }

    void Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
      .then((position) => updateRideDriverLocation(rideId, position.coords.latitude, position.coords.longitude, position.timestamp))
      .catch(() => undefined);
  };

  const updateDriverAskTrip = async (
    action: "EN_ROUTE" | "ARRIVED" | "START_RIDE" | "COMPLETED" | "DRIVER_NO_SHOW",
    pickupPin = "",
    options?: { openRouteMap?: boolean },
  ) => {
    if (!activeAskRide || !activeAskRideIsDriver) return false;
    setDriverTripActionBusy(true);
    try {
      if (action === "DRIVER_NO_SHOW") {
        // The arrival push can reach the driver before the Activity refresh
        // does. Re-read the dispatch so this action is never sent with an
        // older ACCEPTED/EN_ROUTE snapshot.
        const refreshed = (await getRideActivitySummary(20, 0)).rides;
        const latest = refreshed.find((ride) => ride.id === activeAskRide.id);
        if (latest) {
          setRideActivityRows(refreshed);
          const latestStatus = String(latest.dispatchStatus || latest.status || "").toUpperCase();
          if (latestStatus !== "ARRIVED") {
            Alert.alert(tr("Arrival not recorded yet", "చేరుకున్నట్లు ఇంకా నమోదు కాలేదు"), tr("Wait until the rider sees your arrival, then try again.", "ప్రయాణికుడికి మీ చేరుకున్న సమాచారం కనిపించిన తర్వాత మళ్లీ ప్రయత్నించండి."));
            return false;
          }
        }
      }
      const updated = await respondToRideDispatch(activeAskRide.id, action, pickupPin ? { pickupPin } : {});
      if (action === "EN_ROUTE") {
        // Do not block the status transition on iOS/Android GPS startup.
        // Riders are informed right away; sharing continues to initialize.
        void beginActiveRideLocationSharing(updated.id).catch(() => Alert.alert("Location sharing paused", "Check your location permissions."));
      }
      if (action === "DRIVER_NO_SHOW") await stopActiveRideLocationSharing(updated.id);
      setRideActivityRows((current) => current.map((ride) => ride.id === activeAskRide.id ? { ...ride, ...updated } : ride));
      if (action === "DRIVER_NO_SHOW") {
        // The server promotes the next accepted stop atomically with this
        // no-show. Refresh immediately so the driver sees the next pickup
        // exactly as they do after a valid PIN handoff, without waiting for
        // the background activity poll.
        const refreshedRides = (await getRideActivitySummary(20, 0)).rides;
        setRideActivityRows(refreshedRides);
        const nextActive = refreshedRides.find((ride) =>
          ride.activityRole === "DRIVER_NOTIFICATION"
          && String(ride.dispatchStatus || ride.status || "").toUpperCase() === "EN_ROUTE"
          && (!activeAskRide.matchedRideId || ride.matchedRideId === activeAskRide.matchedRideId)
        );
        if (nextActive) {
          // DRIVER_NO_SHOW stops the previous dispatch's watcher. Restart it
          // for the promoted rider so their map, heading, and ETA continue
          // updating without requiring another manual Start action.
          void beginActiveRideLocationSharing(nextActive.id).catch(() =>
            Alert.alert("Location sharing paused", "Check your location permissions."),
          );
        }
        return refreshedRides;
      }
      if (action === "EN_ROUTE" && options?.openRouteMap) {
        setTimeout(openActiveRideMap, 150);
      }
      // The arrival sheet is a pickup handoff (PIN/call/message). A drop-off
      // is confirmed in the compact card instead; it must not show a pickup
      // PIN or obscure the destination flow.
      if (action === "START_RIDE") {
        // START_RIDE may atomically promote the next confirmed passenger to
        // EN_ROUTE. Read through the invalidated activity cache now so pickup
        // 2 is visible immediately instead of waiting for a screen refresh.
        const refreshedRides = (await getRideActivitySummary(20, 0)).rides;
        setRideActivityRows(refreshedRides);
        return refreshedRides;
      }
      return updated;
    } catch (error) {
      // Arrival can race with the activity poll or a second tap: the first
      // request may already have committed ARRIVED while this request sees a
      // stale local EN_ROUTE snapshot. Treat the committed state as success
      // and refresh the rider's PIN instead of showing a false fatal error.
      if (action === "ARRIVED") {
        try {
          const refreshedRides = (await getRideActivitySummary(20, 0)).rides;
          const arrived = refreshedRides.find((ride) =>
            ride.id === activeAskRide?.id
            && String(ride.dispatchStatus || ride.status || "").toUpperCase() === "ARRIVED"
          );
          if (arrived) {
            setRideActivityRows(refreshedRides);
            return arrived;
          }
        } catch {
          // Fall through to the original error when the authoritative refresh
          // is also unavailable.
        }
      }
      Alert.alert("Trip update failed", error instanceof Error ? error.message : "Please try again.");
      return false;
    } finally {
      setDriverTripActionBusy(false);
    }
  };

  const startArrivalHandoff = async () => {
    if (!driverArrivalDecisionRequired || driverTripActionBusy || driverPinEntry.length !== 4) return;
    const started = await updateDriverAskTrip("START_RIDE", driverPinEntry);
    if (started) {
      const nextActive = Array.isArray(started)
        ? started.find((ride) => ride.matchedRideId === activeAskRide?.matchedRideId && ride.activityRole === "DRIVER_NOTIFICATION" && String(ride.dispatchStatus || ride.status || "").toUpperCase() === "EN_ROUTE")
        : undefined;
      openNextPickupRoute(nextActive);
    }
  };

  // Destination stops use the same handoff as pickup stops: complete the
  // current stop, resolve the next fixed destination, then open Maps there.
  const completeDropoffHandoff = async () => {
    const completed = await updateDriverAskTrip("COMPLETED");
    if (!completed) return;
    try {
      const refreshedRides = (await getRideActivitySummary(20, 0)).rides;
      setRideActivityRows(refreshedRides);
      const nextActive = refreshedRides.find((ride) => activeAskRide?.matchedRideId && ride.matchedRideId === activeAskRide.matchedRideId && ride.activityRole === "DRIVER_NOTIFICATION" && String(ride.dispatchStatus || ride.status || "").toUpperCase() === "EN_ROUTE");
      if (nextActive) {
        void beginActiveRideLocationSharing(nextActive.id).catch(() => Alert.alert("Location sharing paused", "Check location permissions."));
        openNextPickupRoute(nextActive);
      } else {
        await stopActiveRideLocationSharing();
      }
    } catch {
      // The completed stop is already persisted. The driver can reopen the
      // Activity page if a temporary refresh fails.
    }
  };

  const confirmStartPickup = async () => {
    if (!activeAskRide || !activeAskRideIsDriver || driverTripActionBusy) return;
    if (!(await ensureActiveTripLocationReady())) return;
    Alert.alert(
      tr("Start pickup?", "పికప్‌కు బయలుదేరాలా?"),
      tr(`You’ll get directions to ${activeDriverPickup?.riderName || "rider 1"}. Your rider will be notified and live location sharing will begin.`, "పికప్‌కు దారి చూపిస్తాం. ప్రయాణికుడికి సమాచారం పంపి మీ లైవ్ లొకేషన్ పంచుకుంటాం."),
      [
        { text: tr("Not now", "ఇప్పుడు వద్దు"), style: "cancel" },
        { text: tr("Start & open map", "మ్యాప్ తెరిచి బయలుదేరండి"), onPress: () => void updateDriverAskTrip("EN_ROUTE", "", { openRouteMap: true }) },
      ],
    );
  };

  return <View style={styles.screen}>
    {expandedReactionTarget && !detail ? <Pressable style={styles.reactionDismissLayer} onPress={() => { reactionLongPressTarget.current = ""; setExpandedReactionTarget(""); }} accessibilityLabel="Close reactions" /> : null}
    <Animated.FlatList
      data={loading ? [] : feedRows}
      keyExtractor={(item) => item.key}
      renderItem={renderFeedRow}
      ItemSeparatorComponent={() => <View style={styles.feedRowSeparator} />}
      initialNumToRender={Platform.OS === "android" ? 6 : 7}
      maxToRenderPerBatch={Platform.OS === "android" ? 4 : 6}
      windowSize={Platform.OS === "android" ? 9 : 8}
      updateCellsBatchingPeriod={Platform.OS === "android" ? 28 : 32}
      removeClippedSubviews={Platform.OS === "android"}
      onViewableItemsChanged={onFeedViewableItemsChanged}
      viewabilityConfig={feedVideoViewabilityConfig}
      contentContainerStyle={[styles.content, isLight && styles.contentLight, { maxWidth: layout.contentMaxWidth, paddingTop: safeAreaInsets.top + 12, paddingBottom: layout.navClearance }]}
      bounces={false}
      alwaysBounceVertical={false}
      scrollEventThrottle={16}
      onScroll={(event) => handleFeedScroll(event.nativeEvent.contentOffset.y)}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={theme.colors.brand} progressViewOffset={Platform.OS === "android" ? safeAreaInsets.top + 92 : 0} onRefresh={() => { setRefreshing(true); setActionNoticeRefreshKey((current) => current + 1); void load(true); }} />}
      ListHeaderComponent={<>
      <View style={styles.heroPosterFrame} accessibilityLabel="Ask Community">
        <Animated.View style={[styles.askLogoSlot, {
          opacity: heroEntrance.interpolate({ inputRange: [0, 0.45, 1], outputRange: [0.25, 0.9, 1] }),
          transform: [{ translateY: heroEntrance.interpolate({ inputRange: [0, 1], outputRange: [64, 0] }) }],
        }]}>
          <Image source={communityHeroPoster} style={styles.heroPoster} resizeMode="contain" />
        </Animated.View>
      </View>
      <View style={[styles.quickComposer, isLight && styles.quickComposerLight]}>
        <UserAvatar photoUrl={user?.profilePhotoUrl} style={styles.composerAvatar} imageStyle={styles.composerAvatarImage} fallback={<Text style={styles.avatarInitials}>{initials(user?.name || "FairFares")}</Text>} />
        <TactilePressable style={[styles.composerPrompt, isLight && styles.composerPromptLight]} onPress={openComposer} accessibilityRole="button" accessibilityLabel={t("writeSomething")}><Text style={[styles.composerPromptText, isLight && styles.textSecondaryLight]}>{t("writeSomething")}</Text></TactilePressable>
        <TactilePressable style={styles.composerAsk} onPress={openComposer} pressScale={0.94} accessibilityRole="button" accessibilityLabel={t("ask")}><Text style={styles.composerAskText}>＋ {t("ask")}</Text></TactilePressable>
      </View>
      <View style={styles.topicGrid}>
        {([
          { key: "housing", hint: "askOrShare", icon: require("../../assets/ask-topics/fairfares-housing.png"), open: () => onOpenHousing() },
          { key: "carpool", hint: "findOrOffer", icon: require("../../assets/ask-topics/fairfares-carpool.png"), open: () => onOpenRides() },
          { key: "carRental", hint: "findCar", icon: require("../../assets/ask-topics/fairfares-car-rental.png"), open: onOpenRentalCars },
        ] as const).map(({ key, hint, icon, open }) => (
          <TactilePressable key={key} accessibilityRole="button"
            accessibilityLabel={`${t(key)}. ${t(hint)}`}
            pressScale={0.94} style={[styles.topicCard, styles.topicCardHorizontal, isLight ? styles.topicCardLight : styles.topicCardDark]}
            onPress={open}>
            <View style={[styles.topicInlineLabel, styles.topicInlineLabelHorizontal]}>
              <Image source={icon} style={{ width: topicIconSize, height: topicIconSize }} resizeMode="contain" accessible={false} />
              <Text style={[styles.topicTitle, styles.topicTitleHorizontal, { fontSize: topicLabelSize }]} numberOfLines={1} adjustsFontSizeToFit>{t(key)}</Text>
            </View>
          </TactilePressable>
        ))}
      </View>
      <View style={[styles.feedControls, styles.feedControlsCompact, isLight && styles.feedControlsLight]}><TouchableOpacity style={[styles.feedLocationButton, styles.feedLocationButtonCompact]} onPress={() => { setCityDraft(groupSuggestionCity); setCityPickerOpen(true); }} accessibilityRole="button" accessibilityLabel={groupSuggestionCity ? t("changeFeedCity", { city: groupSuggestionCity }) : t("useCurrentLocation")}><View><Text style={[styles.relevanceTitle, styles.relevanceTitleCompact, isLight && styles.textPrimaryLight]}>{groupSuggestionCity ? groupSuggestionCity.split(",", 1)[0] : t("chooseLocation")} <Text style={styles.cityChevron}>⌄</Text></Text><Text style={[styles.relevanceSubtitle, isLight && styles.textSecondaryLight]}>{category !== "ALL" ? categoryLabels[category] : locationResolving && !groupSuggestionCity ? t("findingCurrentCity") : groupSuggestionCity ? t("localPosts") : t("useCurrentLocation")}</Text></View></TouchableOpacity><TouchableOpacity style={[styles.languageQuickToggle, isLight && styles.languageQuickToggleLight]} onPress={() => setLanguage(language === "en" ? "te" : "en")} accessibilityRole="button" accessibilityLabel={language === "en" ? t("switchToTelugu") : t("switchToEnglish")}><Text style={styles.languageQuickToggleText}>{language === "en" ? "తె" : "EN"}</Text></TouchableOpacity></View>
      {activeAskRide ? <View style={styles.activeRideAskCompact} accessibilityLabel={[activeRideStatusText, startHint].filter(Boolean).join(". ")}>
        {liveTrip && <TripSafety rideId={activeAskRide.id} />}
        {activeRideCanRenderMap ? <View style={styles.activeRideAskMapShell}><TouchableOpacity style={styles.activeRideAskMap} onPress={openActiveRideMap} activeOpacity={0.9} accessibilityRole="button" accessibilityLabel={tr("Open route in Maps", "మ్యాప్‌లో దారి చూడండి")} accessibilityHint={startHint || undefined}>
          <EmbeddedRideMap key={`active-ride-map:${activeAskRide.id}:${showPlannedRoute}:${activeAskRide.dispatchPhase}:${activeRidePickupWaypoints.length}:${activeAskRideIsDriver ? "driver" : "rider"}`} origin={mapStart!} destination={mapEnd!} preview={!hasActiveRideDriverLocation}
            routeCoordinates={activeRideRouteCoordinates}
            originLabel={showPlannedRoute
              ? (activeRideDriverStart ? tr("Driver start", "డ్రైవర్ ప్రారంభ స్థలం") : tr("Pickup", "పికప్"))
              : !routeOrigin ? tr("Pickup", "పికప్") : mapOriginLabel}
            destinationLabel={showPlannedRoute
              ? tr("Your pickup", "మీ పికప్")
              : activeAskRideIsDriver
                ? (activeRideRemainingStops[0]?.label || tr("Route destination", "గమ్యం"))
                : activeRideIsDropoff ? tr("Your destination", "మీ గమ్యం") : tr("Your pickup", "మీ పికప్")}
            originPhotoUrl={!activeAskRideIsDriver && !showPlannedRoute ? activeAskRide.ownerPhotoUrl : undefined}
            destinationPhotoUrl={activeAskRideIsDriver ? activeMapRider?.ownerPhotoUrl : undefined}
            // Before live GPS starts, or during a temporary GPS gap, keep the
            // car marker at the driver's saved start point. Once GPS arrives
            // it moves to the live coordinate. Never use the rider's pickup
            // pin as the car fallback.
            originMarker={activeAskRideIsDriver || hasActiveRideDriverLocation || (!activeRideIsDropoff && Boolean(activeRideDriverStart)) ? "driver" : "pin"}
            // The rider's agreed pickup must remain a fixed pin. The driver's
            // live car is a separate origin marker; never replace the pickup
            // pin with the rider/device marker when live GPS is available.
            destinationMarker="pin"
            waypoints={activeRidePickupWaypoints} tight interactive={false} headingUp={activeAskRideIsDriver && routeActive} />
          <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,.72)", "rgba(0,0,0,.20)", "rgba(0,0,0,0)"]} style={styles.activeRideAskMapTopFade} />
          <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0)", "rgba(0,0,0,.18)", "rgba(0,0,0,.78)"]} style={styles.activeRideAskMapBottomFade} />
          <View pointerEvents="box-none" style={styles.activeRideMapHeader}>
            {activeAskRideIsDriver && activeRideStatus === "ARRIVED" && !activeRideIsDropoff && riderNoShowEligible(activeAskRide) ? (
              <TouchableOpacity style={styles.activeRideAskMapStatus} onPress={() => {
                if (riderNoShowEligible(activeAskRide)) void updateDriverAskTrip("DRIVER_NO_SHOW");
                else Alert.alert(tr("Not yet", "ఇంకా కాదు"), tr("You can report a rider no-show 10 minutes after marking arrived.", "చేరుకున్నట్లు గుర్తించిన 10 నిమిషాల తర్వాత ప్రయాణికుడు రాలేదని రిపోర్ట్ చేయవచ్చు."));
              }} accessibilityRole="button" accessibilityLabel={tr("Rider didn’t arrive", "ప్రయాణికుడు రాలేదు")}>
                <Text style={styles.activeRideAskMapStatusText} numberOfLines={2}>{tr("Rider didn’t arrive", "ప్రయాణికుడు రాలేదు")}</Text>
              </TouchableOpacity>
            ) : rideNoShowEligible(activeAskRide) ? (
              <TouchableOpacity style={styles.activeRideAskMapStatus} onPress={() => confirmMissingDriver(activeAskRide)} accessibilityRole="button" accessibilityLabel={tr("Driver didn’t arrive", "డ్రైవర్ రాలేదు")}>
                <Text style={styles.activeRideAskMapStatusText} numberOfLines={2}>{activeRideMapStatus}</Text>
              </TouchableOpacity>
            ) : (
              <View pointerEvents="none" style={styles.activeRideAskMapStatus}>
                <Text style={styles.activeRideAskMapStatusText} numberOfLines={2}>{activeRideMapStatus}</Text>
                {startHint ? <Text style={styles.riderMapStartHint}>{startHint}</Text> : null}
              </View>
            )}
            <View style={styles.activeRideAskMapOpen}>
              <Text style={styles.activeRideAskOpenMaps} numberOfLines={1} adjustsFontSizeToFit>{tr("Open route map ↗", "మ్యాప్ తెరవండి ↗")}</Text>
            </View>
          </View>
          {activeRideStatus === "ARRIVED" && !activeAskRideIsDriver && activeRidePhase === "PICKUP" && activeAskRide.pickupPin ? <View pointerEvents="none" style={styles.activeRideAskPickupPin}><Text style={styles.activeRideAskPickupPinLabel}>{tr("PICKUP PIN", "పికప్ పిన్")}</Text><Text style={styles.activeRideAskPickupPinValue}>{activeAskRide.pickupPin}</Text></View> : null}
          {!activeAskRideIsDriver && !['COMPLETED', 'CANCELLED', 'RIDER_CANCELLED', 'NO_SHOW', 'EXPIRED'].includes(activeRideStatus) ? <View pointerEvents="none" style={styles.activeRideAskDriverBadge}>
            <UserAvatar
              photoUrl={activeAskRideIsDriver ? user?.profilePhotoUrl : activeAskRide.ownerPhotoUrl}
              style={styles.activeRideAskDriverAvatar}
              imageStyle={styles.activeRideAskDriverAvatarImage}
              fallback={<Text style={styles.activeRideAskDriverInitials}>{avatarInitials(activeAskRideIsDriver ? user?.name || "You" : activeAskRide.acceptedDriverName || activeAskRide.ownerName || "Driver", activeAskRideIsDriver ? "Y" : "D")}</Text>}
            />
            <View style={styles.activeRideAskPlate}>
              <View style={[styles.activeRideAskPlateBolt, styles.activeRideAskPlateBoltLeft]} />
              <View style={[styles.activeRideAskPlateBolt, styles.activeRideAskPlateBoltRight]} />
              <Text style={styles.activeRideAskPlateLabel}>{activeAskRideIsDriver ? "RIDER" : activeAskRide.acceptedVehicleState || "VEHICLE"}</Text>
              <View style={styles.activeRideAskPlateRule} />
              <Text style={styles.activeRideAskPlateText} numberOfLines={1}>{activeAskRideIsDriver ? activeAskRide.ownerName || "Your rider" : activeAskRide.acceptedVehiclePlate || activeAskRide.acceptedVehicleNumber || "Not listed"}</Text>
            </View>
          </View> : null}
          <View pointerEvents="none" style={[styles.activeRideAskMapMetaRow, activeAskRideIsDriver && styles.driverMapStop]}>
            <View style={activeAskRideIsDriver ? styles.driverMapStopBadge : styles.riderMapRoute}>
              <Text style={styles.activeRideAskDistance} numberOfLines={1} adjustsFontSizeToFit>{activeDriverPickupLabel || (progress && activeRideIsDropoff && stopName.trim()
                ? [shortRideLocation(stopName), progress !== activeRideStatusText ? progress : ""].filter(Boolean).join(" · ")
                : liveTrip && !activeRideIsDropoff && stopName.trim()
                ? tr(`Pickup · ${shortRideLocation(stopName)}`, `పికప్ · ${shortRideLocation(stopName)}`) : activeRideRouteLabel)}</Text>
            </View>
          </View>
        </TouchableOpacity></View> : <View style={styles.activeRideSummary}>
          <View style={styles.activeRideSummaryCopy}>
            <Text style={styles.activeRideSummaryTitle}>{activeRideStatusText}</Text>
            {startHint ? <Text style={styles.activeRideSummaryText}>{startHint}</Text> : null}
            {activeDriverPickupLabel ? <Text style={styles.activeRideSummaryTitle}>{activeDriverPickupLabel}</Text> : null}
            <Text style={styles.activeRideSummaryText}>{activeRideRouteLabel}</Text>
            {!activeAskRideIsDriver && activeRideStatus === "ARRIVED" && !activeRideIsDropoff && activeAskRide.pickupPin
              ? <Text style={styles.activeRideSummaryTitle}>Pickup PIN · {activeAskRide.pickupPin}</Text> : null}
          </View>
          {activeRideStatus !== "EXPIRED" && !activeAskRide.isExpired && !rideHasPassedPickup(activeAskRide)
            ? <TouchableOpacity onPress={openActiveRideMap} accessibilityRole="button" accessibilityLabel={tr("Open pickup directions", "పికప్‌కు దారి చూడండి")}><Text style={styles.activeRideSummaryAction}>{activeRideIsDropoff ? tr("Open destination ↗", "గమ్యం తెరవండి ↗") : tr("Open pickup ↗", "పికప్ తెరవండి ↗")}</Text></TouchableOpacity>
            : null}
        </View>}
        {!(activeAskRideIsDriver && activeRideJourneyStops.length) ? <View style={styles.activeRideAskActions}>
          {activeAskRideIsDriver && activeRideStatus === "ACCEPTED" ? <TouchableOpacity style={styles.activeRideAskAction} onPress={confirmStartPickup} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideAskActionText}>{driverTripActionBusy ? tr("Starting…", "ప్రారంభమవుతోంది…") : tr("Start to pickup", "పికప్‌కు బయలుదేరండి")}</Text></TouchableOpacity> : null}
          {activeAskRideIsDriver && activeRideStatus === "EN_ROUTE" ? <TouchableOpacity style={styles.activeRideAskAction} onPress={() => void updateDriverAskTrip(activeRideIsDropoff ? "COMPLETED" : "ARRIVED")} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideAskActionText}>{driverTripActionBusy ? tr("Updating…", "మారుస్తున్నాం…") : activeRideIsDropoff ? tr("Complete drop-off", "ప్రయాణం ముగించండి") : tr("I've arrived", "చేరుకున్నాను")}</Text></TouchableOpacity> : null}
          {activeAskRideIsDriver && activeRideStatus === "ARRIVED" ? <TouchableOpacity style={styles.activeRideAskAction} onPress={() => {
            if (activeRideIsDropoff) {
              Alert.alert(tr("Complete drop-off?", "ప్రయాణం ముగించాలా?"), tr("Confirm this rider has safely reached the agreed destination.", "ప్రయాణికుడు గమ్యానికి సురక్షితంగా చేరుకున్నారని నిర్ధారించండి."), [
                { text: tr("Not yet", "ఇంకా లేదు"), style: "cancel" },
                { text: tr("Complete & open next destination", "ముగించి తదుపరి గమ్యాన్ని తెరవండి"), onPress: () => void completeDropoffHandoff() },
              ]);
            } else {
              void startArrivalHandoff();
            }
          }} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideAskActionText}>{driverTripActionBusy ? tr("Updating…", "మారుస్తున్నాం…") : activeRideIsDropoff ? tr("Complete drop-off", "ప్రయాణం ముగించండి") : startFromArrivalLabel}</Text></TouchableOpacity> : null}
          {activeAskRideIsDriver && activeRideStatus === "ARRIVED" && !activeRideIsDropoff && riderNoShowEligible(activeAskRide) ? <TouchableOpacity style={[styles.activeRideAskAction, styles.activeRideAskCancelAction]} onPress={() => {
            if (riderNoShowEligible(activeAskRide)) void updateDriverAskTrip("DRIVER_NO_SHOW");
            else Alert.alert(tr("Not yet", "ఇంకా కాదు"), tr("You can report a rider no-show 10 minutes after marking arrived.", "చేరుకున్నట్లు గుర్తించిన 10 నిమిషాల తర్వాత ప్రయాణికుడు రాలేదని రిపోర్ట్ చేయవచ్చు."));
          }} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideAskCancelText}>{tr("Rider didn’t arrive", "ప్రయాణికుడు రాలేదు")}</Text></TouchableOpacity> : null}
          {canCallRide(activeAskRide) && <>
            <TouchableOpacity style={styles.activeRideAskAction} accessibilityRole="button"
              onPress={() => void callRide(activeAskRide.id, activeAskRide.ownerUserId, language === "te")}>
              <Text style={styles.activeRideAskActionText}>{tr("Call", "కాల్")}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.activeRideAskAction} accessibilityRole="button" onPress={() => onRideMessage(activeAskRide)}>
              <Text style={styles.activeRideAskActionText}>{tr("Message", "సందేశం")}</Text>
            </TouchableOpacity>
          </>}
          {canCancelPickup(activeAskRide) && !(activeAskRideIsDriver && activeRideStatus === "ARRIVED" && !activeRideIsDropoff) ? <TouchableOpacity style={[styles.activeRideAskAction, styles.activeRideAskCancelAction]} onPress={cancelActiveAskRide} accessibilityRole="button" accessibilityLabel={tr("Cancel ride", "ప్రయాణం రద్దు చేయండి")}><Text style={styles.activeRideAskCancelText}>{tr("Cancel ride", "ప్రయాణం రద్దు చేయండి")}</Text></TouchableOpacity> : null}
        </View> : null}
        {!activeAskRideIsDriver && <DriverNoShow ride={activeAskRide} busy={driverTripActionBusy}
          report={() => void reportMissingDriver(activeAskRide)} />}
        {activeAskRideIsDriver && activeRideJourneyStops.length ? <View style={styles.activeRideJourney} accessibilityLabel={tr("Remaining pickup and drop-off stops", "మిగిలిన పికప్‌లు, గమ్యాలు")}>
          <View style={styles.activeRideJourneyHeader}>
            <Text style={styles.activeRideJourneyRouteIcon}>⌁</Text>
            <Text style={styles.activeRideJourneyTitle}>{tr("Ride itinerary", "ప్రయాణ వివరాలు")}</Text>
            <Text style={styles.activeRideJourneyRiderCount}>{`${activeRideJourneyRiderCount} ${tr(activeRideJourneyRiderCount === 1 ? "rider" : "riders", activeRideJourneyRiderCount === 1 ? "ప్రయాణికుడు" : "ప్రయాణికులు")}`}</Text>
          </View>
          <View style={styles.activeRideJourneySubheader}>
            <Text style={styles.activeRideJourneySubTitle}>{activeRideJourneyNextStop?.kind === "DROPOFF" ? tr("Drop-off sequence", "దిగే క్రమం") : tr("Pickup sequence", "పికప్ క్రమం")}<Text style={styles.activeRideJourneyOptimized}>{tr(" · optimized", " · అనుకూల క్రమం")}</Text></Text>
            <Text style={styles.activeRideJourneySwipe}>{tr("Swipe  →", "స్వైప్ చేయండి →")}</Text>
          </View>
          <View style={styles.activeRideJourneyBody}>
            <View style={styles.activeRideJourneyFixedActions}>
              {activeRideStatus === "ACCEPTED" ? <TouchableOpacity style={styles.activeRideJourneyPrimaryAction} onPress={confirmStartPickup} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideJourneyPrimaryActionText}>{driverTripActionBusy ? tr("Starting…", "ప్రారంభమవుతోంది…") : tr("Start\npickup", "పికప్‌కు బయలుదేరండి")}</Text></TouchableOpacity> : null}
              {activeRideStatus === "EN_ROUTE" ? <TouchableOpacity style={styles.activeRideJourneyPrimaryAction} onPress={() => void updateDriverAskTrip(activeRideIsDropoff ? "COMPLETED" : "ARRIVED")} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideJourneyPrimaryActionText}>{driverTripActionBusy ? tr("Updating…", "మారుస్తున్నాం…") : activeRideIsDropoff ? tr("Complete\ndrop-off", "ప్రయాణం ముగించండి") : tr("I’ve\narrived", "చేరుకున్నాను")}</Text></TouchableOpacity> : null}
              {activeRideStatus === "ARRIVED" ? <TouchableOpacity style={styles.activeRideJourneyPrimaryAction} onPress={() => {
                if (activeRideIsDropoff) {
                  Alert.alert(tr("Complete drop-off?", "ప్రయాణం ముగించాలా?"), tr("Confirm this rider has safely reached the agreed destination.", "ప్రయాణికుడు గమ్యానికి సురక్షితంగా చేరుకున్నారని నిర్ధారించండి."), [
                    { text: tr("Not yet", "ఇంకా లేదు"), style: "cancel" },
                    { text: tr("Complete", "ముగించండి"), onPress: () => void completeDropoffHandoff() },
                  ]);
                } else {
                  void startArrivalHandoff();
                }
              }} disabled={driverTripActionBusy} accessibilityRole="button"><Text style={styles.activeRideJourneyPrimaryActionText}>{driverTripActionBusy ? tr("Updating…", "మారుస్తున్నాం…") : activeRideIsDropoff ? tr("Complete\ndrop-off", "ప్రయాణం ముగించండి") : startFromArrivalLabel}</Text></TouchableOpacity> : null}
              {canCancelPickup(activeAskRide) && !(activeRideStatus === "ARRIVED" && !activeRideIsDropoff) ? <TouchableOpacity style={styles.activeRideJourneyCancelAction} onPress={cancelActiveAskRide} accessibilityRole="button" accessibilityLabel={tr("Cancel ride", "ప్రయాణం రద్దు చేయండి")}><Text style={styles.activeRideJourneyCancelActionText}>{tr("Cancel\nride", "రద్దు చేయండి")}</Text></TouchableOpacity> : null}
            </View>
            <ScrollView ref={activeRideJourneyRef} style={styles.activeRideJourneyStopsScroller} horizontal showsHorizontalScrollIndicator={false} scrollEventThrottle={16} snapToInterval={182} decelerationRate="fast" disableIntervalMomentum onScroll={(event) => {
              const nextIndex = Math.max(0, Math.min(activeRideJourneyStops.length - 1, Math.round(event.nativeEvent.contentOffset.x / 182)));
              setActiveRideJourneyFocusIndex((current) => current === nextIndex ? current : nextIndex);
            }} contentContainerStyle={styles.activeRideJourneyScroll}>
            {activeRideJourneyStops.map((stop, index) => <React.Fragment key={`${stop.kind}:${stop.rideId}`}>
              {index ? <View style={styles.activeRideJourneyConnector}><View style={styles.activeRideJourneyConnectorLine} /><Text style={styles.activeRideJourneyConnectorArrow}>›</Text></View> : null}
              <View style={[styles.activeRideJourneyStop, index !== activeRideJourneyFocusIndex && styles.activeRideJourneyStopSoftened, stop.current && styles.activeRideJourneyStopCurrent]}>
                <View style={styles.activeRideJourneyStopTopline}>
                  <Text style={styles.activeRideJourneyStopNumber}>{`${stop.kind === "PICKUP" ? tr("STOP", "పికప్") : tr("DROP", "గమ్యం")} ${String(stop.order).padStart(2, "0")}`}</Text>
                  {stop.current ? <Text style={styles.activeRideJourneyCurrentMark}>✓</Text> : null}
                </View>
                <View style={styles.activeRideJourneyIdentity}>
                  <UserAvatar photoUrl={stop.photoUrl} style={styles.activeRideJourneyAvatar} imageStyle={styles.activeRideJourneyAvatarImage} fallback={<Text style={styles.activeRideJourneyInitials}>{avatarInitials(stop.riderName, "R")}</Text>} />
                <View style={styles.activeRideJourneyStopCopy}>
                  <Text style={styles.activeRideJourneyStopName} numberOfLines={1}>{stop.riderName}</Text>
                </View>
                </View>
                <Text style={styles.activeRideJourneyStopLocation} numberOfLines={1}>●  {stop.location}</Text>
                <View style={[styles.activeRideJourneyState, stop.current && styles.activeRideJourneyStateCurrent]}><Text style={[styles.activeRideJourneyStateText, stop.current && styles.activeRideJourneyStateTextCurrent]}>{stop.current ? (stop.kind === "PICKUP" ? tr("Next pickup", "తదుపరి పికప్") : tr("Next drop-off", "తదుపరి గమ్యం")) : tr("Upcoming", "తర్వాత")}</Text></View>
                {stop.ride && canCallRide(stop.ride) ? <View style={styles.activeRideJourneyContactRow}>
                  <TouchableOpacity style={styles.activeRideJourneyContact} onPress={() => void callRide(stop.rideId, stop.ride?.ownerUserId, language === "te")} accessibilityRole="button" accessibilityLabel={`Call ${stop.riderName}`}><ArrivalContactIcon type="call" /><Text style={styles.activeRideJourneyContactText}>{tr("Call", "కాల్")}</Text></TouchableOpacity>
                  <TouchableOpacity style={styles.activeRideJourneyContact} onPress={() => stop.ride && onRideMessage(stop.ride)} accessibilityRole="button" accessibilityLabel={`Message ${stop.riderName}`}><ArrivalContactIcon type="message" /><Text style={styles.activeRideJourneyContactText}>{tr("Message", "సందేశం")}</Text></TouchableOpacity>
                </View> : null}
              </View>
            </React.Fragment>)}
            </ScrollView>
          </View>
          <View style={styles.activeRideJourneyDots}>{activeRideJourneyStops.slice(0, 5).map((stop, index) => <View key={`journey-dot-${stop.kind}-${stop.rideId}`} style={[styles.activeRideJourneyDot, index === activeRideJourneyFocusIndex && styles.activeRideJourneyDotActive]} />)}</View>
          {activeRideJourneyNextStop ? <View style={styles.activeRideJourneyNextSummary}>
            <View><Text style={styles.activeRideJourneyNextTitle}>{`${tr("Next stop", "తదుపరి స్టాప్")}: ${activeRideJourneyNextStop.riderName}`}</Text><Text style={styles.activeRideJourneyNextLocation}>{`${activeRideJourneyNextStop.kind === "PICKUP" ? tr("Pickup at", "పికప్") : tr("Drop-off at", "గమ్యం")} ${activeRideJourneyNextStop.location}`}</Text></View>
            {activeRideEtaLabel ? <Text style={styles.activeRideJourneyNextEta}>{tr(`${activeRideEtaLabel} away`, `ఇంకా ${activeRideEtaLabel}`)}</Text> : null}
          </View> : null}
        </View> : null}
      </View> : <View style={styles.peopleDiscoveryTeaser}>
        <View pointerEvents="none" style={styles.peopleDiscoverySheen}>{peopleDiscoverySheenStops.map((color, index) => <View key={`ride-notice-sheen-${index}`} style={[styles.peopleDiscoverySheenStop, { backgroundColor: color }]} />)}</View>
        <TouchableOpacity onPress={() => onOpenRides("ride")} accessibilityRole="button" activeOpacity={0.88}>
          <View style={styles.peopleDiscoveryIntro}>
            <View style={styles.peopleDiscoveryCopy}>
              <Text style={styles.peopleDiscoveryCardEyebrow}>{tr("YOUR RIDES", "మీ ప్రయాణాలు")}</Text>
              <Text style={styles.peopleDiscoveryHeading} numberOfLines={1}>{t("rideFrom", { city: rideOrigin })}</Text>
              <Text style={styles.peopleDiscoveryDescription}>{routeOptions.length ? t("choosePopularDestination") : t("findOrOfferNearby")}</Text>
            </View>
            <View pointerEvents="none" style={styles.peopleDiscoveryMapArt}><KamareddyRideCarIcon /></View>
          </View>
          {routeOptions.length ? <View style={styles.peopleDiscoveryRideRoutes}>
            {[routeOptions.slice(0, 2), routeOptions.slice(2)].filter(row => row.length).map((row, index) => (
              <View key={index} style={styles.kamareddyRideRouteRow}>
                {row.map(({ destination, ride }) => (
                  <TouchableOpacity
                    key={destination}
                    style={styles.kamareddyRideRoute}
                    accessibilityRole="button"
                    accessibilityLabel={`Find rides from ${rideOrigin} to ${destination}`}
                    onPress={() => onOpenRideSearch?.({
                      origin: rideOrigin,
                      destination,
                      pickupDate: ride?.pickupDate,
                      originLat: ride?.originLat ?? null,
                      originLng: ride?.originLng ?? null,
                      destinationLat: ride?.destinationLat ?? null,
                      destinationLng: ride?.destinationLng ?? null
                    })}
                  >
                    <Text style={styles.kamareddyRideRouteLabel} numberOfLines={1} adjustsFontSizeToFit>
                      → {destination}{ride ? ride.availableSeats === 0 ? ` · ${t("seatsFull")}` : ` · ${ride.currencySymbol || "$"}${Number(ride.contributionPerSeat || 0).toFixed(0)}` : ""}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </View> : null}
        </TouchableOpacity>
        {listing ? <>
          <View style={styles.peopleDiscoveryDivider} />
          <TouchableOpacity style={styles.listedRideSchedule} accessibilityRole="button" onPress={() => onOpenRides("listings", listing.ride.id)}>
            <View style={styles.peopleDiscoveryCopy}>
              <Text style={styles.listedRideRequests}>{t("tripListed")} · {listing.day} · {language === "te" ? listingTime.replace(/ AM$/i, " పూ.").replace(/ PM$/i, " సా.") : listingTime}</Text>
              <Text style={styles.listedRideTime} numberOfLines={2}>{shortRideLocation(listing.ride.origin)} → {shortRideLocation(listing.ride.destination)}</Text>
            </View>
            <Text style={styles.listedRideRequests}>{t("manage")} ›</Text>
          </TouchableOpacity>
          {listing.requests.length ? <TouchableOpacity accessibilityRole="button" onPress={() => onOpenRides("requests", listing.ride.id)} style={styles.peopleDiscoveryAction}>
            <Text style={styles.listedRideRequests}>{tr(`${listing.requests.length} pending ${listing.requests.length === 1 ? "request" : "requests"}`, `పెండింగ్ అభ్యర్థనలు: ${listing.requests.length}`)} ›</Text>
          </TouchableOpacity> : null}
        </> : null}
        {scheduledRidePreviews.map((ride) => <React.Fragment key={`scheduled-ride-${ride.id}`}>
          <View style={styles.peopleDiscoveryDivider} />
          <TouchableOpacity accessibilityRole="button" style={styles.listedRideSchedule} onPress={() => onOpenRides("activity", ride.id)}>
            <View style={styles.peopleDiscoveryCopy}>
              <Text style={styles.listedRideRequests}>{scheduledRideSummary(ride)}</Text>
              <Text style={styles.listedRideTime}>{`${shortRideLocation(ride.origin)} → ${shortRideLocation(ride.destination)}`}</Text>
            </View>
            <Text style={styles.peopleDiscoveryActionArrow}>›</Text>
          </TouchableOpacity>
        </React.Fragment>)}
        <View style={styles.peopleDiscoveryDivider} />
        <TouchableOpacity accessibilityRole="button" style={styles.peopleDiscoveryAction} onPress={() => onOpenRides("ride")}>
          <Text style={styles.peopleDiscoveryActionIcon}>⌾</Text>
          <Text style={styles.peopleDiscoveryActionText}>{t("seeAllRides")}</Text>
          <Text style={styles.peopleDiscoveryActionArrow}>›</Text>
        </TouchableOpacity>
      </View>}
      </>}
      ListEmptyComponent={loading ? <ActivityIndicator style={styles.loader} color={theme.colors.brand} size="large" /> : null}
      ListFooterComponent={selectedGroup && localHasMore ? renderLocalMore() : null}
    />
    {!liveTrip && <RiderFeedback rows={rideActivityRows} userId={Number(user?.id || 0)}
      onRated={(id, score) => setRideActivityRows(rows => rows.map(row => row.id === id ? { ...row, myRating: score } : row))} />}
    <Modal visible={driverArrivalDecisionRequired} transparent animationType="fade" onRequestClose={() => { /* Arrival acknowledgement requires an explicit trip decision. */ }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.driverPinModalBackdrop}>
        <View style={styles.driverPinModalCard}>
          <Text style={styles.driverPinModalEyebrow}>{tr("PICKUP", "పికప్")} {activeDriverPickup?.order || 1}/{driverPickupSequence.length || 1}</Text>
          <Text style={styles.driverPinModalTitle}>{tr("You’ve arrived", "పికప్‌కు చేరుకున్నారు")}</Text>
          {activeAskRide && <TripSafety rideId={activeAskRide.id} />}
          <View style={styles.driverArrivalRiderIdentity}>
            <UserAvatar photoUrl={activeAskRide?.ownerPhotoUrl} style={styles.driverArrivalRiderAvatar} imageStyle={styles.driverArrivalRiderAvatarImage} fallback={<Text style={styles.driverArrivalRiderInitials}>{avatarInitials(activeAskRide?.ownerName || "Rider", "R")}</Text>} />
            <View style={styles.driverArrivalRiderCopy}>
              <Text style={styles.driverArrivalRiderName} numberOfLines={1}>{activeAskRide?.ownerName || tr("Your rider", "మీ ప్రయాణికుడు")}</Text>
              <Text style={styles.driverPinModalCopy}>{tr("Ask the rider for their pickup PIN.", "ప్రయాణికుడిని పికప్ పిన్ అడగండి.")}</Text>
            </View>
          </View>
          <View style={styles.driverArrivalContactActions}>
            <TouchableOpacity style={styles.driverArrivalContactAction} onPress={() => activeAskRide && void callRide(activeAskRide.id, activeAskRide.ownerUserId, language === "te")} accessibilityRole="button" accessibilityLabel={`Call ${activeAskRide?.ownerName || "rider"}`}>
              <ArrivalContactIcon type="call" /><Text style={styles.driverArrivalContactText} numberOfLines={1}>{tr("Call", "కాల్")}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.driverArrivalContactAction} onPress={() => activeAskRide && onRideMessage(activeAskRide)} accessibilityRole="button" accessibilityLabel={`Message ${activeAskRide?.ownerName || "rider"}`}>
              <ArrivalContactIcon type="message" /><Text style={styles.driverArrivalContactText}>{tr("Message", "సందేశం")}</Text>
            </TouchableOpacity>
          </View>
          <TextInput style={styles.driverPinModalInput} value={driverPinEntry} keyboardType="number-pad" maxLength={4}
            placeholder={tr("4-digit PIN", "4 అంకెల పిన్")} accessibilityLabel={tr("Rider pickup PIN", "ప్రయాణికుడి పికప్ పిన్")} placeholderTextColor="#9ea8ad"
            onChangeText={value => setDriverPinEntry(value.replace(/\D/g, "").slice(0, 4))} />
          <TouchableOpacity style={[styles.driverPinConfirm, driverPinEntry.length !== 4 && styles.driverPinConfirmDisabled]} onPress={() => void startArrivalHandoff()} disabled={driverTripActionBusy || driverPinEntry.length !== 4}><Text style={styles.driverPinConfirmText}>{driverTripActionBusy ? tr("Starting…", "ప్రారంభమవుతోంది…") : startFromArrivalLabel}</Text></TouchableOpacity>
          {activeAskRide ? <TouchableOpacity style={[styles.driverArrivalCancelRide, !riderNoShowEligible(activeAskRide) && { opacity: 0.55 }]} onPress={() => {
            if (activeAskRide && riderNoShowEligible(activeAskRide)) void updateDriverAskTrip("DRIVER_NO_SHOW");
            else if (activeAskRide) Alert.alert(tr("Not yet", "ఇంకా కాదు"), tr("You can report a rider no-show 10 minutes after marking arrived.", "చేరుకున్నట్లు గుర్తించిన 10 నిమిషాల తర్వాత ప్రయాణికుడు రాలేదని రిపోర్ట్ చేయవచ్చు."));
          }} accessibilityRole="button" accessibilityLabel={tr("Rider didn’t arrive", "ప్రయాణికుడు రాలేదు")}><Text style={styles.driverArrivalCancelRideText}>{tr("Rider didn’t arrive", "ప్రయాణికుడు రాలేదు")}</Text></TouchableOpacity> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
    {actionNotice && (!housingMatches.length || housingMatchesOpen || deferHousingMatchPill) ? <Animated.View pointerEvents="box-none" style={[styles.actionNoticeOverlay, { bottom: notificationDockBottom }]}>
      <Animated.View style={[styles.actionNotice, isLight ? styles.actionNoticeLight : styles.actionNoticeDark, {
        height: actionNoticeMotion.interpolate({ inputRange: [0, 1], outputRange: [0, 42] }),
        opacity: actionNoticeMotion,
        transform: [{ translateY: actionNoticeMotion.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }, { scale: actionNoticeMotion.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }],
      }]} accessibilityRole="alert">
        <TouchableOpacity
          style={styles.actionNoticeTap}
          onPress={() => actionNotice.action === "rental"
                ? onOpenRentalBooking(actionNotice.bookingId || "", actionNotice.rentalAction)
                : actionNotice.action === "housing"
                ? actionNotice.housingInquiryUserId
                  ? onOpenUserChat(actionNotice.housingInquiryUserId)
                  : onOpenHousing(actionNotice.housingPostId)
                : onOpenRides(actionNotice.action === "ride-request" ? "requests" : "activity", actionNotice.rideId)}
          accessibilityRole="button"
          accessibilityLabel={actionNotice.actionLabel}
        >
          <View style={styles.actionNoticeIcon}><Text style={styles.actionNoticeIconText}>{actionNotice.icon}</Text></View>
          <Text style={[styles.actionNoticeTitle, isLight ? styles.textPrimaryLight : styles.actionNoticeTitleDark]} numberOfLines={1}>{actionNotice.title}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionNoticeClose} onPress={() => dismissActionNotice(actionNotice.id)} accessibilityRole="button" accessibilityLabel="Dismiss update"><Text style={styles.actionNoticeCloseText}>×</Text></TouchableOpacity>
      </Animated.View>
    </Animated.View> : null}
    {!housingMatchesOpen && housingMatches.length && !deferHousingMatchPill ? <Animated.View pointerEvents="box-none" style={[styles.housingMatchesResumeOverlay, { bottom: notificationDockBottom }]}>
      <TouchableOpacity style={styles.housingMatchesResume} onPress={() => { setExpandedHousingMatchId(""); setHousingMatchesOpen(true); }} accessibilityRole="button" accessibilityLabel={`View ${housingMatches.length} matching ${housingMatches.length === 1 ? housingMatchSingularLabel : housingMatchLabel}${housingMatchCity ? ` in ${housingMatchCity}` : ""}`}>
        <Text style={styles.housingMatchesResumeIcon}>{housingMatchKind === "roommates" ? "🧑‍🤝‍🧑" : housingMatchKind === "renters" ? "🙋" : "🏠"}</Text>
        <Text style={styles.housingMatchesResumeText} numberOfLines={1}>{housingMatches.length} {housingMatchPillLabel}{housingMatchCity ? ` in ${housingMatchCity}` : ""}</Text>
        <Text style={styles.housingMatchesResumeAction}>View ›</Text>
      </TouchableOpacity>
    </Animated.View> : null}
    <Modal visible={housingMatchesOpen} transparent animationType="slide" onRequestClose={closeHousingMatches}>
      <View style={styles.housingMatchBackdrop}>
        <View style={styles.housingMatchSheet}>
          <View style={styles.housingMatchHeader}><View><Text style={styles.housingMatchEyebrow}>{expandedHousingMatchId ? "MATCH DETAILS" : "JUST FOR YOU"}</Text><Text style={styles.housingMatchTitle}>{expandedHousingMatchId ? "Match details" : `Matching ${housingMatchLabel}`}</Text><Text style={styles.housingMatchCopy}>{expandedHousingMatchId ? "Everything you need before you message them." : housingMatchArea ? `Near ${housingMatchArea} · based on your post.` : "Based on your post, city, and budget. Swipe to keep looking."}</Text></View><TouchableOpacity onPress={() => { if (expandedHousingMatchId) setExpandedHousingMatchId(""); else closeHousingMatches(); }} accessibilityLabel={expandedHousingMatchId ? `Back to matching ${housingMatchLabel}` : "Close listing matches"}><Text style={styles.housingMatchClose}>{expandedHousingMatchId ? "‹" : "×"}</Text></TouchableOpacity></View>
          {expandedHousingMatchId ? (() => { const listing = housingMatches.find((item) => item.id === expandedHousingMatchId); return listing ? <ScrollView style={styles.housingMatchDetailScroll} contentContainerStyle={styles.housingMatchDetailContent} showsVerticalScrollIndicator={false}>
            <View style={styles.housingMatchDetailMedia}><Text style={styles.housingMatchImageFallbackText}>🏠</Text>{listing.imageUrl ? <Image source={{ uri: absoluteAssetUrl(listing.imageUrl) }} style={[styles.housingMatchImage, styles.housingMatchImageOverlay]} /> : null}</View>
            <Text style={styles.housingMatchDetailTitle}>{listing.title}</Text><Text style={styles.housingMatchDetailMeta}>{listing.location} · {listing.rent}</Text><Text style={styles.housingMatchDetailBody}>{listing.description}</Text>
            <View style={styles.housingMatchFacts}>{listing.moveIn ? <Text style={styles.housingMatchFact}>Move-in: {listing.moveIn}</Text> : null}{listing.leaseTerm ? <Text style={styles.housingMatchFact}>{listing.leaseTerm}</Text> : null}{listing.roommateCount ? <Text style={styles.housingMatchFact}>{listing.roommateCount} roommate{listing.roommateCount === 1 ? "" : "s"}</Text> : null}</View>
            <TouchableOpacity style={styles.housingMatchMessage} onPress={() => { if (!listing.posterUserId) return; setExpandedHousingMatchId(""); setHousingMatchesOpen(false); onOpenUserChat(listing.posterUserId); }} disabled={!listing.posterUserId} accessibilityLabel="Message matching member"><Text style={styles.housingMatchMessageText}>{listing.posterUserId ? "Message member" : "Member unavailable"}</Text></TouchableOpacity><TouchableOpacity style={styles.housingMatchBack} onPress={() => setExpandedHousingMatchId("")} accessibilityLabel={`Back to matching ${housingMatchLabel}`}><Text style={styles.housingMatchBackText}>‹ Back to matches</Text></TouchableOpacity>
          </ScrollView> : null; })() : housingMatchesLoading ? <ActivityIndicator color={theme.colors.brand} style={{ paddingVertical: 55 }} /> : housingMatches[housingMatchIndex] ? <Animated.View {...housingMatchPan.panHandlers} style={[styles.housingMatchCard, { transform: [{ translateX: housingMatchSwipeX }, { rotate: housingMatchSwipeX.interpolate({ inputRange: [-260, 0, 260], outputRange: ["-7deg", "0deg", "7deg"] }) }] }]}>
            <View style={styles.housingMatchImageFallback}>
              <Text style={styles.housingMatchImageFallbackText}>🏠</Text>
              {housingMatches[housingMatchIndex].imageUrl ? <Image source={{ uri: absoluteAssetUrl(housingMatches[housingMatchIndex].imageUrl) }} style={[styles.housingMatchImage, styles.housingMatchImageOverlay]} /> : null}
            </View>
            <Text style={styles.housingMatchCardTitle} numberOfLines={2}>{housingMatches[housingMatchIndex].title}</Text><Text style={styles.housingMatchCardMeta} numberOfLines={1}>{housingMatches[housingMatchIndex].location} · {housingMatches[housingMatchIndex].rent}</Text><Text style={styles.housingMatchCardBody} numberOfLines={3}>{housingMatches[housingMatchIndex].description}</Text>
            <View style={styles.housingMatchActions}><TouchableOpacity style={styles.housingMatchSkip} onPress={() => dismissHousingMatch("left")} accessibilityLabel="Skip match"><Text style={styles.housingMatchSkipText}>Skip</Text></TouchableOpacity><TouchableOpacity style={styles.housingMatchView} onPress={() => setExpandedHousingMatchId(housingMatches[housingMatchIndex].id)} accessibilityLabel="View matching member"><Text style={styles.housingMatchViewText}>View match</Text></TouchableOpacity></View>
          </Animated.View> : <View style={styles.housingMatchEmpty}><Text style={styles.housingMatchEmptyTitle}>We’ll keep looking</Text><Text style={styles.housingMatchEmptyCopy}>No available places match this request yet. Your Ask post is live, and we’ll surface new matches here.</Text></View>}
          {!housingMatchesLoading && housingMatches.length ? <Text style={styles.housingMatchCount}>{Math.min(housingMatchIndex + 1, housingMatches.length)} of {housingMatches.length} matches</Text> : null}
        </View>
      </View>
    </Modal>

    <Modal visible={cityPickerOpen} transparent animationType="fade" onRequestClose={() => setCityPickerOpen(false)}>
      <View style={styles.cityPickerBackdrop}><View style={styles.cityPickerCard}>
        <View style={styles.cityPickerHeader}><View><Text style={styles.cityPickerTitle}>Choose your feed city</Text><Text style={styles.cityPickerSubtitle}>Local posts appear first. USA posts remain below.</Text></View><TouchableOpacity onPress={() => setCityPickerOpen(false)} accessibilityLabel="Close city picker"><Text style={styles.cityPickerClose}>×</Text></TouchableOpacity></View>
        <TextInput style={styles.cityPickerInput} value={cityDraft} onChangeText={setCityDraft} placeholder="Enter city and state" placeholderTextColor={theme.colors.muted} autoCapitalize="words" returnKeyType="search" onSubmitEditing={() => chooseFeedCity(cityDraft)} />
        {cityOptionsLoading ? <ActivityIndicator color={theme.colors.brand} style={styles.cityPickerLoader} /> : null}
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.cityPickerResults}>{cityOptions.map((option) => <TouchableOpacity key={option} style={styles.cityPickerOption} onPress={() => chooseFeedCity(option)}><Text style={styles.cityPickerOptionText}>{option}</Text><Text style={styles.cityPickerOptionArrow}>›</Text></TouchableOpacity>)}</ScrollView>
        {cityDraft.trim().length >= 2 ? <TouchableOpacity style={styles.cityPickerUseTyped} onPress={() => chooseFeedCity(cityDraft)}><Text style={styles.cityPickerUseTypedText}>Use “{cityDraft.trim()}”</Text></TouchableOpacity> : null}
        <TouchableOpacity style={styles.currentLocationButton} disabled={locationResolving} accessibilityRole="button" accessibilityLabel="Use my current location" onPress={() => { void useCurrentFeedLocation(); }}>{locationResolving ? <ActivityIndicator color={theme.colors.brand} /> : <Text style={styles.currentLocationText}>⌖ Use my current location</Text>}</TouchableOpacity>
      </View></View>
    </Modal>

    <Modal visible={peopleNetworkOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { setPeopleNetworkOpen(false); setPeopleSearchQuery(""); }} onDismiss={handlePeopleNetworkDismiss}>
      <View style={[styles.peopleNetworkScreen, isLight && styles.peopleNetworkScreenLight]}>
        <View style={styles.peopleNetworkHeader}><View><Text style={styles.peopleMapEyebrow}>YOUR PEOPLE</Text><Text style={[styles.peopleMapTitle, isLight && styles.textPrimaryLight]}>People nearby</Text><Text style={[styles.peopleMapSubtitle, isLight && styles.textSecondaryLight]}>Discover nearby members, communities, and shared connections.</Text></View><TouchableOpacity style={styles.peopleMapClose} onPress={() => { setPeopleNetworkOpen(false); setPeopleSearchQuery(""); }} accessibilityLabel="Close people nearby"><Text style={styles.peopleMapCloseText}>×</Text></TouchableOpacity></View>
        <View style={[styles.peopleNetworkSearch, isLight && styles.peopleNetworkSearchLight]}><Text style={styles.peopleNetworkSearchIcon}>⌕</Text><TextInput value={peopleSearchQuery} onChangeText={setPeopleSearchQuery} placeholder="Search name, company, school, or city" placeholderTextColor={theme.colors.muted} style={[styles.peopleNetworkSearchInput, isLight && styles.textPrimaryLight]} autoCapitalize="words" autoCorrect={false} returnKeyType="search" accessibilityLabel="Search people by name, company, school, or city" />{peopleSearchLoading ? <ActivityIndicator size="small" color={theme.colors.brand} /> : peopleSearchQuery ? <TouchableOpacity onPress={() => setPeopleSearchQuery("")} accessibilityLabel="Clear people search"><Text style={styles.peopleNetworkSearchClear}>×</Text></TouchableOpacity> : null}</View>
        <View style={styles.peopleNetworkTabs}>{([['FOR_YOU', 'For you'], ['FRIENDS', `Friends ${connections.length || ''}`], ['MUTUALS', 'Mutuals'], ['CONTACTS', `Contacts ${contactSuggestions.length || ''}`]] as const).map(([value, label]) => <TouchableOpacity key={value} onPress={() => setPeopleNetworkTab(value)} style={[styles.peopleNetworkTab, peopleNetworkTab === value && styles.peopleNetworkTabActive]} accessibilityRole="tab" accessibilityState={{ selected: peopleNetworkTab === value }}><Text style={[styles.peopleNetworkTabText, peopleNetworkTab === value && styles.peopleNetworkTabTextActive]}>{label}</Text></TouchableOpacity>)}</View>
        <ScrollView contentContainerStyle={styles.peopleNetworkList}>
          {peopleSearchQuery.trim().length >= 2 ? <>
            {!peopleSearchLoading && !peopleSearchResults.length ? <View style={styles.peopleNetworkEmpty}><Text style={[styles.peopleNetworkEmptyTitle, isLight && styles.textPrimaryLight]}>No people found</Text><Text style={[styles.peopleNetworkEmptyCopy, isLight && styles.textSecondaryLight]}>Try a name, employer, school, or city. Phone numbers and emails are never searchable.</Text></View> : null}
            {peopleSearchResults.map((person) => <TouchableOpacity key={`search-${person.id}`} style={[styles.peopleNetworkPerson, isLight && styles.peopleNetworkPersonLight]} onPress={() => openMemberProfile({ id: person.id, name: person.name, photoUrl: person.photoUrl })} accessibilityRole="button" accessibilityLabel={`View ${person.name}`}><UserAvatar photoUrl={person.photoUrl} style={styles.peopleNetworkAvatar} imageStyle={styles.peopleNetworkAvatarImage} fallback={<Text style={styles.peopleNetworkInitials}>{avatarInitials(person.name)}</Text>} /><View style={{ flex: 1 }}><Text style={[styles.peopleNetworkName, isLight && styles.textPrimaryLight]}>{person.name}</Text><Text style={[styles.peopleNetworkReason, isLight && styles.textSecondaryLight]} numberOfLines={1}>{person.context}</Text></View><Text style={styles.peopleNetworkConnectionState}>{person.connectionState === "CONNECTED" ? "Friends" : person.connectionState === "OUTGOING_PENDING" ? "Requested" : person.connectionState === "INCOMING_PENDING" ? "Respond" : "Connect"}</Text></TouchableOpacity>)}
          </> : <>
          {peopleNetworkTab === 'CONTACTS' && !contactSuggestions.length ? <View style={styles.peopleNetworkEmpty}><Text style={[styles.peopleNetworkEmptyTitle, isLight && styles.textPrimaryLight]}>Find people you already know</Text><Text style={[styles.peopleNetworkEmptyCopy, isLight && styles.textSecondaryLight]}>Choose contacts to match by secure phone hash. Contacts who are not FairFares members stay private and never appear on the map.</Text><TouchableOpacity style={styles.peopleNetworkPrimary} onPress={() => void findPeopleFromContacts()}><Text style={styles.peopleNetworkPrimaryText}>{contactSuggestionsLoading ? 'Checking contacts…' : 'Find contacts'}</Text></TouchableOpacity></View> : null}
          {peopleNetworkTab === 'FRIENDS' && !connections.length ? <View style={styles.peopleNetworkEmpty}><Text style={[styles.peopleNetworkEmptyTitle, isLight && styles.textPrimaryLight]}>No friends yet</Text><Text style={[styles.peopleNetworkEmptyCopy, isLight && styles.textSecondaryLight]}>When both people accept a connection, they appear here. A phone contact never becomes a friend automatically.</Text></View> : null}
          {peopleNetworkTab === 'MUTUALS' && !peopleNetworkPeople.length ? <View style={styles.peopleNetworkEmpty}><Text style={[styles.peopleNetworkEmptyTitle, isLight && styles.textPrimaryLight]}>No mutual connections yet</Text><Text style={[styles.peopleNetworkEmptyCopy, isLight && styles.textSecondaryLight]}>Mutuals appear after you and other members build accepted FairFares connections.</Text></View> : null}
          {peopleNetworkTab === 'FOR_YOU' && !peopleNetworkPeople.length ? <View style={styles.peopleNetworkEmpty}><Text style={[styles.peopleNetworkEmptyTitle, isLight && styles.textPrimaryLight]}>People will appear here</Text><Text style={[styles.peopleNetworkEmptyCopy, isLight && styles.textSecondaryLight]}>Join a community, add your city, or connect with someone to receive relevant introductions.</Text></View> : null}
          {peopleNetworkPeople.map((person) => <TouchableOpacity key={person.id} style={[styles.peopleNetworkPerson, isLight && styles.peopleNetworkPersonLight]} onPress={() => openMemberProfile({ id: person.id, name: person.name, photoUrl: person.photoUrl })} accessibilityRole="button" accessibilityLabel={`View ${person.name}`}><UserAvatar photoUrl={person.photoUrl} style={styles.peopleNetworkAvatar} imageStyle={styles.peopleNetworkAvatarImage} fallback={<Text style={styles.peopleNetworkInitials}>{avatarInitials(person.name)}</Text>} /><View style={{ flex: 1 }}><Text style={[styles.peopleNetworkName, isLight && styles.textPrimaryLight]}>{person.name}</Text><Text style={[styles.peopleNetworkReason, isLight && styles.textSecondaryLight]}>Because: {person.relationshipLabel}</Text></View><Text style={styles.peopleNetworkArrow}>›</Text></TouchableOpacity>)}
          </>}
        </ScrollView>
        <TouchableOpacity style={styles.peopleNetworkMapButton} onPress={() => { setPeopleNetworkOpen(false); void openPeopleMap(); }}><Text style={styles.peopleNetworkMapButtonText}>Open people map</Text></TouchableOpacity>
      </View>
    </Modal>

    <Modal visible={peopleMapOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={closePeopleMap} onDismiss={handlePeopleMapDismiss}>
      <KeyboardAvoidingView style={[styles.peopleMapScreen, isLight && styles.peopleMapScreenLight]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.peopleMapHeader}>
          <View pointerEvents="none" style={styles.peopleMapHeaderScene}><View style={styles.peopleMapHeaderHillOne} /><View style={styles.peopleMapHeaderHillTwo} /><View style={styles.peopleMapHeaderTreeOne} /><View style={styles.peopleMapHeaderTreeTwo} /><View style={styles.peopleMapHeaderHome} /></View>
          <View style={styles.peopleMapHeaderCopy}><Text style={[styles.peopleMapTitle, isLight && styles.textPrimaryLight]}>People map</Text><Text style={[styles.peopleMapSubtitle, isLight && styles.textSecondaryLight]}>Find a place. Get referrals. Meet people in your next city.</Text>{peopleMapSavedProfileContext ? <TouchableOpacity style={styles.peopleMapSavedProfile} onPress={() => { setRelocationCityDraft(peopleMapSavedLocation); setMovingCityDraft(user?.relocationCity || ""); setPeopleMapSetupStep(1); setPeopleMapSetupOpen(true); }} accessibilityRole="button" accessibilityLabel="Edit saved city and company or school"><Text style={styles.peopleMapSavedProfileText} numberOfLines={1}>You: {peopleMapSavedProfileContext}</Text><Text style={styles.peopleMapSavedProfileEdit}>Edit</Text></TouchableOpacity> : null}</View>
          <TouchableOpacity style={styles.peopleMapClose} onPress={closePeopleMap} accessibilityRole="button" accessibilityLabel="Close friends map"><Text style={styles.peopleMapCloseText}>×</Text></TouchableOpacity>
        </View>
        <View style={styles.peopleMapCanvas}>
          <PeopleMap onRegionChangeComplete={loadPeopleForMapViewport} onUserPanStart={() => setPeopleMapFollowFocus(false)} onAreaPress={(selectedCity) => { const appliedCompany = peopleMapCompany; const cacheKey = normalizedCityKey(selectedCity) || selectedCity.trim().toLocaleLowerCase(); const cachedPool = peopleMapLoadedPools[cacheKey]; if (cachedPool) { setPeopleMapFollowFocus(true); setPeopleMapCityPool(cachedPool); setPeopleMapOverview(false); setPeopleMapListOpen(false); return; } void getPeopleMapCityPool(selectedCity, appliedCompany).then((pool) => { setPeopleMapFollowFocus(true); cachePeopleMapPool(pool); setPeopleMapOverview(false); setPeopleMapCompany(appliedCompany); setPeopleMapListOpen(false); }).catch(() => Alert.alert("Could not load city", "Please try again.")); }} onMemberPress={(member) => member.isViewer ? undefined : member.isExternalContact || member.source === "EXTERNAL_CONTACT" ? openMapContactInvite(member) : openMapMemberProfile({ id: member.id, name: member.name, photoUrl: member.photoUrl })} members={peopleMapMembers} focus={peopleMapCityPool?.city ? peopleMapCityPool : peopleMapInitialFocus || gasPreviewCoordinates} focusSelected={Boolean(peopleMapCityPool?.city)} followFocus={peopleMapFollowFocus} />
          {peopleMapSetupOpen ? <View style={styles.peopleMapSetupOverlay}>
            <View style={styles.peopleMapSetupCard}>
              <Text style={styles.peopleMapSetupEyebrow}>YOUR PEOPLE · {peopleMapSetupStep} OF 2</Text>
              <Text style={styles.peopleMapSetupTitle}>{peopleMapSetupStep === 1 ? "Where are you based?" : "Are you moving soon?"}</Text>
              <Text style={styles.peopleMapSetupCopy}>{peopleMapSetupStep === 1 ? "Add the basics to find people with something in common." : "Optional — add a destination so relevant people can find you."}</Text>
              {peopleMapSetupStep === 1 ? <><TextInput style={styles.peopleMapSetupInput} value={relocationCityDraft} onChangeText={setRelocationCityDraft} onFocus={() => setPeopleMapCityInputFocused(true)} placeholder="City, e.g. Denver, CO" placeholderTextColor="#78908a" autoCapitalize="words" accessibilityLabel="Current city" />
                {relocationCityOptions.slice(0, 2).map((option) => <TouchableOpacity key={option} style={styles.peopleMapSetupOption} onPress={() => { setRelocationCityDraft(option); setRelocationCityOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose ${option}`}><Text style={styles.peopleMapSetupOptionText}>{option}</Text><Text style={styles.peopleMapSetupOptionArrow}>›</Text></TouchableOpacity>)}
                <TextInput style={styles.peopleMapSetupInput} value={relocationCompanyDraft} onChangeText={setRelocationCompanyDraft} onFocus={() => setPeopleMapCompanyInputFocused(true)} onBlur={() => setPeopleMapCompanyInputFocused(false)} placeholder="Job or school (optional)" placeholderTextColor="#78908a" autoCapitalize="words" accessibilityLabel="Job or school" />
                {peopleMapCompanyOptions.map((option) => <TouchableOpacity key={`setup-company-${option}`} style={styles.peopleMapSetupOption} onPress={() => { setRelocationCompanyDraft(option); setPeopleMapCompanyOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose ${option}`}><Text style={styles.peopleMapSetupOptionText}>{option}</Text><Text style={styles.peopleMapSetupOptionArrow}>›</Text></TouchableOpacity>)}</> : <><TextInput style={styles.peopleMapSetupInput} value={movingCityDraft} onChangeText={setMovingCityDraft} onFocus={() => setPeopleMapCityInputFocused(true)} placeholder="Moving to, e.g. Parker, CO" placeholderTextColor="#78908a" autoCapitalize="words" accessibilityLabel="Moving to city" />
                {relocationCityOptions.slice(0, 2).map((option) => <TouchableOpacity key={option} style={styles.peopleMapSetupOption} onPress={() => { setMovingCityDraft(option); setRelocationCityOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose ${option}`}><Text style={styles.peopleMapSetupOptionText}>{option}</Text><Text style={styles.peopleMapSetupOptionArrow}>›</Text></TouchableOpacity>)}</>}
              {relocationCityOptionsLoading ? <ActivityIndicator size="small" color={theme.colors.brand} style={{ marginTop: 8 }} /> : null}
              <TouchableOpacity style={[styles.peopleMapSetupAction, relocationSaving && styles.disabled]} onPress={() => void savePeopleMapSetup()} disabled={relocationSaving} accessibilityRole="button" accessibilityLabel={peopleMapSetupStep === 1 ? "Continue to moving question" : "Save and open people map"}><Text style={styles.peopleMapSetupActionText}>{relocationSaving ? "Saving…" : peopleMapSetupStep === 1 ? "Continue" : movingCityDraft.trim() ? "Save & open map" : "Not moving right now"}</Text><Text style={styles.peopleMapSetupActionArrow}>›</Text></TouchableOpacity>
            </View>
          </View> : null}
          {peopleMapMember ? <View pointerEvents="box-none" style={styles.peopleMapMemberBackdrop}>
            <View style={[styles.peopleMapMemberCard, isLight && styles.peopleMapMemberCardLight]}>
              <View style={styles.peopleMapMemberCover}>
                <Text style={styles.peopleMapMemberCoverLabel}>FAIRFARES MEMBER</Text>
                {peopleMapMemberProfile?.companyOrSchool ? <Text style={styles.peopleMapMemberCoverAffiliation} numberOfLines={1}>{peopleMapMemberProfile.affiliationType === "SCHOOL" ? `Studies at ${peopleMapMemberProfile.companyOrSchool}` : `Works at ${peopleMapMemberProfile.companyOrSchool}`}</Text> : null}
                <Text style={styles.peopleMapMemberCoverPattern}>✦</Text>
              </View>
              <TouchableOpacity style={[styles.peopleMapMemberClose, isLight && styles.peopleMapMemberCloseLight]} onPress={() => { peopleMapMemberRequestRef.current += 1; setPeopleMapMember(null); setPeopleMapMemberProfile(null); setPeopleMapMemberLoading(false); }} accessibilityRole="button" accessibilityLabel="Close member details"><Text style={[styles.peopleMapMemberCloseText, isLight && styles.peopleMapMemberCloseTextLight]}>×</Text></TouchableOpacity>
              <UserAvatar photoUrl={peopleMapMemberProfile?.photoUrl || peopleMapMember.photoUrl} style={styles.peopleMapMemberAvatar} imageStyle={styles.peopleMapMemberAvatarImage} fallback={<Text style={styles.peopleMapMemberInitials}>{avatarInitials(peopleMapMember.name)}</Text>} />
              <Text style={[styles.peopleMapMemberName, isLight && styles.textPrimaryLight]}>{peopleMapMemberProfile?.name || peopleMapMember.name}</Text>
              <Text style={[styles.peopleMapMemberRole, isLight && styles.textSecondaryLight]}>FairFares community member</Text>
              <Text style={[styles.peopleMapMemberMeta, isLight && styles.textSecondaryLight]}>{peopleMapMemberLoading ? "Loading profile…" : `${peopleMapMemberProfile?.listings.length || 0} active ${(peopleMapMemberProfile?.listings.length || 0) === 1 ? "listing" : "listings"}`}</Text>
              <TouchableOpacity style={styles.peopleMapMemberMessage} onPress={openMapChat} accessibilityRole="button" accessibilityLabel={`Message ${peopleMapMember.name}`}><Text style={styles.peopleMapMemberMessageText}>↗  Message</Text></TouchableOpacity>
              {!peopleMapMemberLoading && peopleMapMemberProfile?.listings.length ? <ScrollView style={styles.peopleMapMemberListings} contentContainerStyle={styles.peopleMapMemberListingsContent}>
                {peopleMapMemberProfile.listings.map((listing) => <TouchableOpacity key={listing.id} style={[styles.peopleMapMemberListing, isLight && styles.peopleMapMemberListingLight]} onPress={() => openMapListing(listing.id)} accessibilityRole="button" accessibilityLabel={`Open ${listing.title}`}><View style={{ flex: 1 }}><Text style={[styles.peopleMapMemberListingTitle, isLight && styles.textPrimaryLight]} numberOfLines={2}>{listing.title}</Text><Text style={[styles.peopleMapMemberListingMeta, isLight && styles.textSecondaryLight]} numberOfLines={1}>{listing.addressLabel || listing.location} · {listing.rent}</Text></View><Text style={styles.peopleMapMemberListingArrow}>›</Text></TouchableOpacity>)}
              </ScrollView> : !peopleMapMemberLoading ? <Text style={[styles.peopleMapMemberEmpty, isLight && styles.textSecondaryLight]}>No active listings right now.</Text> : <ActivityIndicator color={theme.colors.brand} />}
            </View>
          </View> : null}
          {peopleMapContact ? <View pointerEvents="box-none" style={styles.peopleMapMemberBackdrop}>
            <View style={[styles.peopleMapMemberCard, styles.peopleMapContactCard, isLight && styles.peopleMapMemberCardLight]}>
              <View style={[styles.peopleMapMemberCover, styles.peopleMapContactCover]}><Text style={styles.peopleMapMemberCoverLabel}>FROM YOUR CONTACTS</Text><Text style={styles.peopleMapMemberCoverPattern}>+</Text></View>
              <TouchableOpacity style={[styles.peopleMapMemberClose, isLight && styles.peopleMapMemberCloseLight]} onPress={() => setPeopleMapContact(null)} accessibilityRole="button" accessibilityLabel="Close contact details"><Text style={[styles.peopleMapMemberCloseText, isLight && styles.peopleMapMemberCloseTextLight]}>×</Text></TouchableOpacity>
              <UserAvatar photoUrl={peopleMapContact.photoUrl} style={styles.peopleMapMemberAvatar} imageStyle={styles.peopleMapMemberAvatarImage} fallback={<Text style={styles.peopleMapMemberInitials}>{avatarInitials(peopleMapContact.name)}</Text>} />
              <Text style={[styles.peopleMapMemberName, isLight && styles.textPrimaryLight]}>{peopleMapContact.name}</Text>
              <Text style={[styles.peopleMapMemberRole, isLight && styles.textSecondaryLight]}>From your contacts · {peopleMapContact.city}</Text>
              <Text style={[styles.peopleMapContactCopy, isLight && styles.textSecondaryLight]}>Not on FairFares yet</Text>
              <TouchableOpacity style={styles.peopleMapMemberMessage} onPress={() => void sendMapContactInvite()} accessibilityRole="button" accessibilityLabel={`Send ${peopleMapContact.name} an invite`}><Text style={styles.peopleMapMemberMessageText}>＋ Send invite</Text></TouchableOpacity>
              <Text style={[styles.peopleMapContactPrivacy, isLight && styles.textSecondaryLight]}>Shown from a saved city only — never an address.</Text>
            </View>
          </View> : null}
          {peopleMapPlannerOpen ? <View style={styles.peopleMapPlannerOverlay}>
            <Animated.View pointerEvents="none" style={[styles.peopleMapPlannerAura, { opacity: peopleMapPlannerPulse.interpolate({ inputRange: [0, 1], outputRange: [.26, .56] }), transform: [{ scale: peopleMapPlannerPulse.interpolate({ inputRange: [0, 1], outputRange: [.86, 1.13] }) }] }]} />
            <Animated.View style={[styles.peopleMapPlannerCard, isLight && styles.peopleMapPlannerCardLight, { opacity: peopleMapPlannerEntrance, transform: [{ translateY: peopleMapPlannerEntrance.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }, { scale: peopleMapPlannerEntrance.interpolate({ inputRange: [0, 1], outputRange: [.96, 1] }) }] }]}>
              <View style={styles.peopleMapPlannerTopline}>
                <View style={styles.peopleMapPlannerOrb}><Text style={styles.peopleMapPlannerOrbText}>✦</Text></View>
                <View style={styles.peopleMapPlannerToplineCopy}><Text style={styles.peopleMapPlannerEyebrow}>MAP FILTERS</Text><Text style={[styles.peopleMapPlannerHint, isLight && styles.peopleMapPlannerHintLight]}>Find people by area, job, school, or housing need</Text></View>
                <TouchableOpacity style={styles.peopleMapPlannerClose} onPress={() => setPeopleMapPlannerOpen(false)} disabled={relocationSaving} accessibilityRole="button" accessibilityLabel="Close map filters"><Text style={styles.peopleMapPlannerCloseText}>×</Text></TouchableOpacity>
              </View>
              <View style={styles.peopleMapPlannerQuestion}><View style={styles.peopleMapPlannerStep}><Text style={styles.peopleMapPlannerStepText}>⌖</Text></View><View><Text style={[styles.peopleMapPlannerTitle, isLight && styles.textPrimaryLight]}>Filter by area</Text><Text style={[styles.peopleMapPlannerQuestionHint, isLight && styles.peopleMapPlannerQuestionHintLight]}>Current area is selected. Change it anytime.</Text></View></View>
              <TextInput style={[styles.peopleMapPlannerInput, isLight && styles.peopleMapPlannerInputLight]} value={relocationCityDraft} onChangeText={setRelocationCityDraft} placeholder="Area, city, or neighborhood" placeholderTextColor={theme.colors.muted} autoCapitalize="words" />
              {relocationCityOptionsLoading ? <ActivityIndicator size="small" color={theme.colors.brand} style={styles.peopleMapPlannerLoader} /> : null}
              {relocationCityOptions.map((option) => <TouchableOpacity key={option} style={[styles.peopleMapPlannerOption, isLight && styles.peopleMapPlannerOptionLight]} onPress={() => { setRelocationCityDraft(option); setRelocationCityOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose ${option}`}><Text style={[styles.peopleMapPlannerOptionText, isLight && styles.textPrimaryLight]}>{option}</Text><Text style={styles.peopleMapPlannerOptionArrow}>›</Text></TouchableOpacity>)}
              <View style={styles.peopleMapPlannerReasonHeading}><View style={styles.peopleMapPlannerStep}><Text style={styles.peopleMapPlannerStepText}>2</Text></View><View><Text style={[styles.peopleMapPlannerLabel, isLight && styles.peopleMapPlannerLabelLight]}>Company or school (optional)</Text><Text style={[styles.peopleMapPlannerQuestionHint, isLight && styles.peopleMapPlannerQuestionHintLight]}>Choose work or school to highlight matching people.</Text></View></View>
              <View style={styles.peopleMapPlannerReasons}>{relocationReasons.slice(0, 2).map((item) => <TouchableOpacity key={item.value} style={[styles.peopleMapPlannerReason, isLight && styles.peopleMapPlannerReasonLight, relocationReasonDraft === item.value && styles.peopleMapPlannerReasonSelected]} onPress={() => setRelocationReasonDraft(item.value)} accessibilityRole="button" accessibilityState={{ selected: relocationReasonDraft === item.value }}><Text style={styles.peopleMapPlannerReasonIcon}>{item.value === "NEW_JOB" ? "💼" : "🎓"}</Text><Text style={[styles.peopleMapPlannerReasonText, isLight && styles.peopleMapPlannerReasonTextLight, relocationReasonDraft === item.value && styles.peopleMapPlannerReasonTextSelected]}>{item.label}</Text></TouchableOpacity>)}</View>
              <Text style={[styles.peopleMapPlannerCompanyLabel, isLight && styles.peopleMapPlannerLabelLight]}>Job or school (optional)</Text><TextInput style={[styles.peopleMapPlannerInput, isLight && styles.peopleMapPlannerInputLight]} value={relocationCompanyDraft} onChangeText={setRelocationCompanyDraft} placeholder="Company, job, or school" placeholderTextColor={theme.colors.muted} autoCapitalize="words" />
              <Text style={[styles.peopleMapPlannerCompanyLabel, isLight && styles.peopleMapPlannerLabelLight]}>Housing need (optional)</Text>
              <View style={styles.peopleMapPlannerReasons}>{([['NEED_PLACE', 'Need place'], ['NEED_ROOMMATE', 'Need roommate'], ['HAVE_PLACE', 'Have place']] as const).map(([value, label]) => <TouchableOpacity key={value} style={[styles.peopleMapPlannerReason, isLight && styles.peopleMapPlannerReasonLight, peopleMapHousingFilter === value && styles.peopleMapPlannerReasonSelected]} onPress={() => setPeopleMapHousingFilter((current) => current === value ? "" : value)} accessibilityRole="button" accessibilityState={{ selected: peopleMapHousingFilter === value }}><Text style={[styles.peopleMapPlannerReasonText, isLight && styles.peopleMapPlannerReasonTextLight, peopleMapHousingFilter === value && styles.peopleMapPlannerReasonTextSelected]}>{label}</Text></TouchableOpacity>)}</View>
              <TouchableOpacity style={[styles.peopleMapPlannerAction, relocationSaving && styles.disabled]} onPress={() => void searchPeopleMap()} disabled={relocationSaving} accessibilityRole="button" accessibilityLabel="Search people"><Text style={styles.peopleMapPlannerActionIcon}>✦</Text><Text style={styles.peopleMapPlannerActionText}>{relocationSaving ? "Searching…" : "Search people"}</Text><Text style={styles.peopleMapPlannerActionArrow}>›</Text></TouchableOpacity>
            </Animated.View>
          </View> : null}
          {Boolean(peopleMapSavedLocation) && !peopleMapSetupOpen && (peopleMapFiltersExpanded ? <View style={styles.peopleMapInlineFilters} accessibilityLabel="Map filters">
            {showAffiliationPrompt ? <View style={styles.peopleMapInlineProfileHint}>
              <View style={styles.peopleMapInlineProfileHintCopy}><Text style={styles.peopleMapInlineProfileHintTitle}>Where do you work or study?</Text><Text style={styles.peopleMapInlineProfileHintBody}>Add it below to find people with something in common.</Text></View>
              <TouchableOpacity onPress={dismissAffiliationPrompt} accessibilityRole="button" accessibilityLabel="Skip company or school for now"><Text style={styles.peopleMapInlineProfileHintSkip}>Not now</Text></TouchableOpacity>
            </View> : null}
            <View style={styles.peopleMapInlineTopRow}>
              <View style={styles.peopleMapInlineField}>
                <TextInput
                  style={styles.peopleMapInlineInput}
                  value={relocationCityDraft}
                  onChangeText={setRelocationCityDraft}
                  onFocus={() => {
                    if (!peopleMapSavedLocation) { setPeopleMapSetupOpen(true); return; }
                    setPeopleMapCityInputFocused(true);
                  }}
                  onBlur={() => setPeopleMapCityInputFocused(false)}
                  onSubmitEditing={() => void searchPeopleMap()}
                  placeholder="⌖  Area (optional)"
                  placeholderTextColor="#78908a"
                  autoCapitalize="words"
                  returnKeyType="search"
                  accessibilityLabel="Area"
                />
                {relocationCityOptions.length ? <View style={styles.peopleMapInlineFieldSuggestions}>
                  {relocationCityOptions.slice(0, 3).map((option) => <TouchableOpacity key={`city-${option}`} style={styles.peopleMapInlineSuggestion} onPress={() => { setRelocationCityDraft(option); setRelocationCityOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose area ${option}`}><Text style={styles.peopleMapInlineSuggestionIcon}>⌖</Text><Text style={styles.peopleMapInlineSuggestionText} numberOfLines={1}>{option}</Text></TouchableOpacity>)}
                </View> : null}
              </View>
              <View style={styles.peopleMapInlineField}>
              <TextInput
                style={styles.peopleMapInlineInput}
                value={relocationCompanyDraft}
                onChangeText={setRelocationCompanyDraft}
                onFocus={() => {
                  if (!peopleMapSavedLocation) { setPeopleMapSetupOpen(true); return; }
                  setPeopleMapCompanyInputFocused(true);
                }}
                onBlur={() => setPeopleMapCompanyInputFocused(false)}
                onSubmitEditing={() => void searchPeopleMap()}
                placeholder="▣  Job or school (optional)"
                placeholderTextColor="#78908a"
                autoCapitalize="words"
                returnKeyType="search"
                accessibilityLabel="Job or school"
              />
              {peopleMapCompanyOptions.length ? <View style={styles.peopleMapInlineFieldSuggestions}>
                {peopleMapCompanyOptions.map((option) => <TouchableOpacity key={`company-${option}`} style={styles.peopleMapInlineSuggestion} onPress={() => { setRelocationCompanyDraft(option); setPeopleMapCompanyOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose company or school ${option}`}><Text style={styles.peopleMapInlineSuggestionIcon}>▣</Text><Text style={styles.peopleMapInlineSuggestionText} numberOfLines={1}>{option}</Text></TouchableOpacity>)}
              </View> : null}
            </View>
            </View>
            <View style={styles.peopleMapInlineActionRow}>
              <View style={styles.peopleMapInlineChips}>
              {([['NEED_PLACE', 'Need place'], ['NEED_ROOMMATE', 'Roommate'], ['HAVE_PLACE', 'Have place']] as const).map(([value, label]) => <TouchableOpacity key={value} style={[styles.peopleMapInlineChip, peopleMapHousingFilter === value && styles.peopleMapInlineChipSelected]} onPress={() => setPeopleMapHousingFilter((current) => current === value ? "" : value)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: peopleMapHousingFilter === value }}><Text style={[styles.peopleMapInlineChipText, peopleMapHousingFilter === value && styles.peopleMapInlineChipTextSelected]}>{label}</Text></TouchableOpacity>)}
              </View>
              <TouchableOpacity style={[styles.peopleMapInlineSearch, relocationSaving && styles.disabled]} onPress={() => void searchPeopleMap()} disabled={relocationSaving} accessibilityRole="button" accessibilityLabel="Search by area, job or school, or both">
                <Text style={styles.peopleMapInlineSearchText}>{relocationSaving ? "…" : "⌕  Search"}</Text>
              </TouchableOpacity>
            </View>
          </View> : <TouchableOpacity style={styles.peopleMapActiveFilters} onPress={() => setPeopleMapFiltersExpanded(true)} accessibilityRole="button" accessibilityLabel="Change map filters">
            <View style={styles.peopleMapActiveFiltersCopy}>
              <Text style={styles.peopleMapActiveFiltersArea} numberOfLines={1}>{peopleMapCityPool?.city || relocationCityDraft || (peopleMapCompany ? "Company or school results" : "Choose an area")}</Text>
              <Text style={styles.peopleMapActiveFiltersMeta} numberOfLines={1}>{[relocationCompanyDraft.trim(), peopleMapHousingFilter === "NEED_PLACE" ? "Need place" : peopleMapHousingFilter === "NEED_ROOMMATE" ? "Roommate" : peopleMapHousingFilter === "HAVE_PLACE" ? "Have place" : "All housing"].filter(Boolean).join(" · ")}</Text>
            </View>
            <View style={styles.peopleMapActiveFiltersChange}><Text style={styles.peopleMapActiveFiltersChangeText}>Change</Text><Text style={styles.peopleMapActiveFiltersChevron}>›</Text></View>
          </TouchableOpacity>)}
          {!peopleMapSetupOpen && !peopleMapPlannerOpen && peopleMapCityPool && peopleMapCityPool.total > 0 ? <View style={{ position: "absolute", bottom: 16, left: 12, right: 12, maxHeight: "45%", borderRadius: 16, padding: 12, backgroundColor: "#fff" }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={peopleMapListOpen ? "Hide city people" : "View city people"} onPress={() => setPeopleMapListOpen((value) => !value)}><Text style={{ color: "#102b25", fontWeight: "800" }}>{peopleMapListOpen ? "Hide people" : `View ${peopleMapCityPool.total} people`} {peopleMapListOpen ? "⌄" : "⌃"}</Text></TouchableOpacity>
            {!peopleMapListOpen && peopleMapCityPool.city && peopleMapMoveSuggestion ? <TouchableOpacity style={styles.peopleMapMoveSuggestion} onPress={() => openMapMemberProfile({ id: peopleMapMoveSuggestion.id, name: peopleMapMoveSuggestion.name, photoUrl: peopleMapMoveSuggestion.photoUrl })} accessibilityRole="button" accessibilityLabel={`View ${peopleMapMoveSuggestion.name}, moving to ${peopleMapCityPool.city}`}><Text style={styles.peopleMapMoveSuggestionLabel}>MOVING SOON</Text><Text style={styles.peopleMapMoveSuggestionText} numberOfLines={2}>{peopleMapMoveSuggestion.name} is moving from {peopleMapMoveSuggestion.fromCity || "another city"} to {peopleMapCityPool.city}{peopleMapMoveSuggestion.companyName ? ` · Works at ${peopleMapMoveSuggestion.companyName}${peopleMapMoveSuggestion.companyMatch ? " like you" : ""}` : ""}</Text><Text style={styles.peopleMapMoveSuggestionArrow}>›</Text></TouchableOpacity> : null}
            {peopleMapListOpen ? <ScrollView style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
              {peopleMapCityPool.people.map((person) => {
                const housingReason = person.housingIntent === "HAVE_PLACE" ? "Has a place" : person.housingIntent === "NEED_ROOMMATE" ? "Looking for a roommate" : person.housingIntent === "NEED_PLACE" ? "Looking for a place" : "Near this area";
                const companyContext = person.companyName ? `Works at ${person.companyName}${person.companyMatch ? " like you" : ""}` : "";
                return <View key={person.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#e6ece9" }}>
                <View style={{ width: person.companyMatch ? 44 : 34, height: person.companyMatch ? 44 : 34, borderRadius: 24, backgroundColor: person.companyMatch ? "#fff0c2" : "#e3f5ee", alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#102b25", fontWeight: "800" }}>{person.name.slice(0, 1)}</Text></View>
                <View style={{ flex: 1 }}><Text style={{ color: "#102b25", fontWeight: "700" }}>{person.name}</Text><Text style={{ color: "#526560", fontSize: 12 }}>{[person.moving ? `Moving from ${person.fromCity || "another city"} to ${peopleMapCityPool.city}` : `Lives in ${peopleMapCityPool.city}`, companyContext].filter(Boolean).join(" · ")}</Text><Text style={{ color: person.companyMatch ? "#986100" : "#087254", fontSize: 12, fontWeight: "700" }}>{person.companyMatch && person.companyName ? `Same company as you · ${housingReason}` : housingReason}</Text></View>
              </View>;
              })}
              {peopleMapCityPool.nextOffset != null ? <TouchableOpacity disabled={peopleMapMoreBusy} onPress={() => void loadMoreMapPeople()} accessibilityRole="button"><Text style={{ color: "#087254", paddingVertical: 12, fontWeight: "800" }}>{peopleMapMoreBusy ? "Loading…" : "Load more people"}</Text></TouchableOpacity> : null}
            </ScrollView> : null}
          </View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>

    <Modal visible={relocationPlannerOpen} transparent animationType="slide" onRequestClose={() => setRelocationPlannerOpen(false)}>
      <KeyboardAvoidingView style={styles.relocationPlannerBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={[styles.relocationPlannerSheet, isLight && styles.relocationPlannerSheetLight]}>
          <View style={styles.relocationPlannerHeader}><View style={styles.relocationPlannerHeaderCopy}><Text style={[styles.relocationPlannerTitle, isLight && styles.textPrimaryLight]}>Plan a move</Text><Text style={[styles.relocationPlannerSubtitle, isLight && styles.textSecondaryLight]}>Meet people moving to the same city and locals who want to help.</Text></View><TouchableOpacity onPress={() => setRelocationPlannerOpen(false)} accessibilityRole="button" accessibilityLabel="Close relocation plan"><Text style={styles.relocationPlannerClose}>×</Text></TouchableOpacity></View>
          <Text style={styles.relocationPlannerLabel}>Destination city</Text>
          <TextInput style={[styles.relocationPlannerInput, isLight && styles.relocationPlannerInputLight]} value={relocationCityDraft} onChangeText={setRelocationCityDraft} placeholder="Start typing a city" placeholderTextColor={theme.colors.muted} autoCapitalize="words" />
          {relocationCityOptionsLoading ? <ActivityIndicator size="small" color={theme.colors.brand} /> : null}
          {relocationCityOptions.map((option) => <TouchableOpacity key={option} style={styles.relocationPlannerOption} onPress={() => { setRelocationCityDraft(option); setRelocationCityOptions([]); }} accessibilityRole="button" accessibilityLabel={`Choose ${option}`}><Text style={[styles.relocationPlannerOptionText, isLight && styles.textPrimaryLight]}>{option}</Text><Text style={styles.relocationPlannerOptionArrow}>›</Text></TouchableOpacity>)}
          <Text style={styles.relocationPlannerLabel}>Why are you moving?</Text>
          <View style={styles.relocationReasonChoices}>{relocationReasons.map((item) => <TouchableOpacity key={item.value} style={[styles.relocationReasonChoice, relocationReasonDraft === item.value && styles.relocationReasonChoiceSelected]} onPress={() => setRelocationReasonDraft(item.value)} accessibilityRole="button" accessibilityState={{ selected: relocationReasonDraft === item.value }}><Text style={[styles.relocationReasonChoiceText, relocationReasonDraft === item.value && styles.relocationReasonChoiceTextSelected]}>{item.label}</Text></TouchableOpacity>)}</View>
          <View style={styles.relocationPlannerFields}>
            <View style={styles.relocationPlannerField}><Text style={styles.relocationPlannerLabel}>{relocationReasonDraft === "NEW_JOB" ? "Company" : relocationReasonDraft === "SCHOOL_COLLEGE" ? "School or college" : "Organization"}</Text><TextInput style={[styles.relocationPlannerInput, isLight && styles.relocationPlannerInputLight]} value={relocationCompanyDraft} onChangeText={setRelocationCompanyDraft} placeholder="Optional" placeholderTextColor={theme.colors.muted} autoCapitalize="words" maxLength={120} /></View>
          </View>
          <Text style={[styles.relocationPlannerPrivacy, isLight && styles.textSecondaryLight]}>We show you members who chose the same destination or to welcome newcomers. Company or school only helps order introductions.</Text>
          <TouchableOpacity style={[styles.relocationPlannerSave, relocationSaving && styles.disabled]} onPress={() => void saveRelocationPlan()} disabled={relocationSaving} accessibilityRole="button" accessibilityLabel="See relocation connections"><Text style={styles.relocationPlannerSaveText}>{relocationSaving ? "Finding people…" : "See people"}</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>

    <Modal visible={composerOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={requestCommunityComposerClose}>
      <View style={styles.modal}><View style={[styles.modalHead, { marginTop: modalHeaderTopInset }]}><TouchableOpacity onPress={requestCommunityComposerClose} accessibilityRole="button" accessibilityLabel="Cancel community post"><Text style={styles.cancel}>{t("cancel")}</Text></TouchableOpacity><Text style={styles.modalTitle}>{editingPostId ? t("edit") : t("createPost")}</Text><TouchableOpacity disabled={publishing} onPress={() => void publish()} accessibilityRole="button" accessibilityLabel={editingPostId ? "Save community post" : "Publish community post"} accessibilityState={{ disabled: publishing }}><Text style={[styles.publish, publishing && styles.disabled]}>{publishing ? videoUploadProgress !== null ? `Uploading ${Math.round(videoUploadProgress * 100)}%` : t("posting") : editingPostId ? t("saveProfile") : t("post")}</Text></TouchableOpacity></View><ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.formLabel}>{t("whatDoYouNeed")}</Text><View style={styles.needGrid}>{categories.slice(1).map((item) => <TouchableOpacity key={item} style={[styles.needOption, form.category === item && styles.optionActive]} onPress={() => setForm((current) => ({ ...current, category: item as CommunityPost["category"] }))} accessibilityRole="button" accessibilityState={{ selected: form.category === item }}><Text style={styles.needIcon}>{categoryIcons[item]}</Text><Text style={[styles.needText, form.category === item && styles.optionTextActive]}>{item === "GENERAL" ? t("general") : item === "NEED_ROOMMATE" ? t("needRoommates") : item === "NEED_PLACE" ? t("needPlace") : item === "HAVE_PLACE" ? t("havePlace") : t("carpoolRide")}</Text></TouchableOpacity>)}</View>
        {isNewHousingPost ? <View style={styles.detailFields}>
          <Text style={styles.fieldLabel}>Listing city</Text>
          <TextInput accessibilityLabel="Listing city" style={styles.input} value={listingCity} onChangeText={setListingCity} placeholder="Denver, CO" placeholderTextColor={theme.colors.muted} editable={!publishing} />
          {!user?.localCity ? <><Text style={styles.fieldLabel}>Which city do you currently live in?</Text>
            <TextInput accessibilityLabel="Current home city" style={styles.input} value={housingCurrentCity} onChangeText={setHousingCurrentCity} placeholder="Houston, TX" placeholderTextColor={theme.colors.muted} editable={!publishing} /></> : <Text style={styles.fieldHint}>Currently living in {housingCurrentCity}</Text>}
          {housingCitiesDiffer ? <>
            <Text style={styles.fieldLabel}>{form.category === "HAVE_PLACE" ? "Are you also moving" : "Are you moving"} from {housingCurrentCity} to {listingCity}?</Text>
            {(["YES", "NO"] as const).map((answer) => <TouchableOpacity key={answer} disabled={publishing} style={[styles.input, { justifyContent: "center" }, housingMoveAnswer === answer && styles.optionActive]} accessibilityRole="radio" accessibilityState={{ checked: housingMoveAnswer === answer }} onPress={() => setHousingMoveAnswer(answer)}>
              <Text style={styles.fieldLabel}>{answer === "YES" ? "Yes, I’m moving there" : "No, this post doesn’t change where I live"}</Text>
            </TouchableOpacity>)}
            {housingMoveAnswer === "YES" ? <>
              <Text style={styles.fieldLabel}>Move month (optional)</Text>
              <TextInput accessibilityLabel="Move month" style={styles.input} value={housingMoveMonth} onChangeText={setHousingMoveMonth} placeholder="YYYY-MM" placeholderTextColor={theme.colors.muted} maxLength={7} editable={!publishing} />
              <Text style={styles.fieldHint}>Shows your destination city and where you’re moving from. No address or live location.</Text>
            </> : null}
          </> : null}
        </View> : null}
        {(form.category === "NEED_ROOMMATE" || form.category === "NEED_PLACE") ? <View style={styles.detailFields}>
          <Text style={styles.formLabel}>{t("housingDetails")} <Text style={styles.formLabelOptional}>{t("optional")}</Text></Text>
          <Text style={styles.fieldLabel}>{t("monthlyBudget")}</Text>
          <TextInput style={styles.input} value={form.details.budget} onChangeText={(value) => setDetailField("budget", value)} placeholder="Example: $900 per month" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>{t("moveInDate")}</Text>
          <TextInput style={styles.input} value={form.details.moveInDate} onChangeText={(value) => setDetailField("moveInDate", value)} placeholder="Example: August 1" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>{t("preferences")}</Text>
          <TextInput style={styles.input} value={form.details.preference} onChangeText={(value) => setDetailField("preference", value)} placeholder="Example: Quiet home, pet-friendly" placeholderTextColor={theme.colors.muted} />
        </View> : null}
        {form.category === "HAVE_PLACE" ? <View style={styles.detailFields}>
          <Text style={styles.formLabel}>{t("placeDetails")} <Text style={styles.formLabelOptional}>{t("optional")}</Text></Text>
          <Text style={styles.fieldLabel}>{t("monthlyRent")}</Text>
          <TextInput style={styles.input} value={form.details.rent} onChangeText={(value) => setDetailField("rent", value)} placeholder="Example: $950 per month" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>{t("availableFrom")}</Text>
          <TextInput style={styles.input} value={form.details.availableDate} onChangeText={(value) => setDetailField("availableDate", value)} placeholder="Example: August 1" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>{t("roomType")}</Text>
          <TextInput style={styles.input} value={form.details.roomType} onChangeText={(value) => setDetailField("roomType", value)} placeholder="Example: Private room" placeholderTextColor={theme.colors.muted} />
        </View> : null}
        {form.category === "CARPOOL_RIDE" ? <View style={styles.detailFields}>
          <Text style={styles.formLabel}>{t("rideDetails")} <Text style={styles.formLabelOptional}>{t("optional")}</Text></Text>
          <Text style={styles.fieldLabel}>Leaving from</Text>
          <TextInput style={styles.input} value={form.details.origin} onChangeText={(value) => setDetailField("origin", value)} placeholder="Example: Aurora" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>Going to</Text>
          <TextInput style={styles.input} value={form.details.destination} onChangeText={(value) => setDetailField("destination", value)} placeholder="Example: Downtown Denver" placeholderTextColor={theme.colors.muted} />
          <Text style={styles.fieldLabel}>When are you travelling?</Text>
          <View style={styles.inlineFields}>
            <TextInput style={[styles.input, styles.inlineInput]} value={form.details.travelDate} onChangeText={(value) => setDetailField("travelDate", value)} placeholder="Date" placeholderTextColor={theme.colors.muted} />
            <TextInput style={[styles.input, styles.inlineInput]} value={form.details.travelTime} onChangeText={(value) => setDetailField("travelTime", value)} placeholder="Time" placeholderTextColor={theme.colors.muted} />
            <TextInput style={[styles.input, { width: 78 }]} value={form.details.seats} onChangeText={(value) => setDetailField("seats", value.replace(/\D/g, "").slice(0, 2))} keyboardType="number-pad" placeholder="Seats" placeholderTextColor={theme.colors.muted} />
          </View>
        </View> : null}
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>{t("postTitle")} <Text style={styles.fieldRequired}>*</Text></Text>
          <TextInput style={[styles.titleInput, postValidation.title && styles.fieldInputInvalid]} value={form.title} onChangeText={(title) => updatePostTextField("title", title)} maxLength={140} placeholder={tr("What’s your question?", "మీ ప్రశ్న ఏమిటి?")} placeholderTextColor={theme.colors.muted} accessibilityLabel={`${t("postTitle")}, ${t("required")}`} accessibilityHint={postValidation.title || "Use at least 6 characters."} />
          {postValidation.title ? <Text style={styles.fieldError}>{postValidation.title}</Text> : null}
        </View>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>{t("details")} <Text style={styles.fieldRequired}>*</Text></Text>
          <TextInput style={[styles.bodyInput, postValidation.body && styles.fieldInputInvalid]} value={form.body} onChangeText={(body) => updatePostTextField("body", body)} multiline maxLength={3000} textAlignVertical="top" placeholder={tr("Add details…", "వివరాలు రాయండి…")} placeholderTextColor={theme.colors.muted} accessibilityLabel={`${t("details")}, ${t("required")}`} accessibilityHint={postValidation.body || "Use at least 12 characters."} />
          {postValidation.body ? <Text style={styles.fieldError}>{postValidation.body}</Text> : null}
        </View>
        <View style={styles.counter}><Text style={styles.counterText}>{form.body.length}/3000</Text></View>
        <View style={[styles.attachmentPanel, { backgroundColor: theme.colors.panel, borderColor: theme.colors.line }]}>
          <View><Text style={styles.attachmentTitle}>{t("addPhotosOrVideo")} <Text style={styles.attachmentOptional}>{t("optional")}</Text></Text><Text style={styles.attachmentHint}>{t("choosePhotosOrVideo")}</Text></View>
          <TextInput style={styles.input} value={form.linkUrl} onChangeText={(linkUrl) => setForm((current) => ({ ...current, linkUrl }))} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder={language === "te" ? "🔗 వెబ్‌సైట్ లింక్ పెట్టండి (ఐచ్చికం)" : "🔗 Paste a website link (optional)"} placeholderTextColor={theme.colors.muted} />
          {composerLinkPreviewUrl ? <View style={styles.composerLinkPreview}>
            <View style={styles.composerLinkPreviewHead}>
              <View><Text style={styles.composerLinkPreviewTitle}>Link preview</Text><Text style={styles.composerLinkPreviewHint}>{composerLinkIsFromField ? "This is how your link will appear" : "Link found in your post details"}</Text></View>
              {composerLinkIsFromField ? <TouchableOpacity onPress={() => setForm((current) => ({ ...current, linkUrl: "" }))} accessibilityRole="button" accessibilityLabel="Remove website link"><Text style={styles.composerLinkRemove}>Remove</Text></TouchableOpacity> : null}
            </View>
            <SharedLinkCard url={composerLinkPreviewUrl} />
          </View> : null}
          {form.media.length ? <ScrollView horizontal contentContainerStyle={styles.imageRow}>{form.media.map((item, index) => <TouchableOpacity key={`${item.url.slice(0, 24)}-${index}`} onPress={() => setForm((current) => ({ ...current, media: current.media.filter((_, target) => target !== index) }))}>{item.type === "VIDEO" ? <View style={styles.previewVideo}><Text style={styles.previewVideoIcon}>▶</Text><Text style={styles.previewVideoText}>Video</Text></View> : <Image source={{ uri: absoluteUrl(item.url) }} style={styles.previewImage} />}<View style={styles.removeImage}><Text style={styles.removeImageText}>×</Text></View></TouchableOpacity>)}</ScrollView> : null}
          <TouchableOpacity style={[styles.addPhoto, publishing && { opacity: 0.6 }]} onPress={publishing ? undefined : chooseCommunityAttachment} disabled={publishing} accessibilityRole="button" accessibilityLabel="Add photos or video" accessibilityState={{ disabled: publishing }}><Text style={styles.addPhotoIcon}>▣</Text><View style={styles.addPhotoCopy}><Text style={styles.addPhotoTitle}>{t("addPhotosOrVideo")}</Text><Text style={styles.addPhotoBody}>{videoUploadProgress !== null ? `${language === "te" ? "అప్‌లోడ్ అవుతోంది" : "Uploading"} · ${Math.round(videoUploadProgress * 100)}%` : form.media.some((item) => item.pendingVideo) ? (language === "te" ? "వీడియో రెడీ · పోస్ట్ చేసేటప్పుడు అప్‌లోడ్ అవుతుంది" : "Video ready · uploads when you post") : form.media.length ? (language === "te" ? `${form.media.length}/4 ఎంచుకున్నారు · ఒక వీడియో మాత్రమే · తీసేయడానికి ట్యాప్ చేయండి` : `${form.media.length} of 4 selected · One video max · Tap an attachment to remove it`) : t("choosePhotosOrVideo")}</Text></View><Text style={styles.addPhotoChevron}>›</Text></TouchableOpacity>
          {videoUploadProgress !== null ? <View style={{ height: 7, borderRadius: 999, overflow: "hidden", backgroundColor: isLight ? "#bbf7d0" : "#285f47" }}><View style={{ width: `${Math.max(2, Math.round(videoUploadProgress * 100))}%`, height: "100%", borderRadius: 999, backgroundColor: theme.colors.brand }} /></View> : null}
        </View>
        <View style={styles.fieldGroup}>
          <View style={styles.fieldHeader}><Text style={styles.fieldLabel}>{t("locationOrArea")} <Text style={styles.fieldOptional}>{t("optional")}</Text></Text><Text style={styles.fieldHint}>{t("nearbyMembersHint")}</Text></View>
          <TextInput style={styles.input} value={form.area} onChangeText={(area) => setForm((current) => ({ ...current, area }))} placeholder={language === "te" ? `ఉదాహరణ: సిటీ సెంటర్ దగ్గర · ${city}` : `Example: Near downtown · ${city}`} placeholderTextColor={theme.colors.muted} />
        </View>
        {groupOptions.length ? <><Text style={styles.formLabel}>{t("audience")}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false}><TouchableOpacity style={[styles.chip, !form.communityId && styles.chipActive]} onPress={() => setForm((current) => ({ ...current, communityId: "" }))}><Text style={[styles.chipText, !form.communityId && styles.chipTextActive]}>{t("everyone")}</Text></TouchableOpacity>{groupOptions.map((group) => <TouchableOpacity key={group.id} style={[styles.chip, form.communityId === group.id && styles.chipActive]} onPress={() => setForm((current) => ({ ...current, communityId: group.id }))}><Text style={[styles.chipText, form.communityId === group.id && styles.chipTextActive]}>{group.name}</Text></TouchableOpacity>)}</ScrollView></> : null}
        <Text style={[styles.safety, { backgroundColor: theme.colors.panel2 }]}>{language === "te" ? "పబ్లిక్ పోస్టుల్లో వ్యక్తిగత ఫోన్ నంబర్లు, పూర్తి ఇంటి అడ్రస్‌లు, సెన్సిటివ్ డాక్యుమెంట్స్ పెట్టొద్దు." : "Keep personal phone numbers, exact home addresses, and sensitive documents out of public posts."}</Text>
      </ScrollView></View>
    </Modal>

    <Modal visible={Boolean(detail)} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setDetail(null)} onDismiss={handleDetailDismiss}>
      <KeyboardAvoidingView style={styles.modal} behavior={Platform.OS === "ios" ? "padding" : "height"}>{expandedReactionTarget ? <Pressable style={styles.reactionDismissLayer} onPress={() => { reactionLongPressTarget.current = ""; setExpandedReactionTarget(""); }} accessibilityLabel="Close reactions" /> : null}<View style={[styles.modalHead, { marginTop: modalHeaderTopInset }]}><TouchableOpacity onPress={() => setDetail(null)}><Text style={[styles.cancel, isLight && styles.textBodyLight]}>Close</Text></TouchableOpacity><Text style={[styles.modalTitle, isLight && styles.textPrimaryLight]}>Community post</Text><TouchableOpacity onPress={() => detail && (detail.canEdit ? managePost(detail) : report(detail))}><Text style={detail?.canEdit ? styles.publish : styles.danger}>{detail?.canEdit ? "Manage" : "Report"}</Text></TouchableOpacity></View>
      <ScrollView contentContainerStyle={styles.detailContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets>{detail ? <>
        {renderPost(detail, true)}
        <Text style={[styles.answersTitle, isLight && styles.textPrimaryLight]}>{detail.answerCount} {detail.answerCount === 1 ? "comment" : "comments"}</Text>
        {detail.answers?.filter((item) => !item.parentAnswerId).map((item) => renderAnswer(item, detail.answers || []))}
        {detail.canAnswer && !answerReplyTarget && !editingAnswerId ? <View style={styles.answerComposer}>{!user ? <View style={styles.guestAllowance}><Text style={styles.guestAllowanceName}>{guestIdentity || "Guest"}</Text><Text style={styles.guestAllowanceCount}>{guestRemaining} of 6 guest messages left</Text></View> : null}<TextInput style={styles.answerInput} value={answer} onChangeText={setAnswer} multiline placeholder={guestRemaining > 0 || user ? "Write a comment…" : "Write your comment, then sign up to post…"} placeholderTextColor={theme.colors.muted} editable /><TouchableOpacity style={[styles.sendAnswer, !answer.trim() && styles.disabled]} disabled={!answer.trim() || detailBusy} onPress={() => void submitAnswer()}><Text style={styles.sendAnswerText}>{detailBusy ? "…" : "Post comment"}</Text></TouchableOpacity>{!user ? <TouchableOpacity onPress={() => setGuestBenefitsOpen(true)}><Text style={styles.guestSignupHint}>Sign up for unlimited comments and replies</Text></TouchableOpacity> : null}</View> : !detail.canAnswer ? <Text style={styles.locked}>This discussion is closed to new comments.</Text> : null}
      </> : null}{detailBusy && !detail?.answers ? <ActivityIndicator color={theme.colors.brand} /> : null}</ScrollView>
      {guestBenefitsOpen ? <View style={styles.guestBenefitsBackdrop}>
        <View style={styles.guestBenefitsCard}>
          <TouchableOpacity style={styles.guestBenefitsClose} onPress={() => setGuestBenefitsOpen(false)} accessibilityLabel="Close"><Text style={styles.guestBenefitsCloseText}>×</Text></TouchableOpacity>
          <Text style={styles.guestBenefitsEyebrow}>KEEP THE CONVERSATION GOING</Text>
          <Text style={styles.guestBenefitsTitle}>Create your free FairFares account</Text>
          <Text style={styles.guestBenefitsIntro}>Register once to unlock the full community.</Text>
          <View style={styles.guestBenefit}><Text style={styles.guestBenefitIcon}>💬</Text><View><Text style={styles.guestBenefitTitle}>Unlimited community comments and replies</Text><Text style={styles.guestBenefitBody}>Keep talking with posters and local members.</Text></View></View>
          <View style={styles.guestBenefit}><Text style={styles.guestBenefitIcon}>🏠</Text><View><Text style={styles.guestBenefitTitle}>List your property or find a home</Text><Text style={styles.guestBenefitBody}>Post a place, request housing, or find roommates.</Text></View></View>
          <View style={styles.guestBenefit}><Text style={styles.guestBenefitIcon}>🚗</Text><View><Text style={styles.guestBenefitTitle}>{t("carpool")}</Text><Text style={styles.guestBenefitBody}>{t("findOrOffer")}</Text></View></View>
          <TouchableOpacity style={styles.guestBenefitsPrimary} onPress={() => beginGuestAuth("signup")}><Text style={styles.guestBenefitsPrimaryText}>Create free account</Text></TouchableOpacity>
          <TouchableOpacity style={styles.guestBenefitsSecondary} onPress={() => beginGuestAuth("login")}><Text style={styles.guestBenefitsSecondaryText}>Already registered? Log in</Text></TouchableOpacity>
        </View>
      </View> : null}
      </KeyboardAvoidingView>
    </Modal>

    <Modal visible={Boolean(photoViewer)} animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={closePhotoViewer} onDismiss={handlePhotoViewerDismiss}>
      <View style={styles.photoViewerBackdrop}>
        <View style={[styles.photoViewerHeader, { paddingTop: Math.max(safeAreaInsets.top, 12) }]}><TouchableOpacity style={styles.photoViewerClose} onPress={closePhotoViewer} accessibilityRole="button" accessibilityLabel="Close photos"><Text style={styles.photoViewerCloseText}>Close</Text></TouchableOpacity><Text style={styles.photoViewerCounter}>{photoViewer ? `${photoViewer.index + 1} of ${photoViewer.images.length}` : ""}</Text><View style={styles.photoViewerHeaderSpacer} /></View>
        {photoViewer ? <ZoomableCommunityPhoto uri={photoViewer.images[photoViewer.index]} /> : null}
        {photoViewer && photoViewer.images.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoViewerThumbs}>{photoViewer.images.map((image, index) => <TouchableOpacity key={`${image}-${index}`} onPress={() => setPhotoViewer((current) => current ? { ...current, index } : current)} style={[styles.photoViewerThumb, index === photoViewer.index && styles.photoViewerThumbActive]} accessibilityRole="button" accessibilityLabel={`View photo ${index + 1}`}><Image source={{ uri: absoluteUrl(image) }} style={styles.photoViewerThumbImage} /></TouchableOpacity>)}</ScrollView> : null}
        <Text style={styles.photoViewerHint}>Pinch with two fingers to zoom · Drag to move</Text>
      </View>
    </Modal>

    <MemberProfileSheet
      ref={memberProfileSheetRef}
      viewerId={Number(user?.id || 0)}
      isSignedIn={Boolean(user)}
      onRequireLogin={onRequireLogin}
      onOpenHousing={onOpenHousing}
      onOpenUserChat={onOpenUserChat}
    />
  </View>;
}

const styles = StyleSheet.create({
  housingMatchBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,.62)" },
  housingMatchesResumeOverlay: { position: "absolute", left: 0, right: 0, zIndex: 24, alignItems: "center" },
  housingMatchesResume: { width: "75%", maxWidth: 286, minHeight: 42, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 13, paddingHorizontal: 8, backgroundColor: "#e9fff5", borderWidth: 1, borderColor: "#72d9ae", shadowColor: "#000", shadowOpacity: .34, shadowRadius: 15, shadowOffset: { width: 0, height: 7 }, elevation: 10 },
  housingMatchesResumeIcon: { width: 27, height: 27, borderRadius: 14, overflow: "hidden", textAlign: "center", textAlignVertical: "center", fontSize: 15, backgroundColor: "#d9fae9" },
  housingMatchesResumeText: { flex: 1, minWidth: 0, color: "#0b3c2c", fontSize: 12, lineHeight: 16, fontWeight: "800" },
  housingMatchesResumeAction: { color: "#078257", fontSize: 13, lineHeight: 17, fontWeight: "900", paddingHorizontal: 5 },
  housingMatchSheet: { minHeight: 480, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: theme.colors.panel, borderTopWidth: 1, borderColor: theme.colors.line, padding: 20, paddingBottom: 32 },
  housingMatchHeader: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  housingMatchEyebrow: { color: theme.colors.brand, fontSize: 10, letterSpacing: 1.5, fontWeight: "900" },
  housingMatchTitle: { color: "#fff", fontSize: 25, fontWeight: "900", marginTop: 2 },
  housingMatchCopy: { color: theme.colors.muted, fontSize: 12, marginTop: 4 },
  housingMatchClose: { color: theme.colors.text, fontSize: 25, lineHeight: 30, width: 36, height: 36, textAlign: "center", borderRadius: 18, backgroundColor: theme.colors.panel2 },
  housingMatchCard: { marginTop: 18, borderRadius: 22, overflow: "hidden", backgroundColor: theme.colors.panel2, paddingBottom: 15 },
  housingMatchImage: { width: "100%", height: 150, backgroundColor: theme.colors.panel },
  housingMatchImageOverlay: { position: "absolute", inset: 0 },
  housingMatchDetailScroll: { marginTop: 18, maxHeight: 505 },
  housingMatchDetailContent: { borderRadius: 22, overflow: "hidden", backgroundColor: theme.colors.panel2, paddingBottom: 18 },
  housingMatchDetailMedia: { height: 185, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel, overflow: "hidden" },
  housingMatchDetailTitle: { color: theme.colors.text, fontSize: 23, lineHeight: 28, fontWeight: "900", paddingHorizontal: 18, marginTop: 16 },
  housingMatchDetailMeta: { color: theme.colors.brand, fontSize: 13, fontWeight: "800", paddingHorizontal: 18, marginTop: 5 },
  housingMatchDetailBody: { color: theme.colors.soft, fontSize: 14, lineHeight: 20, paddingHorizontal: 18, marginTop: 12 },
  housingMatchFacts: { flexDirection: "row", flexWrap: "wrap", gap: 7, paddingHorizontal: 18, marginTop: 14 },
  housingMatchFact: { color: theme.colors.soft, backgroundColor: theme.colors.panel, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontSize: 11, fontWeight: "800" },
  housingMatchMessage: { minHeight: 47, justifyContent: "center", alignItems: "center", marginHorizontal: 18, marginTop: 18, borderRadius: 15, backgroundColor: "#18bf88" },
  housingMatchMessageText: { color: "#063326", fontSize: 15, fontWeight: "900" },
  housingMatchBack: { alignSelf: "center", minHeight: 38, justifyContent: "center", marginTop: 5, paddingHorizontal: 14 },
  housingMatchBackText: { color: theme.colors.muted, fontSize: 13, fontWeight: "800" },
  housingMatchImageFallback: { height: 150, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel },
  housingMatchImageFallbackText: { fontSize: 50 },
  housingMatchCardTitle: { color: theme.colors.text, fontSize: 19, lineHeight: 23, fontWeight: "900", paddingHorizontal: 16, marginTop: 13 },
  housingMatchCardMeta: { color: theme.colors.brand, fontSize: 12, fontWeight: "800", paddingHorizontal: 16, marginTop: 4 },
  housingMatchCardBody: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, paddingHorizontal: 16, marginTop: 7 },
  housingMatchActions: { flexDirection: "row", gap: 9, paddingHorizontal: 16, marginTop: 15 },
  housingMatchSkip: { flex: 1, minHeight: 44, justifyContent: "center", alignItems: "center", borderRadius: 14, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel },
  housingMatchSkipText: { color: theme.colors.soft, fontWeight: "900" },
  housingMatchView: { flex: 1.35, minHeight: 44, justifyContent: "center", alignItems: "center", borderRadius: 14, backgroundColor: "#18bf88" },
  housingMatchViewText: { color: "#063326", fontWeight: "900" },
  housingMatchCount: { color: theme.colors.muted, fontSize: 11, fontWeight: "800", textAlign: "center", marginTop: 12 },
  housingMatchEmpty: { marginTop: 45, padding: 24, alignItems: "center" },
  housingMatchEmptyTitle: { color: "#fff", fontSize: 20, fontWeight: "900" },
  housingMatchEmptyCopy: { color: "#a8beb5", textAlign: "center", fontSize: 13, lineHeight: 19, marginTop: 8 },
  // Feed copy follows the native iOS reading hierarchy: title 700, author
  // 600, and regular body text. These explicit overrides also cover legacy
  // cards whose original local styles used 800/900.
  feedAuthorTypography: { fontWeight: "600" },
  feedMetaTypography: { fontWeight: "400" },
  feedTitleTypography: { fontWeight: "700", lineHeight: 26, letterSpacing: -0.2 },
  feedBodyTypography: { fontWeight: "400", lineHeight: 22 },
  unifiedFeed: { gap: 10 }, feedRowSeparator: { height: 0 }, housingSection: { gap: 10 }, housingPostCard: { backgroundColor: theme.colors.panel, borderColor: theme.colors.line, borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 16, gap: 12 }, housingPostBadge: { maxWidth: 128, backgroundColor: theme.colors.panel2, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 6 }, housingPostBadgeText: { color: theme.colors.muted, fontWeight: "900", fontSize: 9, textTransform: "uppercase" }, housingPostImage: { width: 280, height: 190, borderRadius: 12, backgroundColor: theme.colors.panel2 }, housingPostPhotoFallback: { height: 126, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line }, housingPostPhotoIcon: { fontSize: 35 }, housingPostPhotoCopy: { color: theme.colors.muted, fontWeight: "800", fontSize: 12 }, housingFacts: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, housingFact: { maxWidth: "48%", minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, backgroundColor: theme.colors.panel2, paddingHorizontal: 10 }, housingFactIcon: { fontSize: 12 }, housingFactText: { flexShrink: 1, color: theme.colors.soft, fontWeight: "700", fontSize: 11 }, housingPostActions: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: 1, borderTopColor: theme.colors.line, paddingTop: 11 }, housingDetailsButton: { minHeight: 37, justifyContent: "center", borderRadius: 10, backgroundColor: theme.colors.brand, paddingHorizontal: 15 }, housingDetailsButtonText: { color: "#06291e", fontWeight: "900", fontSize: 12 }, housingShareButton: { minHeight: 37, justifyContent: "center", borderRadius: 10, backgroundColor: theme.colors.panel2, paddingHorizontal: 13 }, housingShareButtonText: { color: theme.colors.soft, fontWeight: "800", fontSize: 12 }, housingExpiry: { marginLeft: "auto", color: theme.colors.muted, fontSize: 10, fontWeight: "700" }, housingCopy: { flex: 1 }, housingArrow: { color: theme.colors.muted, fontSize: 28, fontWeight: "300" }, addHousingCard: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: 11, padding: 11, marginTop: 8, borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: theme.colors.line, backgroundColor: theme.colors.panel }, addHousingIcon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand }, addHousingPlus: { color: "#06291e", fontSize: 25, fontWeight: "700" }, addHousingTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "900" }, addHousingBody: { color: theme.colors.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  heroGlow: { position: "absolute", right: -40, bottom: -70, width: 260, height: 150, borderRadius: 130, backgroundColor: "rgba(16,108,87,.18)" }, accentLeft: { position: "absolute", left: 25, top: 19, color: "#ffad24", fontSize: 25, fontWeight: "900", transform: [{ rotate: "-25deg" }] }, accentRight: { position: "absolute", right: 87, top: 17, color: "#18a681", fontSize: 21, fontWeight: "900", transform: [{ rotate: "20deg" }] }, askBadgeTail: { position: "absolute", left: 9, bottom: -7, width: 18, height: 18, backgroundColor: "#ef3e42", transform: [{ rotate: "25deg" }] }, communityTagStitch: { position: "absolute", top: 4, bottom: 4, left: 5, right: 5, borderWidth: 1, borderStyle: "dashed", borderColor: "#ed9d38", borderRadius: 7 }, subtitleAccent: { color: theme.colors.brand, fontWeight: "900" },
  resolvedBadge: { alignSelf: "flex-start", borderRadius: 999, backgroundColor: "#173b2d", paddingHorizontal: 11, paddingVertical: 6 }, resolvedText: { color: "#8ce6bf", fontWeight: "800", fontSize: 12 }, detailFacts: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, fact: { minWidth: "30%", flexGrow: 1, borderRadius: 12, backgroundColor: theme.colors.panel2, padding: 10 }, factWide: { width: "100%", flexGrow: 0 }, factLabel: { color: theme.colors.muted, fontSize: 9, textTransform: "uppercase" }, factValue: { color: theme.colors.text, fontWeight: "800", fontSize: 12, marginTop: 3 }, inlineFields: { flexDirection: "row", gap: 8 }, inlineInput: { flex: 1 },
  postAuthorSoft: { fontWeight: "700" }, postTitleSoft: { fontWeight: "700" }, postBadgeSoft: { fontWeight: "600" },
  authorMetaLine: { flexDirection: "row", alignItems: "center", marginTop: 2 }, postMeta: { flex: 1, minWidth: 0, marginTop: 0 },
  // Ask is the app's deepest surface. Other tabs inherit the softer
  // near-black app background from the shared theme.
  screen: { flex: 1, backgroundColor: "#050706" }, content: { width: "100%", alignSelf: "center", padding: 12, gap: 12 },
  quickComposer: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, backgroundColor: "transparent" }, composerAvatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: theme.colors.panel2 }, composerAvatarImage: { borderRadius: 21 }, composerPrompt: { flex: 1, minWidth: 84, minHeight: 42, justifyContent: "center", paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2 }, composerPromptText: { color: theme.colors.muted, fontSize: 13 }, composerAsk: { minHeight: 42, justifyContent: "center", borderRadius: 10, backgroundColor: theme.colors.brand, paddingHorizontal: 13 }, composerAskText: { color: "#06291e", fontSize: 12, fontWeight: "900" }, feedControls: { minHeight: 66, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }, feedLocationButton: { flex: 1, minHeight: 58, justifyContent: "center" }, relevanceTitle: { color: theme.colors.text, fontSize: 21, fontWeight: "800" }, cityChevron: { color: theme.colors.brand, fontSize: 17, fontWeight: "700" }, relevanceSubtitle: { color: theme.colors.muted, fontSize: 11, marginTop: 3 }, filterButton: { width: 42, height: 42, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: theme.colors.panel }, filterIcon: { color: theme.colors.soft, fontSize: 23, transform: [{ rotate: "90deg" }] }, localFeedNote: { paddingHorizontal: 4, paddingVertical: 6 }, localFeedNoteTitle: { color: theme.colors.soft, fontSize: 13, fontWeight: "800" }, localFeedNoteBody: { color: theme.colors.muted, fontSize: 11, lineHeight: 16, marginTop: 3 }, nationalSectionHead: { marginTop: 8, paddingHorizontal: 4, paddingTop: 8, paddingBottom: 7, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "transparent" }, nationalEyebrow: { color: theme.colors.brand, fontSize: 7, fontWeight: "800", letterSpacing: .9 }, nationalTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 18, fontWeight: "800", marginTop: 1 }, nationalBody: { color: theme.colors.muted, fontSize: 9, lineHeight: 12, marginTop: 2 }, nationalIcon: { fontSize: 19 }, communityReviewCard: { minHeight: 92, marginTop: 6, marginBottom: 6, marginHorizontal: 1, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 18, borderWidth: 1, borderColor: "rgba(183,205,214,0.48)", backgroundColor: "#ffffff", flexDirection: "row", alignItems: "center", gap: 10, shadowColor: "#12382d", shadowOpacity: 0.10, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 }, communityReviewCardLight: { backgroundColor: "#ffffff", borderColor: "rgba(120,151,163,0.34)" }, communityReviewAvatarWrap: { width: 50, height: 50, borderRadius: 25, padding: 2.5, backgroundColor: "#12c989", shadowColor: "#0aa66d", shadowOpacity: 0.28, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 }, communityReviewAvatar: { width: 45, height: 45, borderRadius: 23, backgroundColor: "#ecfdf5" }, communityReviewAvatarImage: { borderRadius: 23 }, communityReviewAvatarFallback: { color: "#065f46", fontSize: 18, fontWeight: "900" }, communityReviewCopy: { flex: 1, minWidth: 0 }, communityReviewTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }, communityReviewName: { flex: 1, minWidth: 0, color: "#101820", fontSize: 13, lineHeight: 16, fontWeight: "900" }, communityReviewStars: { color: "#ffae00", fontSize: 11, letterSpacing: 0.3, fontWeight: "900" }, communityReviewLocation: { color: "#1ecf8d", fontSize: 10, lineHeight: 13, fontWeight: "900", marginTop: 2 }, communityReviewQuote: { color: "#1a1d22", fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: 4 }, communityReviewPill: { position: "absolute", alignSelf: "center", bottom: 5, width: 24, height: 6, borderRadius: 999, backgroundColor: "#12d69a", left: "50%", marginLeft: -12 }, communityReviewDots: { position: "absolute", left: 0, right: 0, bottom: 5, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 4 }, communityReviewDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: "rgba(15,23,42,0.18)" }, communityReviewDotActive: { width: 18, backgroundColor: "#12d69a" }, feedEndNote: { color: theme.colors.muted, fontSize: 11, lineHeight: 17, textAlign: "center", paddingHorizontal: 20, paddingVertical: 12 },
  relocationConnections: { marginTop: 12, marginBottom: 3, borderRadius: 18, borderWidth: 1, borderColor: "rgba(76, 202, 154, 0.46)", backgroundColor: "rgba(24, 73, 58, 0.30)", paddingVertical: 12 },
  relocationConnectionsLight: { backgroundColor: "#f4fffa", borderColor: "#a9e7cf" },
  affiliationPrompt: { position: "relative", overflow: "hidden", marginTop: 12, marginBottom: 3, borderRadius: 22, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel, padding: 18, gap: 11, shadowColor: "#000000", shadowOpacity: .16, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  affiliationPromptLight: { backgroundColor: "#fafffd", borderColor: "#b9f1d8" },
  affiliationPromptGlowOne: { position: "absolute", width: 230, height: 230, borderRadius: 115, top: -145, left: -54, backgroundColor: "rgba(255,255,255,.025)" },
  affiliationPromptGlowTwo: { position: "absolute", width: 260, height: 170, borderRadius: 130, bottom: -125, right: -60, backgroundColor: "rgba(255,255,255,.018)" },
  affiliationPromptHeader: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", zIndex: 1 },
  affiliationPromptLabel: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 38, paddingLeft: 5, paddingRight: 15, borderRadius: 20, backgroundColor: theme.colors.panel2 },
  affiliationPromptIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(24,184,132,.16)" },
  affiliationPromptIconText: { color: "#087b55", fontSize: 17, fontWeight: "900" },
  affiliationPromptEyebrow: { color: "#087b55", fontSize: 10, lineHeight: 13, fontWeight: "900", letterSpacing: 1.65 },
  affiliationPromptEyebrowLight: { color: "#11805d" },
  affiliationPromptTitle: { color: theme.colors.text, fontSize: 22, lineHeight: 27, fontWeight: "900", letterSpacing: -0.6, zIndex: 1 },
  affiliationPromptClose: { color: theme.colors.text, width: 42, height: 42, borderRadius: 21, textAlign: "center", textAlignVertical: "center", fontSize: 34, lineHeight: 38, fontWeight: "300", backgroundColor: theme.colors.panel2 },
  affiliationPromptBody: { color: theme.colors.muted, fontSize: 14, lineHeight: 20, fontWeight: "600", zIndex: 1 },
  affiliationPromptTypeRow: { flexDirection: "row", gap: 0, zIndex: 1, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 999, backgroundColor: theme.colors.panel2, padding: 3 },
  affiliationPromptType: { flex: 1, minHeight: 47, borderRadius: 999, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 7, backgroundColor: "transparent", paddingHorizontal: 10 },
  affiliationPromptTypeActive: { borderWidth: 1.5, borderColor: "#16c787", backgroundColor: "#d7faea", shadowColor: "#0fb77c", shadowOpacity: .18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  affiliationPromptTypeIcon: { color: "#66706f", fontSize: 19, lineHeight: 21, fontWeight: "900" },
  affiliationPromptTypeText: { color: "#596564", fontSize: 15, fontWeight: "900" },
  affiliationPromptTypeTextActive: { color: theme.colors.brand },
  affiliationPromptEntryRow: { flexDirection: "row", alignItems: "stretch", gap: 10, zIndex: 1 },
  affiliationPromptInputShell: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 17, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2, paddingHorizontal: 14 },
  affiliationPromptInput: { flex: 1, minWidth: 0, color: theme.colors.text, fontSize: 16, fontWeight: "700", paddingVertical: 0 },
  affiliationPromptInputIcon: { color: "#6a7774", fontSize: 21, fontWeight: "900" },
  affiliationPromptInputLight: { backgroundColor: "#fff", borderColor: "#d7e4e0", color: "#14221d" },
  affiliationPromptSave: { minWidth: 92, minHeight: 56, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "#08a96e", paddingHorizontal: 15, shadowColor: "#079766", shadowOpacity: .28, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  affiliationPromptSaveDisabled: { opacity: .45 },
  affiliationPromptSaveText: { color: "#fff", fontSize: 16, fontWeight: "900" },
  affiliationPromptSkipButton: { alignSelf: "flex-end", minHeight: 24, justifyContent: "center", paddingHorizontal: 3, zIndex: 1 },
  affiliationPromptSkip: { color: "#5d6866", fontSize: 13, fontWeight: "800", textDecorationLine: "underline" },
  peopleSuggestions: { position: "relative", overflow: "hidden", marginTop: 12, marginBottom: 3, borderRadius: 24, borderWidth: 1, borderColor: "rgba(109, 151, 255, 0.30)", backgroundColor: "#f9fbff", paddingVertical: 12, shadowColor: "#6f8cc7", shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  peopleDiscoveryTeaser: { marginTop: 8, borderRadius: 18, borderWidth: 1, borderColor: "#4e5853", backgroundColor: "#101111", overflow: "hidden", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 3, shadowColor: "#000", shadowOpacity: .24, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  // The feed parent has a standard 12px child gap. Pull this up so the trip
  // map reads as the continuation of the city header, not a detached card.
  // A slight breathing space below the city header, without restoring the
  // large detached gap the feed layout previously introduced.
  listedRideTime: { fontSize: 15, lineHeight: 21, fontWeight: "700", color: "#eff3f1" },
  listedRideRequests: { fontSize: 14, lineHeight: 21, fontWeight: "700", color: "#75e0b3" },
  listedRideSchedule: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 10 },
  activeRideAskCompact: { marginTop: 10 },
  activeRideAskMapShell: { position: "relative", zIndex: 1, marginTop: 0, marginBottom: 0, borderRadius: 18, backgroundColor: "#253231", shadowColor: "#000", shadowOpacity: .7, shadowRadius: 24, shadowOffset: { width: 0, height: 0 }, elevation: 11 },
  activeRideAskMap: { zIndex: 1, height: 240, overflow: "hidden", borderRadius: 18, backgroundColor: "#253231" },
  activeRideAskMapTopFade: { position: "absolute", zIndex: 2, left: 0, right: 0, top: 0, height: 58 },
  activeRideAskMapBottomFade: { position: "absolute", zIndex: 2, left: 0, right: 0, bottom: 0, height: 78 },
  activeRideMapHeader: { position: "absolute", zIndex: 3, left: 10, right: 10, top: 10, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 6 },
  activeRideAskMapStatus: { flexShrink: 1, minWidth: 0, borderRadius: 14, backgroundColor: "rgba(5,18,13,.84)", paddingHorizontal: 9, paddingVertical: 6 },
  driverMapStop: { bottom: 30, right: 132 },
  riderMapRoute: { flex: 1, minWidth: 0 },
  driverMapStopBadge: { flexShrink: 1, maxWidth: "100%", justifyContent: "center", minHeight: 26, paddingHorizontal: 8, borderRadius: 13, backgroundColor: "rgba(5,18,13,.84)" },
  riderMapStartHint: { color: "#dcf3e9", fontSize: 11, lineHeight: 15, marginTop: 2 },
  activeRideAskMapStatusText: { color: "#f0fff7", fontSize: 12, lineHeight: 16, fontWeight: "900" },
  activeRideAskPickupPin: { position: "absolute", zIndex: 4, left: 0, right: 0, top: "62%", alignItems: "center", justifyContent: "center" },
  activeRideAskPickupPinLabel: { color: "rgba(238,255,247,.82)", fontSize: 8, lineHeight: 10, letterSpacing: 1.35, fontWeight: "900", textShadowColor: "rgba(0,0,0,.8)", textShadowRadius: 4 },
  activeRideAskPickupPinValue: { color: "#ffffff", fontSize: 20, lineHeight: 24, letterSpacing: 3, fontWeight: "900", textShadowColor: "rgba(0,0,0,.82)", textShadowRadius: 5 },
  activeRideAskMapOpen: { maxWidth: "46%", borderRadius: 14, backgroundColor: "rgba(5,18,13,.84)", paddingHorizontal: 8, paddingVertical: 6 },
  activeRideAskDriverBadge: { position: "absolute", zIndex: 3, right: 10, bottom: 10, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 18, backgroundColor: "rgba(5,18,13,.90)", paddingLeft: 4, paddingRight: 4, paddingVertical: 4, shadowColor: "#000", shadowOpacity: .46, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 7 },
  activeRideAskDriverAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#bdebd8", borderWidth: 1.5, borderColor: "#eafff5" },
  activeRideAskDriverAvatarImage: { borderRadius: 15 },
  activeRideAskDriverInitials: { color: "#075638", fontSize: 11, lineHeight: 30, fontWeight: "900", textAlign: "center" },
  activeRideAskPlate: { position: "relative", minWidth: 82, maxWidth: 116, minHeight: 34, overflow: "hidden", alignItems: "center", justifyContent: "center", borderRadius: 7, borderWidth: 1.25, borderColor: "#183B76", backgroundColor: "#FDFEFC", paddingHorizontal: 11, paddingTop: 4, paddingBottom: 3, shadowColor: "#000", shadowOpacity: .24, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  activeRideAskPlateBolt: { position: "absolute", top: 4, width: 5, height: 3, borderRadius: 2, backgroundColor: "#D7D9D6", borderWidth: .5, borderColor: "#A9ACA8" },
  activeRideAskPlateBoltLeft: { left: 8 },
  activeRideAskPlateBoltRight: { right: 8 },
  activeRideAskPlateLabel: { color: "#183B76", fontSize: 6, lineHeight: 8, letterSpacing: 1.1, fontWeight: "900", textTransform: "uppercase" },
  activeRideAskPlateRule: { width: "72%", height: 1, borderRadius: 1, backgroundColor: "#F5A623", marginTop: 1, marginBottom: 1 },
  activeRideAskPlateText: { width: "100%", color: "#123A79", fontSize: 10, lineHeight: 12, letterSpacing: .8, textAlign: "center", fontWeight: "900" },
  activeRideSummary: { minHeight: 82, marginTop: 0, borderRadius: 18, borderWidth: 1, borderColor: "rgba(117,224,179,.28)", backgroundColor: "#17211e", flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 12 },
  activeRideSummaryCopy: { flex: 1, gap: 3 },
  activeRideSummaryTitle: { color: "#f1faf5", fontSize: 15, lineHeight: 19, fontWeight: "900" },
  activeRideSummaryText: { color: "#aebdb5", fontSize: 12, lineHeight: 16, fontWeight: "600" },
  activeRideSummaryAction: { color: "#75e0b3", fontSize: 12, lineHeight: 16, fontWeight: "900", textAlign: "right" },
  // The route arrow leads from the trip controls into the stop sequence.
  activeRideJourney: { marginTop: 8, zIndex: 4, overflow: "hidden", borderWidth: 1, borderColor: "rgba(123,158,146,.42)", borderRadius: 18, backgroundColor: "rgba(30,35,36,.98)", shadowColor: "#000", shadowOpacity: .3, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  activeRideJourneyHeader: { minHeight: 37, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(230,246,238,.17)" },
  activeRideJourneyRouteIcon: { marginRight: 6, color: "#54e1aa", fontSize: 19, lineHeight: 21, fontWeight: "900" },
  activeRideJourneyTitle: { color: "#f1f7f3", fontSize: 14, lineHeight: 18, fontWeight: "900" },
  activeRideJourneyRiderCount: { marginLeft: "auto", color: "#d0dad5", fontSize: 11, lineHeight: 15, fontWeight: "700" },
  activeRideJourneySubheader: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingTop: 7, paddingBottom: 3 },
  activeRideJourneySubTitle: { color: "#edf5f0", fontSize: 11, lineHeight: 15, fontWeight: "900" },
  activeRideJourneyOptimized: { color: "#a9b4af", fontWeight: "600" },
  activeRideJourneySwipe: { marginLeft: "auto", color: "#aebbb4", fontSize: 10, lineHeight: 13, fontWeight: "800" },
  // The driver controls are deliberately outside the horizontal scroller so
  // Start/Cancel stay in the same place while the stop cards are swiped.
  activeRideJourneyBody: { flexDirection: "row", alignItems: "stretch", minHeight: 121 },
  activeRideJourneyFixedActions: { width: 138, flexShrink: 0, justifyContent: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: "rgba(230,246,238,.16)", backgroundColor: "rgba(7,10,11,.22)" },
  activeRideJourneyPrimaryAction: { minHeight: 52, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(31,38,41,.96)", borderWidth: 1, borderColor: "rgba(221,232,226,.15)" },
  activeRideJourneyPrimaryActionText: { color: "#eff8f3", fontSize: 11, lineHeight: 14, fontWeight: "900", textAlign: "center" },
  activeRideJourneyCancelAction: { minHeight: 42, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(74,27,31,.42)" },
  activeRideJourneyCancelActionText: { color: "#ff9999", fontSize: 10, lineHeight: 13, fontWeight: "900", textAlign: "center" },
  activeRideJourneyStopsScroller: { flex: 1, minWidth: 0 },
  activeRideJourneyScroll: { paddingTop: 4, paddingBottom: 4, paddingLeft: 9, paddingRight: 14, gap: 0 },
  activeRideJourneyStop: { width: 168, minHeight: 113, borderRadius: 13, borderWidth: 1, borderColor: "rgba(225,235,230,.22)", backgroundColor: "rgba(51,55,57,.98)", padding: 8, shadowColor: "#000", shadowOpacity: .25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  activeRideJourneyStopCurrent: { borderWidth: 2, borderColor: "#39e5aa", backgroundColor: "rgba(23,45,39,.99)" },
  activeRideJourneyStopSoftened: { opacity: .4, transform: [{ scale: .94 }] },
  activeRideJourneyStopTopline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  activeRideJourneyStopNumber: { overflow: "hidden", paddingHorizontal: 6, paddingVertical: 3, borderRadius: 9, backgroundColor: "rgba(11,14,15,.42)", color: "#e3eae6", fontSize: 7, lineHeight: 9, fontWeight: "900", letterSpacing: .4 },
  activeRideJourneyCurrentMark: { width: 16, height: 16, overflow: "hidden", borderRadius: 8, backgroundColor: "#45e7ad", color: "#073827", fontSize: 10, lineHeight: 16, fontWeight: "900", textAlign: "center" },
  activeRideJourneyIdentity: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
  activeRideJourneyAvatar: { width: 42, height: 42, borderRadius: 21, flexShrink: 0, backgroundColor: "#cbeee0", borderWidth: 1, borderColor: "#ecfff6", alignItems: "center", justifyContent: "center" },
  activeRideJourneyAvatarImage: { borderRadius: 20 },
  activeRideJourneyInitials: { color: "#075638", fontSize: 12, lineHeight: 40, fontWeight: "900", textAlign: "center" },
  activeRideJourneyStopCopy: { flex: 1, minWidth: 0 },
  activeRideJourneyStopName: { color: "#f2fbf6", fontSize: 11, lineHeight: 14, fontWeight: "900" },
  activeRideJourneyStopLocation: { marginTop: 5, color: "#d2dbd6", fontSize: 9, lineHeight: 12, fontWeight: "700" },
  activeRideJourneyState: { alignSelf: "flex-start", marginTop: 5, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 9, backgroundColor: "rgba(229,235,232,.17)" },
  activeRideJourneyStateCurrent: { backgroundColor: "#1e67bc" },
  activeRideJourneyStateText: { color: "#edf3f0", fontSize: 8, lineHeight: 10, fontWeight: "900" },
  activeRideJourneyStateTextCurrent: { color: "#eef6ff" },
  activeRideJourneyContactRow: { marginTop: 5, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,.15)", paddingTop: 4 },
  activeRideJourneyContact: { flexDirection: "row", alignItems: "center", gap: 3, paddingVertical: 1 },
  activeRideJourneyContactText: { color: "#eef5f1", fontSize: 8, lineHeight: 11, fontWeight: "800" },
  activeRideJourneyConnector: { width: 14, alignSelf: "center", flexDirection: "row", alignItems: "center" },
  activeRideJourneyConnectorLine: { flex: 1, height: 1, borderRadius: 1, backgroundColor: "#6fe4b7" },
  activeRideJourneyConnectorArrow: { color: "#7cecc1", fontSize: 16, lineHeight: 17, fontWeight: "700", marginLeft: -1 },
  activeRideJourneyDots: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingBottom: 5 },
  activeRideJourneyDot: { width: 6, height: 6, borderRadius: 4, backgroundColor: "rgba(223,235,228,.36)" },
  activeRideJourneyDotActive: { width: 15, backgroundColor: "#49e9ae" },
  activeRideJourneyNextSummary: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(230,246,238,.2)", paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8 },
  activeRideJourneyNextTitle: { color: "#f1f7f3", fontSize: 11, lineHeight: 14, fontWeight: "900" },
  activeRideJourneyNextLocation: { marginTop: 1, color: "#c1ccc6", fontSize: 9, lineHeight: 12, fontWeight: "600" },
  activeRideJourneyNextEta: { color: "#47e8ad", fontSize: 10, lineHeight: 13, fontWeight: "900", textAlign: "right" },
  activeRideAskActions: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 7 },
  activeRidePickupSequence: { flexDirection: "row", gap: 6, marginTop: 7 },
  activeRidePickupSequenceItem: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 10, backgroundColor: "rgba(31,39,36,.84)", paddingHorizontal: 8, paddingVertical: 7 },
  activeRidePickupSequenceCurrent: { backgroundColor: "rgba(22,115,79,.44)", borderWidth: 1, borderColor: "rgba(104,239,172,.55)" },
  activeRidePickupSequenceOrder: { color: "#8df0bf", fontSize: 11, fontWeight: "900" },
  activeRidePickupSequenceText: { flex: 1, minWidth: 0, color: "#edf8f2", fontSize: 11, fontWeight: "800" },
  activeRideAskAction: { flexGrow: 1, flexBasis: "30%", minHeight: 39, borderRadius: 12, backgroundColor: "rgba(24,28,31,.88)", alignItems: "center", justifyContent: "center", paddingHorizontal: 10, shadowColor: "#000", shadowOpacity: .36, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  activeRideAskActionText: { color: "#f7fffb", fontSize: 13, fontWeight: "900" },
  activeRideAskCancelAction: { backgroundColor: "rgba(36,20,22,.90)" },
  activeRideAskCancelText: { color: "#ff8a8a", fontSize: 11, fontWeight: "900" },
  activeRideAskMapMetaRow: { position: "absolute", zIndex: 3, left: 10, right: 138, bottom: 12, flexDirection: "row", alignItems: "center" },
  activeRideAskDistance: { minWidth: 0, color: "#f0fff7", fontSize: 12, lineHeight: 16, fontWeight: "900", textShadowColor: "rgba(0,0,0,.82)", textShadowRadius: 4 },
  activeRideAskOpenMaps: { color: "#8cf3c2", fontSize: 12, lineHeight: 16, fontWeight: "900", textShadowColor: "rgba(0,0,0,.82)", textShadowRadius: 4 },
  driverPinModalBackdrop: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,.72)" },
  driverPinModalCard: { borderRadius: 26, backgroundColor: "rgba(28,33,37,.985)", borderWidth: 1, borderColor: "rgba(215,228,235,.18)", paddingHorizontal: 24, paddingTop: 23, paddingBottom: 20, shadowColor: "#000", shadowOpacity: .7, shadowRadius: 28, shadowOffset: { width: 0, height: 13 }, elevation: 16 },
  driverPinModalEyebrow: { color: "#96a7b0", fontSize: 10, lineHeight: 14, letterSpacing: 1.8, fontWeight: "900" },
  driverPinModalTitle: { marginTop: 6, color: "#f7fffb", fontSize: 25, lineHeight: 31, fontWeight: "900", textAlign: "left", letterSpacing: -.35 },
  driverArrivalRiderIdentity: { marginTop: 17, flexDirection: "row", alignItems: "center", gap: 13, minWidth: 0 },
  driverArrivalRiderAvatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: "#2d343a", borderWidth: 1.5, borderColor: "rgba(228,239,244,.7)", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: .42, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 7 },
  driverArrivalRiderAvatarImage: { borderRadius: 30 },
  driverArrivalRiderInitials: { color: "#f6fbff", fontSize: 21, fontWeight: "900" },
  driverArrivalRiderCopy: { flex: 1, minWidth: 0 },
  driverArrivalRiderName: { color: "#f8fbfd", fontSize: 19, lineHeight: 24, fontWeight: "900" },
  driverPinModalCopy: { marginTop: 3, color: "#b9c1c8", fontSize: 14, lineHeight: 20, fontWeight: "600" },
  driverPinModalInput: { marginTop: 18, minHeight: 56, borderRadius: 15, borderWidth: 1, borderColor: "#4c7766", backgroundColor: "#0c1511", color: "#ffffff", textAlign: "center", fontSize: 26, letterSpacing: 9, fontWeight: "900" },
  driverPinModalActions: { flexDirection: "row", gap: 9, marginTop: 14 },
  driverArrivalContactActions: { flexDirection: "row", justifyContent: "center", gap: 36, marginTop: 19, marginBottom: 18 },
  driverArrivalContactAction: { minWidth: 66, minHeight: 46, alignItems: "center", justifyContent: "center", gap: 6 },
  arrivalPhoneIcon: { width: 20, height: 20, transform: [{ rotate: "-42deg" }], alignItems: "center", justifyContent: "center" },
  arrivalPhoneReceiverStem: { width: 9, height: 15, borderWidth: 1.8, borderColor: "#b9cad3", borderRadius: 5 },
  arrivalPhoneReceiverTop: { position: "absolute", top: 1, left: 3, width: 9, height: 5, borderRadius: 2, backgroundColor: "#b9cad3" },
  arrivalPhoneReceiverBottom: { position: "absolute", bottom: 1, right: 3, width: 9, height: 5, borderRadius: 2, backgroundColor: "#b9cad3" },
  arrivalMessageIcon: { width: 20, height: 16, borderWidth: 1.8, borderColor: "#b9cad3", borderRadius: 5, position: "relative" },
  arrivalMessageTail: { position: "absolute", left: 3, bottom: -4, width: 6, height: 6, borderLeftWidth: 1.8, borderBottomWidth: 1.8, borderColor: "#b9cad3", backgroundColor: "#1c2125", transform: [{ rotate: "-45deg" }] },
  driverArrivalContactText: { color: "#c3d0d7", fontSize: 12, lineHeight: 16, fontWeight: "800" },
  driverArrivalCancelRide: { alignSelf: "center", minHeight: 38, paddingHorizontal: 18, justifyContent: "center", marginTop: 12 },
  driverArrivalCancelRideText: { color: "#ff9a9a", fontSize: 14, fontWeight: "800" },
  driverArrivalLater: { alignSelf: "center", minHeight: 38, paddingHorizontal: 18, justifyContent: "center", marginTop: 5 },
  driverPinCancel: { flex: 1, minHeight: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#29312e" },
  driverPinCancelText: { color: "#e7eee9", fontSize: 15, fontWeight: "800" },
  driverPinConfirm: { minHeight: 54, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#1bc28c", shadowColor: "#0c5e45", shadowOpacity: .32, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 5 },
  driverPinConfirmDisabled: { opacity: .45 },
  driverPinConfirmText: { color: "#062d22", fontSize: 16, fontWeight: "900" },
  kamareddyRideNotice: { minHeight: 174, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  kamareddyRideTop: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 14 },
  kamareddyRideCarImage: { width: 58, height: 48, flexShrink: 0 },
  kamareddyRideCopy: { flex: 1, minWidth: 0 },
  kamareddyRideTitle: { color: "#f2f5f3", fontSize: 20, lineHeight: 25, letterSpacing: -.35, fontWeight: "800" },
  kamareddyRideSubtitle: { color: "#aeb8b3", fontSize: 14, lineHeight: 19, fontWeight: "500", marginTop: 2 },
  kamareddyRideNext: { width: 37, height: 37, marginLeft: 4, alignItems: "center", justifyContent: "center", borderRadius: 19, backgroundColor: "rgba(112,219,178,.10)" },
  kamareddyRideNextText: { color: "#72dbb2", fontSize: 28, lineHeight: 29, fontWeight: "500", marginTop: -2 },
  kamareddyRideGrid: { gap: 7, marginTop: 11 },
  kamareddyRideRouteRow: { flexDirection: "row", alignItems: "center" },
  kamareddyRideRoute: { flex: 1, minWidth: 0, minHeight: 22, justifyContent: "center", paddingRight: 8 },
  kamareddyRideRouteLabel: { color: "#c4efda", fontSize: 13, lineHeight: 18, fontWeight: "700" },
  kamareddyRideBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 11 },
  kamareddyRideFooter: { flex: 1, minWidth: 0, color: "#aeb8b3", fontSize: 14, lineHeight: 20, letterSpacing: -.05, fontWeight: "500" },
  kamareddyRideCta: { minHeight: 34, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 17, backgroundColor: "rgba(112,219,178,.12)", paddingHorizontal: 11 },
  kamareddyRideCtaText: { color: "#72dbb2", fontSize: 12, lineHeight: 16, fontWeight: "800" },
  kamareddyRideCtaArrow: { color: "#72dbb2", fontSize: 19, lineHeight: 20, fontWeight: "700", marginTop: -1 },
  kamareddyRideDots: { height: 8, marginTop: 7, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  kamareddyRideDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: "#52605a" },
  kamareddyRideDotActive: { width: 13, backgroundColor: "#72dbb2" },
  kamareddyNotice: { minHeight: 78, marginTop: 10, borderRadius: 18, borderWidth: 1, borderColor: "rgba(255,255,255,.12)", backgroundColor: "#181a19", overflow: "hidden", flexDirection: "row", alignItems: "center", paddingHorizontal: 16, shadowColor: "#000", shadowOpacity: .22, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  kamareddyNoticeLight: { backgroundColor: "#ffffff", borderColor: "rgba(15,23,42,.10)", shadowColor: "#101828", shadowOpacity: .10 },
  kamareddyNoticeAccent: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4, backgroundColor: "#ff8b19" },
  kamareddyNoticeCopy: { flex: 1, minWidth: 0, paddingLeft: 2 },
  kamareddyNoticeEyebrow: { color: "#ef9e3c", fontSize: 9, lineHeight: 13, letterSpacing: 1.25, fontWeight: "900" },
  kamareddyNoticeTitle: { color: "#f4f7f5", fontSize: 18, lineHeight: 23, fontWeight: "800", marginTop: 2 },
  kamareddyNoticeTitleLight: { color: "#151719" },
  kamareddyNoticeBody: { color: "#aeb8b3", fontSize: 12, lineHeight: 16, fontWeight: "600", marginTop: 2 },
  kamareddyNoticeBodyLight: { color: "#66726c" },
  kamareddyNoticeMark: { fontSize: 28, marginLeft: 14 },
  peopleDiscoverySheen: { ...StyleSheet.absoluteFillObject, flexDirection: "row" },
  peopleDiscoverySheenStop: { flex: 1, height: "100%" },
  peopleDiscoveryIntro: { minHeight: 78, flexDirection: "row", alignItems: "flex-start" },
  peopleDiscoveryCopy: { flex: 1, minWidth: 0, paddingRight: 8 },
  peopleDiscoveryCardEyebrow: { color: "#b7c9c0", fontSize: 10, lineHeight: 14, letterSpacing: .45, fontWeight: "600" },
  peopleDiscoveryHeading: { color: "#f6f7f6", fontSize: 20, lineHeight: 24, letterSpacing: -.35, fontWeight: "700", marginTop: 5 },
  peopleDiscoveryDescription: { color: "#b9c1bd", fontSize: 12, lineHeight: 15, fontWeight: "400", marginTop: 3 },
  peopleDiscoveryReason: { position: "absolute", right: 36, top: 9, width: 260, alignItems: "flex-end", gap: 3 },
  peopleDiscoveryReasonPill: { maxWidth: "100%", borderRadius: 999, backgroundColor: "#0a684d", paddingHorizontal: 8, paddingVertical: 3 },
  peopleDiscoveryReasonText: { color: "#effaf4", fontSize: 9, lineHeight: 12, fontWeight: "800" },
  peopleDiscoveryMapArt: { width: 78, height: 72, marginTop: -1, marginRight: -12, position: "relative", alignItems: "center", justifyContent: "center" },
  peopleDiscoveryMapPerson: { position: "absolute", zIndex: 2, width: 27, height: 27, borderRadius: 14, borderWidth: 1.5, borderColor: "#dff4e9", backgroundColor: "#afd8c6", shadowColor: "#000", shadowOpacity: .20, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  peopleDiscoveryMapPerson0: { right: -18, top: 3, zIndex: 3, width: 56, height: 56, borderRadius: 28 },
  peopleDiscoveryMapPerson1: { left: 19, top: 47, zIndex: 2, width: 32, height: 32, borderRadius: 16 },
  peopleDiscoveryMapPersonImage: { borderRadius: 999 },
  peopleDiscoveryMapPersonInitials: { color: "#155940", fontSize: 10, lineHeight: 28, fontWeight: "900", textAlign: "center" },
  peopleDiscoveryDivider: { height: StyleSheet.hairlineWidth, backgroundColor: "#4a5650", marginTop: 3 },
  peopleDiscoveryAction: { minHeight: 40, flexDirection: "row", alignItems: "center" },
  peopleDiscoveryActionIcon: { color: "#bcebd8", fontSize: 23, lineHeight: 24, marginRight: 11 },
  peopleDiscoveryActionText: { flex: 1, color: "#eff3f1", fontSize: 17, lineHeight: 22, fontWeight: "600" },
  peopleDiscoveryActionArrow: { color: "#eff3f1", fontSize: 30, lineHeight: 30, fontWeight: "300", marginTop: -2 },
  peopleDiscoveryRideRoutes: { paddingVertical: 6, gap: 3 },
  peopleDiscoveryTeaserLight: { backgroundColor: "#f8fbff", borderColor: "#cfdbff" },
  peopleDiscoveryTeaserDark: { backgroundColor: "#151515", borderColor: "rgba(255,255,255,.10)", shadowColor: "#000000", shadowOpacity: .28, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  peopleDiscoveryTeaserTop: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 20 },
  peopleDiscoveryTeaserAvatars: { width: 104, height: 48, flexDirection: "row", alignItems: "center", paddingLeft: 1 },
  peopleDiscoveryTeaserAvatarWrap: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: "#1dc58c", backgroundColor: "#ffffff", padding: 2, shadowColor: "#0f8d64", shadowOpacity: .18, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  peopleDiscoveryTeaserAvatarOverlap: { marginLeft: -10 },
  peopleDiscoveryTeaserAvatar: { width: "100%", height: "100%", borderRadius: 21, backgroundColor: "#d7f8e9" },
  peopleDiscoveryTeaserAvatarImage: { borderRadius: 21 },
  peopleDiscoveryTeaserInitials: { color: "#087254", fontSize: 15, fontWeight: "900", textAlign: "center", lineHeight: 44 },
  peopleDiscoveryTeaserMore: { width: 31, height: 31, marginLeft: -8, alignItems: "center", justifyContent: "center", borderRadius: 16, borderWidth: 2, borderColor: "#ffffff", backgroundColor: "#5577eb", zIndex: 3 },
  peopleDiscoveryTeaserMoreText: { color: "#ffffff", fontSize: 10, fontWeight: "900" },
  peopleDiscoveryTeaserCopy: { flex: 1, minWidth: 0 },
  peopleDiscoveryTeaserEyebrow: { color: "#6688f1", fontSize: 8, letterSpacing: 1.1, fontWeight: "900" },
  peopleDiscoveryTeaserTitle: { color: "#14201f", marginTop: 2, fontSize: 16, lineHeight: 19, fontWeight: "900" },
  peopleDiscoveryTeaserBody: { color: "#172b25", marginTop: 4, fontSize: 13, lineHeight: 18, fontWeight: "700", letterSpacing: -0.1 },
  peopleDiscoveryTeaserBodyDark: { color: "#dbece4" },
  peopleDiscoveryTeaserSearchIcon: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20, borderWidth: 1.25, borderColor: "#a9bcf8", backgroundColor: "#ffffff" },
  peopleDiscoveryTeaserSearchIconDark: { borderColor: "#33413d", backgroundColor: "#202827" },
  peopleDiscoveryTeaserSearchIconText: { color: "#4b68ce", fontSize: 25, lineHeight: 27, fontWeight: "900" },
  peopleDiscoveryTeaserActions: { marginTop: 16 },
  peopleDiscoveryTeaserMapAction: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 22, backgroundColor: "#18c18a", paddingHorizontal: 10 },
  peopleDiscoveryTeaserMapActionIcon: { width: 22, height: 22 },
  peopleDiscoveryTeaserMapActionText: { color: "#062f23", fontSize: 11, fontWeight: "900" },
  peopleDiscoveryTeaserMapActionArrow: { color: "#062f23", fontSize: 20, lineHeight: 21, fontWeight: "800", marginTop: -2 },
  peopleDiscoveryArtworkCard: { position: "relative", width: "100%", aspectRatio: 1210 / 1300, overflow: "hidden", borderRadius: 24, backgroundColor: "#f8faff" },
  peopleDiscoveryArtworkImage: { width: "100%", height: "100%", borderRadius: 24, transform: [{ scale: 1.025 }] },
  peopleDiscoveryArtworkMapAction: { position: "absolute", left: "17%", top: "39%", width: "33%", height: "7%", borderRadius: 999 },
  peopleDiscoveryArtworkSearchAction: { position: "absolute", left: "52%", top: "39%", width: "34%", height: "7%", borderRadius: 999 },
  peopleDiscoveryArtworkAvatarMotion: { position: "absolute", width: "13.7%", aspectRatio: 1, zIndex: 2 },
  // Centres match the three green endpoints in the supplied map artwork.
  peopleDiscoveryArtworkAvatar0: { left: "17.7%", top: "62.6%" },
  peopleDiscoveryArtworkAvatar1: { left: "43.1%", top: "74.0%" },
  peopleDiscoveryArtworkAvatar2: { right: "17.7%", top: "62.6%" },
  peopleDiscoveryArtworkAvatarTap: { flex: 1, borderRadius: 999, borderWidth: 2.5, borderColor: "#12be7e", backgroundColor: "#ffffff", padding: 2, shadowColor: "#07a970", shadowOpacity: .27, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  peopleDiscoveryArtworkAvatar: { width: "100%", height: "100%", borderRadius: 999, backgroundColor: "#d9f9ea" },
  peopleDiscoveryArtworkAvatarImage: { borderRadius: 999 },
  peopleDiscoveryArtworkAvatarInitials: { color: "#087254", fontSize: 16, fontWeight: "900" },
  peopleDiscoveryArtworkAvatarPulse: { position: "absolute", width: 10, height: 10, right: -3, bottom: -1, borderRadius: 6, borderWidth: 1.5, borderColor: "#ffffff", backgroundColor: "#6c86ec" },
  peopleDiscoveryArtworkTag: { position: "absolute", top: "106%", left: "50%", width: 116, minHeight: 20, marginLeft: -58, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: "rgba(255,255,255,.93)", paddingHorizontal: 6, shadowColor: "#47608b", shadowOpacity: .14, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  peopleDiscoveryArtworkTagText: { color: "#087a58", fontSize: 8, lineHeight: 11, fontWeight: "900", textAlign: "center" },
  peopleDiscoveryArtwork: { position: "absolute", width: "100%", height: "118%", top: -74, left: 0, opacity: 0.82 },
  peopleDiscoveryArtworkWash: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(250, 252, 255, 0.56)" },
  peopleSuggestionsLight: { backgroundColor: "#f9fbff", borderColor: "#d8e4ff", shadowColor: "#667db8", shadowOpacity: 0.10 },
  peopleNetworkScreen: { flex: 1, backgroundColor: theme.colors.bg }, peopleNetworkScreenLight: { backgroundColor: "#f7f9fb" },
  peopleNetworkHeader: { minHeight: 92, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingTop: 15, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.line },
  peopleNetworkSearch: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 7, marginHorizontal: 12, marginTop: 10, paddingHorizontal: 13, borderWidth: 1, borderColor: "rgba(79, 199, 157, .35)", borderRadius: 14, backgroundColor: "rgba(255,255,255,.06)" }, peopleNetworkSearchLight: { backgroundColor: "#fff", borderColor: "#cfe3da" }, peopleNetworkSearchIcon: { color: theme.colors.brand, fontSize: 22, lineHeight: 23, fontWeight: "900" }, peopleNetworkSearchInput: { flex: 1, minWidth: 0, color: theme.colors.text, fontSize: 13, fontWeight: "700" }, peopleNetworkSearchClear: { color: theme.colors.muted, fontSize: 22, lineHeight: 24 },
  peopleNetworkTabs: { flexDirection: "row", gap: 6, paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: theme.colors.line }, peopleNetworkTab: { flex: 1, minHeight: 35, alignItems: "center", justifyContent: "center", borderRadius: 18, backgroundColor: theme.colors.panel2, paddingHorizontal: 5 }, peopleNetworkTabActive: { backgroundColor: theme.colors.brand }, peopleNetworkTabText: { color: theme.colors.muted, fontSize: 10, fontWeight: "900" }, peopleNetworkTabTextActive: { color: "#06291e" },
  peopleNetworkList: { flexGrow: 1, gap: 8, padding: 12, paddingBottom: 96 }, peopleNetworkEmpty: { alignItems: "center", gap: 8, paddingHorizontal: 24, paddingVertical: 42 }, peopleNetworkEmptyTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900", textAlign: "center" }, peopleNetworkEmptyCopy: { color: theme.colors.muted, fontSize: 13, lineHeight: 19, fontWeight: "600", textAlign: "center" },
  peopleNetworkPrimary: { minHeight: 46, marginTop: 7, alignSelf: "stretch", alignItems: "center", justifyContent: "center", borderRadius: 23, backgroundColor: theme.colors.brand }, peopleNetworkPrimaryText: { color: "#06291e", fontSize: 13, fontWeight: "900" },
  peopleNetworkPerson: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 11, borderRadius: 16, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel, paddingHorizontal: 11, paddingVertical: 9 }, peopleNetworkPersonLight: { borderColor: "#e1e7ec", backgroundColor: "#fff" }, peopleNetworkAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#d8f7e8" }, peopleNetworkAvatarImage: { borderRadius: 22 }, peopleNetworkInitials: { color: "#087254", fontSize: 15, fontWeight: "900" }, peopleNetworkName: { color: theme.colors.text, fontSize: 14, fontWeight: "900" }, peopleNetworkReason: { color: "#5c74d9", marginTop: 3, fontSize: 11, fontWeight: "800" }, peopleNetworkArrow: { color: theme.colors.brand, fontSize: 26, lineHeight: 28 }, peopleNetworkConnectionState: { color: "#0b8b62", fontSize: 10, fontWeight: "900" },
  peopleNetworkMapButton: { minHeight: 52, alignItems: "center", justifyContent: "center", marginHorizontal: 12, marginBottom: 16, borderRadius: 16, backgroundColor: "#12382e" }, peopleNetworkMapButtonText: { color: "#bdf6dc", fontSize: 14, fontWeight: "900" },
  peopleDiscoveryBubbles: { ...StyleSheet.absoluteFillObject, overflow: "hidden" },
  peopleDiscoveryBubble: { position: "absolute", borderRadius: 999, backgroundColor: "#7d9dff" },
  peopleDiscoveryBubbleOne: { width: 142, height: 142, right: -57, top: -75, opacity: 0.42 },
  peopleDiscoveryBubbleTwo: { width: 90, height: 90, left: -47, bottom: -50, opacity: 0.32 },
  peopleDiscoveryBubbleThree: { width: 28, height: 28, right: 30, bottom: 33, opacity: 0.38 },
  peopleMapReopen: { minHeight: 46, marginHorizontal: 10, marginTop: 10, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, borderWidth: 1, borderColor: "rgba(123, 151, 255, .40)", backgroundColor: "rgba(245,248,255,.78)", paddingHorizontal: 12 },
  peopleMapReopenLight: { backgroundColor: "rgba(255,255,255,.74)", borderColor: "#d8e1fb" },
  peopleMapReopenIcon: { color: "#5579ee", fontSize: 15, fontWeight: "900" },
  peopleMapReopenText: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  peopleMapReopenHint: { flex: 1, color: theme.colors.muted, fontSize: 10, fontWeight: "700" },
  peopleMapReopenChevron: { color: "#20ad7d", fontSize: 22, lineHeight: 23, fontWeight: "700" },
  peopleDiscoveryContent: { position: "relative", zIndex: 1 },
  peopleDiscoveryEyebrow: { color: "#7797ff", fontSize: 8, lineHeight: 10, fontWeight: "900", letterSpacing: 1.05, marginBottom: 2 },
  floatingPeopleStage: { position: "relative", height: 282, marginTop: 8, overflow: "hidden" },
  // The centred preview avatar sits lower than the two side avatars. Keep
  // enough room for its name and the "why you see this" line to stay tappable.
  floatingPeopleStageCompact: { position: "relative", height: 151, marginHorizontal: 12, marginBottom: 6, overflow: "hidden" },
  floatingPeopleEmpty: { minHeight: 112, justifyContent: "center", paddingHorizontal: 24 },
  floatingPeopleEmptyText: { color: theme.colors.muted, fontSize: 12, lineHeight: 18, textAlign: "center" },
  floatingPerson: { position: "absolute", alignItems: "center" },
  floatingPersonTap: { alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(77, 221, 172, 0.95)", backgroundColor: "rgba(10, 61, 51, 0.92)", shadowColor: "#0c7e5d", shadowOpacity: 0.30, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  floatingPersonTapLight: { borderColor: "#20c995", backgroundColor: "#ffffff", shadowColor: "#339b7d", shadowOpacity: 0.23 },
  floatingPersonAvatar: { backgroundColor: "#d8f7e8" },
  floatingPersonInitials: { color: "#087254", fontSize: 17, fontWeight: "900" },
  floatingPersonStatus: { position: "absolute", right: -1, bottom: 2, width: 25, height: 25, borderRadius: 13, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#6685ef", backgroundColor: "#ffffff", shadowColor: "#244b40", shadowOpacity: .14, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  floatingPersonStatusText: { fontSize: 12, lineHeight: 14 },
  floatingPersonNameTag: { width: "100%", minHeight: 35, marginTop: 6, alignItems: "center", paddingHorizontal: 4 },
  floatingPersonNameTagLight: {},
  floatingPersonName: { width: "100%", color: "#17231e", fontSize: 11, lineHeight: 13, fontWeight: "900", textAlign: "center" },
  floatingPersonReason: { width: "100%", color: "#087254", fontSize: 10, lineHeight: 12, fontWeight: "800", textAlign: "center", marginTop: 2 },
  floatingPersonDismiss: { position: "absolute", right: 0, top: -3, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.48)", backgroundColor: "rgba(23,31,47,0.84)" },
  floatingPersonDismissText: { color: "#ffffff", fontSize: 16, lineHeight: 18, fontWeight: "500" },
  peopleDiscoveryInlineGuide: { position: "relative", marginTop: 2, marginHorizontal: 12, marginBottom: 5, borderRadius: 21, borderWidth: 1.25, borderColor: "#cbd9ff", backgroundColor: "#ffffff", padding: 13, shadowColor: "#89a4e4", shadowOpacity: 0.08, shadowRadius: 9, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  peopleDiscoveryInlineGuideLight: { borderColor: "#cfddff", backgroundColor: "rgba(255,255,255,0.91)" },
  peopleDiscoveryInlineGuideRow: { minHeight: 108, flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 3 },
  peopleDiscoveryGuidePair: { width: 91, height: 91, position: "relative", alignItems: "center", justifyContent: "center" },
  peopleDiscoveryGuideAvatarWrap: { position: "absolute", left: 1, top: 10, width: 59, height: 59, borderRadius: 30, padding: 3, borderWidth: 2, borderColor: "#2ecb99", backgroundColor: "#ffffff" },
  peopleDiscoveryGuideAvatarSecond: { left: 33, top: 22, borderColor: "#8ca7ff" },
  peopleDiscoveryGuideAvatar: { width: 49, height: 49, borderRadius: 25, backgroundColor: "#d8f7e8" },
  peopleDiscoveryGuideAvatarImage: { borderRadius: 25 },
  peopleDiscoveryGuideAvatarInitials: { color: "#087254", fontSize: 16, fontWeight: "900" },
  peopleDiscoveryGuidePairLink: { position: "absolute", left: 36, top: 56, width: 23, height: 23, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#0e3028", backgroundColor: "#f7bd1d", zIndex: 3 },
  peopleDiscoveryGuidePairLinkText: { color: "#503900", fontSize: 12, lineHeight: 14, fontWeight: "900" },
  peopleDiscoveryInlineGuideCopy: { flex: 1, minWidth: 0 },
  peopleDiscoveryInlineGuideEyebrow: { color: "#6688f1", fontSize: 9, fontWeight: "900", letterSpacing: 1.35 },
  peopleDiscoveryInlineGuideTitle: { color: "#14201f", fontSize: 18, lineHeight: 21, fontWeight: "900", marginTop: 2, letterSpacing: -0.3 },
  peopleDiscoveryInlineGuideBody: { color: "#687572", fontSize: 10, lineHeight: 14, marginTop: 3, fontWeight: "600" },
  peopleDiscoveryInlineGuideActions: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 8 }, peopleDiscoveryInlineGuideAction: { alignSelf: "flex-start", minHeight: 32, justifyContent: "center", borderRadius: 16, backgroundColor: "#19c38d", paddingHorizontal: 12, shadowColor: "#11966d", shadowOpacity: .18, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 }, peopleDiscoveryInlineGuideSearchAction: { minHeight: 32, justifyContent: "center", borderRadius: 16, borderWidth: 1.25, borderColor: "#a2b8ff", backgroundColor: "#ffffff", paddingHorizontal: 12 }, peopleDiscoveryInlineGuideSearchActionText: { color: "#4b68ce", fontSize: 11, fontWeight: "900" },
  peopleDiscoveryInlineGuideActionText: { color: "#063427", fontSize: 11, fontWeight: "900" },
  peopleDiscoveryInlineGuideClose: { position: "absolute", top: 8, right: 8, width: 25, height: 25, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: "rgba(255,255,255,0.12)", zIndex: 4 },
  peopleDiscoveryInlineGuideCloseText: { color: "#d6e1f6", fontSize: 21, lineHeight: 24, fontWeight: "500" },
  peopleMapScreen: { flex: 1, backgroundColor: theme.colors.bg },
  peopleMapScreenLight: { backgroundColor: "#f6f8fb" },
  peopleMapHeader: { minHeight: 150, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, overflow: "hidden", paddingHorizontal: 26, paddingTop: 29, paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: "#e1e7f1", backgroundColor: "#ffffff" },
  peopleMapHeaderCopy: { flex: 1, minWidth: 0, alignSelf: "stretch" },
  peopleMapHeaderScene: { position: "absolute", left: 176, right: 0, bottom: 0, height: 76, opacity: .76 },
  peopleMapHeaderHillOne: { position: "absolute", width: 180, height: 96, borderRadius: 90, left: 10, bottom: -55, backgroundColor: "#d9f1df", transform: [{ rotate: "-10deg" }] },
  peopleMapHeaderHillTwo: { position: "absolute", width: 190, height: 86, borderRadius: 90, right: -28, bottom: -54, backgroundColor: "#bfebc8", transform: [{ rotate: "8deg" }] },
  peopleMapHeaderTreeOne: { position: "absolute", width: 15, height: 42, borderRadius: 12, right: 80, bottom: 15, backgroundColor: "#5da66b" },
  peopleMapHeaderTreeTwo: { position: "absolute", width: 12, height: 34, borderRadius: 10, right: 48, bottom: 12, backgroundColor: "#75b879" },
  peopleMapHeaderHome: { position: "absolute", width: 34, height: 25, borderRadius: 4, right: 104, bottom: 12, backgroundColor: "#ffffff", borderWidth: 1, borderColor: "#a3d5ab" },
  peopleMapEyebrow: { color: "#25935f", fontSize: 10, fontWeight: "900", letterSpacing: 2.1 },
  peopleMapTitle: { color: "#142b24", fontSize: 24, lineHeight: 28, fontWeight: "800", marginTop: 3 },
  peopleMapSubtitle: { color: "#6d756f", fontSize: 14, lineHeight: 18, fontWeight: "500", marginTop: 4 },
  peopleMapSavedProfile: { alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: "auto", paddingLeft: 9, paddingRight: 7, paddingVertical: 4, borderRadius: 9, backgroundColor: "#e6f7ee", overflow: "hidden" },
  peopleMapSavedProfileText: { flexShrink: 1, color: "#167c58", fontSize: 11, lineHeight: 15, fontWeight: "800" },
  peopleMapSavedProfileEdit: { color: "#0c7050", fontSize: 10, lineHeight: 14, fontWeight: "900", textDecorationLine: "underline" },
  peopleMapClose: { width: 46, height: 46, alignItems: "center", justifyContent: "center", borderRadius: 23, backgroundColor: "#f2f5f3", zIndex: 1 },
  peopleMapCloseText: { color: "#173b31", fontSize: 25, lineHeight: 28 },
  peopleMapCanvas: { flex: 1, overflow: "hidden", backgroundColor: "#dce8e2" },
  peopleMapMoveSuggestion: { position: "relative", minHeight: 58, marginTop: 9, borderRadius: 12, paddingLeft: 11, paddingRight: 28, paddingVertical: 7, justifyContent: "center", backgroundColor: "#ecfaf3", borderWidth: 1, borderColor: "#b6e6ce" },
  peopleMapMoveSuggestionLabel: { color: "#159168", fontSize: 9, lineHeight: 11, fontWeight: "900", letterSpacing: 1.1 },
  peopleMapMoveSuggestionText: { color: "#173b31", fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: 2 },
  peopleMapMoveSuggestionArrow: { position: "absolute", right: 11, top: 12, color: "#109269", fontSize: 21, lineHeight: 24, fontWeight: "800" },
  peopleMapSetupOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 30, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(7, 25, 19, .32)" },
  peopleMapSetupCard: { alignSelf: "stretch", borderRadius: 22, backgroundColor: "#ffffff", padding: 18, shadowColor: "#071a14", shadowOpacity: .24, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 10 },
  peopleMapSetupEyebrow: { color: "#168d66", fontSize: 9, letterSpacing: 1.5, fontWeight: "900" },
  peopleMapSetupTitle: { color: "#142b24", fontSize: 22, lineHeight: 27, fontWeight: "900", marginTop: 4, letterSpacing: -0.3 },
  peopleMapSetupCopy: { color: "#61776e", fontSize: 12, lineHeight: 17, fontWeight: "600", marginTop: 4, marginBottom: 13 },
  peopleMapSetupInput: { minHeight: 46, borderRadius: 13, borderWidth: 1, borderColor: "#d2e4dc", backgroundColor: "#f8fbf9", color: "#102b25", paddingHorizontal: 13, fontSize: 13, fontWeight: "800", marginTop: 7 },
  peopleMapSetupOption: { minHeight: 40, marginTop: 5, borderRadius: 12, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#f3fbf7", borderWidth: 1, borderColor: "#c9ead9" },
  peopleMapSetupOptionText: { color: "#173b31", fontSize: 13, fontWeight: "800" },
  peopleMapSetupOptionArrow: { color: "#119269", fontSize: 22, lineHeight: 24, fontWeight: "800" },
  peopleMapSetupAction: { minHeight: 46, marginTop: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 14, backgroundColor: "#14bc84", paddingHorizontal: 13 },
  peopleMapSetupActionText: { color: "#053326", fontSize: 13, fontWeight: "900" },
  peopleMapSetupActionArrow: { color: "#053326", fontSize: 22, lineHeight: 24, fontWeight: "800", marginTop: -2 },
  peopleMapMemberBackdrop: { ...StyleSheet.absoluteFillObject, zIndex: 20, justifyContent: "flex-end", padding: 12, paddingBottom: 82 },
  peopleMapMemberCard: { maxHeight: 340, borderRadius: 22, overflow: "hidden", backgroundColor: "#102b25", paddingHorizontal: 14, paddingBottom: 14, alignItems: "center", shadowColor: "#071a14", shadowOpacity: .32, shadowRadius: 20, shadowOffset: { width: 0, height: -5 }, elevation: 10 },
  peopleMapMemberCardLight: { backgroundColor: "#fff" },
  peopleMapContactCard: { maxHeight: 270 },
  peopleMapMemberCover: { alignSelf: "stretch", height: 62, marginHorizontal: -14, paddingHorizontal: 14, paddingTop: 10, backgroundColor: "#0d7158", overflow: "hidden" }, peopleMapMemberCoverLabel: { color: "#d8fff0", fontSize: 8, letterSpacing: 1.2, fontWeight: "900" }, peopleMapMemberCoverAffiliation: { color: "#ffffff", marginTop: 4, fontSize: 14, lineHeight: 17, fontWeight: "900" }, peopleMapMemberCoverPattern: { position: "absolute", right: 19, top: -12, color: "rgba(218,255,241,.45)", fontSize: 58, fontWeight: "900" },
  peopleMapContactCover: { backgroundColor: "#536ee8" },
  peopleMapMemberClose: { position: "absolute", top: 9, right: 10, width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,.78)", zIndex: 2 },
  peopleMapMemberCloseLight: { backgroundColor: "#eef1f3" }, peopleMapMemberCloseText: { color: "#071a14", fontSize: 25, lineHeight: 28, fontWeight: "400" }, peopleMapMemberCloseTextLight: { color: "#071a14" },
  peopleMapMemberAvatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: "#d9f5e9", borderWidth: 3, borderColor: "#fff", marginTop: -29 }, peopleMapMemberAvatarImage: { borderRadius: 26 }, peopleMapMemberInitials: { color: "#102b25", fontSize: 16, fontWeight: "900" },
  peopleMapMemberName: { color: "#fff", marginTop: 4, fontSize: 17, fontWeight: "900" }, peopleMapMemberRole: { color: "#c5ddd4", marginTop: 1, fontSize: 10, fontWeight: "800" }, peopleMapMemberMeta: { color: "#a9c2b8", marginTop: 1, fontSize: 10, fontWeight: "700" },
  peopleMapContactCopy: { color: "#c5ddd4", marginTop: 5, fontSize: 11, fontWeight: "800" },
  peopleMapMemberMessage: { alignSelf: "stretch", minHeight: 38, marginTop: 8, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand }, peopleMapMemberMessageText: { color: "#06291e", fontSize: 13, fontWeight: "900" },
  peopleMapMemberListings: { alignSelf: "stretch", width: "100%", marginTop: 7 }, peopleMapMemberListingsContent: { gap: 6 }, peopleMapMemberListing: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, backgroundColor: "rgba(255,255,255,.09)" }, peopleMapMemberListingLight: { backgroundColor: "#f3f6f5" }, peopleMapMemberListingTitle: { color: "#fff", fontSize: 11, fontWeight: "900" }, peopleMapMemberListingMeta: { color: "#b8d2c8", fontSize: 10, fontWeight: "700", marginTop: 2 }, peopleMapMemberListingArrow: { color: theme.colors.brand, fontSize: 23, lineHeight: 25 }, peopleMapMemberEmpty: { color: "#b8d2c8", marginTop: 8, marginBottom: 2, fontSize: 11, fontWeight: "700" },
  peopleMapContactPrivacy: { color: "#a9c2b8", marginTop: 8, marginBottom: 1, fontSize: 9, fontWeight: "700" },
  peopleMapPlannerOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 12, justifyContent: "flex-start", paddingHorizontal: 12, paddingTop: 76, backgroundColor: "transparent" },
  peopleMapPlannerAura: { position: "absolute", width: 270, height: 270, borderRadius: 135, top: -78, right: -60, backgroundColor: "#7c9cff" },
  peopleMapPlannerCard: { maxHeight: "76%", borderRadius: 20, borderWidth: 1.5, borderColor: "rgba(152, 178, 255, .66)", backgroundColor: "rgba(10, 29, 51, .94)", padding: 12, shadowColor: "#06151d", shadowOpacity: .28, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 8 },
  peopleMapPlannerCardLight: { borderColor: "rgba(159, 181, 255, .76)", backgroundColor: "rgba(255,255,255,.86)" },
  peopleMapPlannerTopline: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 7 },
  peopleMapPlannerOrb: { width: 25, height: 25, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(217,255,240,.9)", borderWidth: 1, borderColor: "#75dfbb" },
  peopleMapPlannerOrbText: { color: "#087254", fontSize: 14, fontWeight: "900" },
  peopleMapPlannerToplineCopy: { flex: 1, minWidth: 0 },
  peopleMapPlannerEyebrow: { color: "#6389ff", fontSize: 8, fontWeight: "900", letterSpacing: 1.15 },
  peopleMapPlannerHint: { color: "#b9c7d9", fontSize: 8, lineHeight: 11, fontWeight: "700", marginTop: 1 },
  peopleMapPlannerHintLight: { color: "#718096" },
  peopleMapPlannerProgress: { borderRadius: 10, backgroundColor: "rgba(114,143,255,.17)", paddingHorizontal: 7, paddingVertical: 4 },
  peopleMapPlannerProgressText: { color: "#6488fd", fontSize: 9, fontWeight: "900" },
  peopleMapPlannerClose: { width: 23, height: 23, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "rgba(27, 48, 78, .10)" },
  peopleMapPlannerCloseText: { color: "#53647e", fontSize: 21, lineHeight: 22, fontWeight: "500" },
  peopleMapPlannerQuestion: { flexDirection: "row", alignItems: "flex-start", gap: 7 },
  peopleMapPlannerStep: { width: 18, height: 18, marginTop: 1, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#20c995" },
  peopleMapPlannerStepText: { color: "#073326", fontSize: 10, lineHeight: 12, fontWeight: "900" },
  peopleMapPlannerTitle: { color: "#ffffff", fontSize: 16, lineHeight: 19, fontWeight: "900" },
  peopleMapPlannerQuestionHint: { color: "#bdc9de", fontSize: 8, lineHeight: 11, marginTop: 1 },
  peopleMapPlannerQuestionHintLight: { color: "#718096" },
  peopleMapPlannerInput: { minHeight: 38, marginTop: 6, borderRadius: 12, borderWidth: 1, borderColor: "rgba(150,177,235,.42)", backgroundColor: "rgba(255,255,255,.11)", color: "#ffffff", paddingHorizontal: 11, fontSize: 11, fontWeight: "800" },
  peopleMapPlannerInputLight: { borderColor: "#d4dfef", backgroundColor: "rgba(245,247,251,.82)", color: "#151719" },
  peopleMapPlannerLoader: { marginTop: 4 },
  peopleMapPlannerOption: { minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(154,177,234,.28)" },
  peopleMapPlannerOptionLight: { borderBottomColor: "#e1e8f2" },
  peopleMapPlannerOptionText: { color: "#ffffff", fontSize: 11, fontWeight: "800" },
  peopleMapPlannerOptionArrow: { color: "#5fe1b6", fontSize: 19, lineHeight: 20 },
  peopleMapPlannerReasonHeading: { flexDirection: "row", alignItems: "flex-start", gap: 7, marginTop: 7 },
  peopleMapPlannerLabel: { color: "#aebed2", fontSize: 11, lineHeight: 13, fontWeight: "900" },
  peopleMapPlannerLabelLight: { color: "#344255" },
  peopleMapPlannerReasons: { flexDirection: "row", gap: 7, marginTop: 5 },
  peopleMapPlannerReason: { minHeight: 39, flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 12, borderWidth: 1, borderColor: "rgba(150,177,235,.42)", backgroundColor: "rgba(255,255,255,.08)", paddingHorizontal: 7 },
  peopleMapPlannerReasonLight: { borderColor: "#d4dfef", backgroundColor: "rgba(248,250,255,.84)" },
  peopleMapPlannerReasonSelected: { borderColor: "#20c995", backgroundColor: "rgba(32,201,149,.18)" },
  peopleMapPlannerReasonIcon: { fontSize: 13 },
  peopleMapPlannerReasonText: { color: "#d0d9e8", fontSize: 10, fontWeight: "900" },
  peopleMapPlannerReasonTextLight: { color: "#4b5a70" },
  peopleMapPlannerReasonTextSelected: { color: "#087254" },
  peopleMapPlannerCompanyLabel: { color: "#aebed2", fontSize: 9, fontWeight: "900", letterSpacing: .35, textTransform: "uppercase", marginTop: 10 },
  peopleMapPlannerAction: { minHeight: 39, marginTop: 9, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, borderRadius: 13, backgroundColor: "#20c995", shadowColor: "#169a72", shadowOpacity: .22, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  peopleMapPlannerActionIcon: { color: "#073326", fontSize: 13, fontWeight: "900" },
  peopleMapPlannerActionText: { color: "#073326", fontSize: 12, fontWeight: "900" },
  peopleMapPlannerActionArrow: { color: "#073326", fontSize: 20, lineHeight: 21, fontWeight: "700" },
  peopleMapInlineFilters: { position: "absolute", zIndex: 11, top: 8, left: 10, right: 10, borderRadius: 15, backgroundColor: "rgba(255,255,255,.97)", padding: 5, shadowColor: "#102a21", shadowOpacity: .14, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  peopleMapInlineProfileHint: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 5, paddingBottom: 5 },
  peopleMapInlineProfileHintCopy: { flex: 1, minWidth: 0 },
  peopleMapInlineProfileHintTitle: { color: "#124435", fontSize: 11, lineHeight: 13, fontWeight: "900" },
  peopleMapInlineProfileHintBody: { color: "#6f867c", fontSize: 8, lineHeight: 10, fontWeight: "700", marginTop: 1 },
  peopleMapInlineProfileHintSkip: { color: "#087254", fontSize: 9, fontWeight: "900", textDecorationLine: "underline" },
  peopleMapInlineTopRow: { flexDirection: "row", gap: 5 },
  peopleMapInlineField: { flex: 1 },
  peopleMapInlinePrompt: { display: "none" },
  peopleMapInlineInput: { width: "100%", minHeight: 44, borderWidth: 1, borderColor: "#d2e4dc", borderRadius: 10, backgroundColor: "#f8fbf9", color: "#102b25", paddingHorizontal: 11, paddingVertical: 4, fontSize: 14, fontWeight: "800" },
  peopleMapInlineSuggestions: { marginTop: 5, overflow: "hidden", borderRadius: 10, borderWidth: 1, borderColor: "#dbe9e3", backgroundColor: "#ffffff" },
  peopleMapInlineFieldSuggestions: { marginTop: 4, overflow: "hidden", borderRadius: 10, borderWidth: 1, borderColor: "#dbe9e3", backgroundColor: "#ffffff" },
  peopleMapInlineSuggestion: { minHeight: 30, flexDirection: "row", alignItems: "center", gap: 6, borderBottomWidth: 1, borderBottomColor: "#edf3ef", paddingHorizontal: 9 },
  peopleMapInlineSuggestionIcon: { color: "#0d9870", fontSize: 12, fontWeight: "900" },
  peopleMapInlineSuggestionText: { flex: 1, color: "#173b31", fontSize: 10, fontWeight: "800" },
  peopleMapInlineJobInput: { marginTop: 0 },
  peopleMapInlineActionRow: { flexDirection: "row", gap: 5, marginTop: 5 },
  peopleMapInlineSearch: { minWidth: 92, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: "#08b87c", paddingHorizontal: 9, shadowColor: "#089b6a", shadowOpacity: .16, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  peopleMapInlineSearchText: { color: "#ffffff", fontSize: 14, fontWeight: "900" },
  peopleMapInlineChips: { flex: 1, flexDirection: "row", gap: 4 },
  peopleMapInlineChip: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#d6e5de", borderRadius: 10, backgroundColor: "#fff", paddingHorizontal: 2 },
  peopleMapInlineChipSelected: { borderColor: "#11b982", backgroundColor: "#dcf9ec" },
  peopleMapInlineChipText: { color: "#526660", fontSize: 12, fontWeight: "900" },
  peopleMapInlineChipTextSelected: { color: "#087254" },
  peopleMapActiveFilters: { position: "absolute", zIndex: 11, top: 10, left: 12, right: 12, minHeight: 54, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 17, backgroundColor: "rgba(255,255,255,.97)", paddingLeft: 13, paddingRight: 8, shadowColor: "#102a21", shadowOpacity: .16, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  peopleMapActiveFiltersCopy: { flex: 1, minWidth: 0 },
  peopleMapActiveFiltersArea: { color: "#102b25", fontSize: 13, lineHeight: 16, fontWeight: "900" },
  peopleMapActiveFiltersMeta: { color: "#087254", fontSize: 10, lineHeight: 13, fontWeight: "800", marginTop: 1 },
  peopleMapActiveFiltersChange: { minHeight: 37, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, borderRadius: 12, backgroundColor: "#dff8ec", paddingHorizontal: 11 },
  peopleMapActiveFiltersChangeText: { color: "#087254", fontSize: 11, fontWeight: "900" },
  peopleMapActiveFiltersChevron: { color: "#087254", fontSize: 19, lineHeight: 20, fontWeight: "700" },
  peopleMapLegend: { position: "absolute", bottom: 24, left: 12, right: 12, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 7, borderRadius: 15, backgroundColor: "rgba(255,255,255,.88)", paddingHorizontal: 10, paddingVertical: 6, shadowColor: "#102a21", shadowOpacity: .12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  peopleMapLegendText: { color: "#316b5a", fontSize: 9, fontWeight: "900" },
  peopleMapLegendHint: { color: "#5e6d83", fontSize: 9, fontWeight: "800" },
  peopleMapListHead: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: theme.colors.line },
  peopleMapListTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "900" },
  peopleMapListCount: { color: theme.colors.muted, fontSize: 12, fontWeight: "800" },
  peopleMapList: { padding: 12, gap: 8, paddingBottom: 35 },
  peopleMapPerson: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel, paddingHorizontal: 10 },
  peopleMapPersonLight: { borderColor: "#e2e7ed", backgroundColor: "#ffffff" },
  peopleMapPersonAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#d8f7e8" },
  peopleMapPersonAvatarImage: { borderRadius: 18 },
  peopleMapPersonInitials: { color: "#087254", fontSize: 13, fontWeight: "900" },
  peopleMapPersonCopy: { flex: 1, minWidth: 0 },
  peopleMapPersonName: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  peopleMapPersonCity: { color: theme.colors.muted, fontSize: 10, marginTop: 2 },
  peopleMapSource: { color: "#5c74d9", backgroundColor: "rgba(92,116,217,.12)", borderRadius: 999, overflow: "hidden", paddingHorizontal: 7, paddingVertical: 4, fontSize: 8, fontWeight: "900" },
  peopleMapSourceContact: { color: "#087254", backgroundColor: "rgba(32,201,149,.15)" },
  peopleMapNoPeople: { color: theme.colors.muted, textAlign: "center", fontSize: 12, lineHeight: 18, padding: 24 },
  relocationPlannerLink: { minHeight: 42, marginTop: 8, marginHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 11, backgroundColor: "rgba(32, 201, 135, 0.10)", borderWidth: 1, borderColor: "rgba(32, 201, 135, 0.32)" },
  relocationPlannerLinkCopy: { flex: 1, minWidth: 0 },
  relocationPlannerLinkTitle: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  relocationPlannerLinkHint: { color: theme.colors.muted, fontSize: 10, lineHeight: 13, marginTop: 1 },
  relocationPlannerLinkChevron: { color: theme.colors.brand, fontSize: 23, lineHeight: 24 },
  contactSuggestionsCopy: { flex: 1, minWidth: 0 },
  contactSuggestionsButton: { minHeight: 32, justifyContent: "center", alignItems: "center", borderRadius: 16, backgroundColor: theme.colors.brand, paddingHorizontal: 11 },
  contactSuggestionsButtonText: { color: "#06291e", fontSize: 10, fontWeight: "900" },
  contactSuggestionReason: { color: "#18a878", fontSize: 11, lineHeight: 15, fontWeight: "800", marginTop: 4 },
  relocationConnectionsHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8, paddingHorizontal: 12 },
  relocationConnectionsTitle: { color: theme.colors.text, fontSize: 16, fontWeight: "900" },
  relocationConnectionsCopy: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  relocationConnectionsBadge: { color: "#086946", backgroundColor: "#b8f4d9", borderRadius: 12, overflow: "hidden", paddingHorizontal: 7, paddingVertical: 4, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
  relocationConnectionsRail: { gap: 10, paddingHorizontal: 12, paddingTop: 12, paddingRight: 20 },
  relocationConnectionCard: { width: 154, minHeight: 160, borderRadius: 15, borderWidth: 1, borderColor: "rgba(160, 231, 204, 0.34)", backgroundColor: "rgba(6, 42, 30, 0.42)", padding: 10 },
  relocationConnectionCardLight: { backgroundColor: "#ffffff", borderColor: "#d9eee4" },
  peopleDiscoveryCard: { width: 174, minHeight: 183, overflow: "hidden", borderRadius: 18, borderWidth: 1, borderColor: "rgba(174, 223, 207, 0.62)", backgroundColor: "rgba(7, 33, 49, 0.72)", padding: 12, shadowColor: "#081a2d", shadowOpacity: 0.20, shadowRadius: 9, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  peopleDiscoveryCardLight: { borderColor: "#d7e9e0", backgroundColor: "rgba(255,255,255,0.94)", shadowColor: "#5c6d79", shadowOpacity: 0.12 },
  peopleDiscoveryCardGlow: { position: "absolute", width: 112, height: 112, borderRadius: 56, backgroundColor: "rgba(75, 209, 165, 0.12)", right: -46, top: -52 },
  peopleDiscoveryCardTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 7 },
  peopleDiscoveryAvatarRing: { width: 46, height: 46, borderRadius: 23, padding: 2, backgroundColor: "#47d7ad", shadowColor: "#20c38a", shadowOpacity: 0.27, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  peopleDiscoveryAvatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#d8f7e8" },
  peopleDiscoveryAvatarImage: { borderRadius: 21 },
  peopleDiscoveryTag: { maxWidth: 93, overflow: "hidden", color: "#5fe1b6", backgroundColor: "rgba(50, 189, 141, 0.16)", borderRadius: 999, paddingHorizontal: 7, paddingVertical: 4, fontSize: 8, lineHeight: 10, fontWeight: "900", letterSpacing: 0.35, textTransform: "uppercase" },
  peopleDiscoveryName: { color: theme.colors.text, fontSize: 14, lineHeight: 18, fontWeight: "900", marginTop: 9 },
  peopleDiscoveryCardFooter: { minHeight: 30, marginTop: "auto", paddingTop: 7, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 },
  peopleDiscoveryRating: { flex: 1, minWidth: 0, color: "#f3b41a", fontSize: 10, fontWeight: "900" },
  peopleDiscoveryNew: { flex: 1, minWidth: 0, color: "#74dabb", fontSize: 10, fontWeight: "800" },
  peopleDiscoveryOpen: { color: "#78d9bd", fontSize: 10, fontWeight: "900", marginTop: "auto", paddingTop: 13 },
  relocationConnectionAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#d8f7e8" },
  relocationConnectionAvatarImage: { borderRadius: 18 },
  relocationConnectionInitials: { color: "#0b6e4f", fontSize: 13, fontWeight: "900" },
  relocationConnectionName: { color: theme.colors.text, fontSize: 13, fontWeight: "900", marginTop: 8 },
  relocationConnectionReason: { color: "#65d8a8", fontSize: 11, lineHeight: 15, fontWeight: "700", marginTop: 3 },
  peopleSuggestionReason: { color: "#91a9ff", fontSize: 11, lineHeight: 15, fontWeight: "700", marginTop: 3 },
  hidePeopleSuggestion: { alignSelf: "flex-start", minHeight: 25, paddingHorizontal: 8, justifyContent: "center", borderRadius: 13, borderWidth: 1, borderColor: "rgba(255,255,255,0.15)", backgroundColor: "rgba(255,255,255,0.10)" },
  hidePeopleSuggestionText: { color: theme.colors.muted, fontSize: 9, fontWeight: "900" },
  relocationConnectionMonth: { color: theme.colors.muted, fontSize: 10, marginTop: 5 },
  relocationConnectionRating: { color: "#d89800", fontSize: 10, fontWeight: "900", marginTop: 5 },
  gasPreviewCard: { minHeight: 66, marginTop: 10, marginHorizontal: 1, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", borderRadius: 17, borderWidth: 1, borderColor: "rgba(30,202,147,0.28)", backgroundColor: "rgba(12,47,37,0.74)" },
  gasPreviewCardLight: { backgroundColor: "#ffffff", borderColor: "rgba(15,23,42,0.06)", shadowColor: "#14251f", shadowOpacity: 0.10, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  gasPreviewIcon: { width: 42, height: 42, position: "relative", alignItems: "center", justifyContent: "center", overflow: "visible" }, gasPreviewGlyphLayer: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" }, gasPreviewGlyph: { fontSize: 26 }, gasPreviewCopy: { flex: 1, minWidth: 0, paddingHorizontal: 11 }, gasPreviewTitle: { color: "#f5f7f6", fontSize: 14, fontWeight: "800" }, gasPreviewTitleLight: { color: "#151719" }, gasPreviewSubtitle: { color: theme.colors.muted, fontSize: 10, marginTop: 3 }, gasPreviewPriceBlock: { alignItems: "flex-end", marginLeft: 6 }, gasPreviewPrice: { color: "#16b981", fontSize: 17, fontWeight: "900", letterSpacing: -0.3 }, gasPreviewPriceLabel: { color: theme.colors.muted, fontSize: 8, fontWeight: "600", marginTop: 1 }, gasPreviewChevron: { color: "#f5f7f6", fontSize: 27, marginLeft: 8 }, gasPreviewChevronLight: { color: "#151719" },
  cityPickerBackdrop: { flex: 1, justifyContent: "center", padding: 18, backgroundColor: "rgba(0,0,0,.72)" }, cityPickerCard: { maxHeight: "78%", gap: 12, padding: 18, borderRadius: 22, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel }, cityPickerHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }, cityPickerTitle: { color: theme.colors.text, fontSize: 19, fontWeight: "800" }, cityPickerSubtitle: { color: theme.colors.muted, fontSize: 11, marginTop: 4 }, cityPickerClose: { color: theme.colors.soft, fontSize: 28, lineHeight: 28 }, cityPickerInput: { minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: "#386753", backgroundColor: theme.colors.panel2, color: theme.colors.text, paddingHorizontal: 14, fontSize: 15 }, cityPickerLoader: { marginVertical: 4 }, cityPickerResults: { maxHeight: 250 }, cityPickerOption: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: theme.colors.line, paddingHorizontal: 4 }, cityPickerOptionText: { color: theme.colors.text, fontSize: 14, fontWeight: "700" }, cityPickerOptionArrow: { color: theme.colors.brand, fontSize: 23 }, cityPickerUseTyped: { minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#173b2d" }, cityPickerUseTypedText: { color: "#a9f2d2", fontWeight: "800" }, currentLocationButton: { minHeight: 44, alignItems: "center", justifyContent: "center" }, currentLocationText: { color: theme.colors.brand, fontWeight: "800" },
  relocationPlannerBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,.48)" }, relocationPlannerSheet: { gap: 11, padding: 20, paddingBottom: 30, borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.colors.panel }, relocationPlannerSheetLight: { backgroundColor: "#ffffff" }, relocationPlannerHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }, relocationPlannerHeaderCopy: { flex: 1, minWidth: 0 }, relocationPlannerTitle: { color: theme.colors.text, fontSize: 20, fontWeight: "900" }, relocationPlannerSubtitle: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, marginTop: 3 }, relocationPlannerClose: { color: theme.colors.soft, fontSize: 29, lineHeight: 31 }, relocationPlannerLabel: { color: theme.colors.muted, fontSize: 10, fontWeight: "900", letterSpacing: .5, textTransform: "uppercase" }, relocationPlannerInput: { minHeight: 48, borderRadius: 13, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2, color: theme.colors.text, paddingHorizontal: 13, fontSize: 15 }, relocationPlannerInputLight: { backgroundColor: "#f5f7f8" }, relocationPlannerOption: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: theme.colors.line, paddingHorizontal: 5 }, relocationPlannerOptionText: { color: theme.colors.text, fontSize: 13, fontWeight: "800" }, relocationPlannerOptionArrow: { color: theme.colors.brand, fontSize: 21 }, relocationReasonChoices: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, relocationReasonChoice: { minHeight: 33, justifyContent: "center", paddingHorizontal: 10, borderRadius: 17, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2 }, relocationReasonChoiceSelected: { borderColor: theme.colors.brand, backgroundColor: "rgba(32, 201, 135, 0.16)" }, relocationReasonChoiceText: { color: theme.colors.muted, fontSize: 11, fontWeight: "800" }, relocationReasonChoiceTextSelected: { color: theme.colors.green }, relocationPlannerFields: { flexDirection: "row", gap: 9 }, relocationPlannerField: { flex: 1, minWidth: 0, gap: 5 }, relocationPlannerPrivacy: { color: theme.colors.muted, fontSize: 10, lineHeight: 14 }, relocationPlannerSave: { minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: theme.colors.brand, marginTop: 3 }, relocationPlannerSaveText: { color: "#06291e", fontSize: 14, fontWeight: "900" },
  housingSearchAction: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 15, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel }, housingSearchIcon: { width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand }, housingSearchIconText: { color: "#06291e", fontSize: 28, lineHeight: 31, fontWeight: "800" }, housingSearchCopy: { flex: 1 }, housingSearchTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "900" }, housingSearchBody: { color: theme.colors.muted, fontSize: 10, lineHeight: 14, marginTop: 3 }, housingSearchArrow: { color: theme.colors.brand, fontSize: 30, fontWeight: "300" },
  currentLocationCard: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 15, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel }, currentLocationPin: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel2 }, currentLocationPinText: { color: theme.colors.brand, fontSize: 25, lineHeight: 28, fontWeight: "800" }, currentLocationCopy: { flex: 1 }, currentLocationEyebrow: { color: theme.colors.brand, fontSize: 8, fontWeight: "900", letterSpacing: .8 }, currentLocationCity: { color: theme.colors.text, fontSize: 15, fontWeight: "900", marginTop: 2 }, currentLocationArea: { color: theme.colors.muted, fontSize: 10, lineHeight: 14, marginTop: 2 }, currentLocationArrow: { color: theme.colors.brand, fontSize: 28, lineHeight: 30, fontWeight: "300" },
  inlineCommunities: { marginVertical: 10, paddingVertical: 16, gap: 9, borderRadius: 19, borderWidth: 1, borderColor: "rgba(255,255,255,.09)", backgroundColor: "#181818", shadowColor: "#000", shadowOpacity: .28, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 5, overflow: "hidden" }, inlineCommunityHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 }, inlineCommunityEyebrow: { color: theme.colors.brand, fontSize: 9, fontWeight: "900", letterSpacing: .8 }, inlineCommunityTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900", marginTop: 2 }, inlineCommunitySwipe: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, minHeight: 31, borderRadius: 999, backgroundColor: "#242424" }, inlineCommunitySwipeText: { color: theme.colors.muted, fontSize: 10, fontWeight: "800" }, inlineCommunitySwipeArrow: { color: theme.colors.brand, fontSize: 20, fontWeight: "900", marginTop: -1 }, inlineCommunityBody: { color: theme.colors.muted, fontSize: 11, lineHeight: 16, paddingHorizontal: 16 }, inlineCommunityRail: { paddingHorizontal: 16, gap: 10 }, inlineCommunityCard: { width: 140, minHeight: 170, padding: 11, borderRadius: 15, borderWidth: 1, borderColor: "rgba(255,255,255,.07)", backgroundColor: "#242424", alignItems: "center", shadowColor: "#000", shadowOpacity: .24, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 3 }, inlineCommunityPhoto: { width: 54, height: 54, borderRadius: 27, marginBottom: 7, backgroundColor: "#171717" }, inlineCommunityPhotoImage: { borderRadius: 27 }, inlineCommunityPhotoGlyph: { fontSize: 25 }, inlineCommunityName: { color: theme.colors.text, fontSize: 12, lineHeight: 14, fontWeight: "900", minHeight: 28, textAlign: "center" }, inlineCommunityMeta: { color: theme.colors.muted, fontSize: 9, marginTop: 2, maxWidth: "100%" }, inlineCommunityMembers: { color: theme.colors.muted, fontSize: 9, fontWeight: "700", marginTop: 2, marginBottom: 7 }, inlineJoinButton: { width: "100%", minHeight: 31, alignItems: "center", justifyContent: "center", borderRadius: 999, backgroundColor: theme.colors.brand, paddingHorizontal: 11 }, inlineJoinedButton: { borderWidth: 1, borderColor: "rgba(255,255,255,.10)", backgroundColor: "#181818" }, inlineJoinText: { color: "#06291e", fontSize: 11, fontWeight: "900" }, inlineJoinedText: { color: theme.colors.text },
  hero: { minHeight: 136, gap: 11, padding: 16, paddingTop: 23, backgroundColor: "#071e1b", borderWidth: 1, borderColor: "#17604e", borderRadius: 28, overflow: "hidden" }, heroTop: { width: "100%", flexDirection: "row", alignItems: "center", gap: 12 }, heroMark: { width: 92, height: 70, justifyContent: "center" }, askBadge: { width: 82, height: 55, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: "#ef3e42", transform: [{ rotate: "-5deg" }], shadowColor: "#000", shadowOpacity: .25, shadowRadius: 5, shadowOffset: { width: 0, height: 3 } }, askBadgeText: { color: "#fff", fontSize: 29, fontStyle: "italic", fontWeight: "900" }, chatBubbles: { position: "absolute", right: 0, top: -5 }, chatBubbleBlue: { color: "#e8fff7", backgroundColor: "#16a878", borderRadius: 14, overflow: "hidden", paddingHorizontal: 8, paddingVertical: 3, fontSize: 9 }, chatBubbleGold: { alignSelf: "flex-end", marginTop: -1, color: "#fff7d1", backgroundColor: "#f0a800", borderRadius: 9, overflow: "hidden", paddingHorizontal: 5, fontSize: 7 }, heroCopy: { flex: 1 }, communityTag: { alignSelf: "flex-start", minWidth: 150, height: 43, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 13, backgroundColor: "#fff5cf", borderWidth: 2, borderColor: "#e9aa20", borderRadius: 10, transform: [{ rotate: "-2deg" }], shadowColor: "#000", shadowOpacity: .22, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }, communityTagTail: { position: "absolute", left: -5, bottom: -4, width: 12, height: 12, backgroundColor: "#fff5cf", borderLeftWidth: 2, borderBottomWidth: 2, borderColor: "#e9aa20", transform: [{ rotate: "-20deg" }] }, communityTagDot: { position: "absolute", right: 6, color: "#e9aa20", fontSize: 7 }, heroCommunity: { color: "#082b62", fontSize: 24, lineHeight: 30, fontFamily: Platform.select({ ios: "Bradley Hand", android: "cursive", default: "serif" }), fontWeight: "700", letterSpacing: -0.4 }, eyebrow: { ...theme.typography.eyebrow, color: "#72d9ae" }, title: { color: "#fff", fontSize: 31, lineHeight: 36, fontWeight: "800" }, subtitle: { width: "100%", color: "#f2faf7", fontSize: 14, lineHeight: 20, marginTop: 2, paddingHorizontal: 4 }, askButton: { backgroundColor: theme.colors.brand, borderRadius: 999, paddingHorizontal: 14, minHeight: 38, justifyContent: "center" }, askButtonText: { color: "#06291e", fontWeight: "800", fontSize: 14 },
  heroPosterFrame: { width: "100%", height: 78, overflow: "hidden" },
  askLogoSlot: { height: 78, alignItems: "center", justifyContent: "center" }, heroPoster: { width: "58%", height: 68 },
  actionNoticeOverlay: { position: "absolute", left: 0, right: 0, zIndex: 20, alignItems: "center" }, actionNotice: { width: "78%", maxWidth: 310, flexDirection: "row", alignItems: "center", borderRadius: 13, borderWidth: 1, borderColor: "#484c4a", backgroundColor: "#1b1d1c", paddingLeft: 7, paddingRight: 4, overflow: "hidden", shadowColor: "#000", shadowOpacity: .46, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 11 }, actionNoticeLight: { backgroundColor: "#ffffff", borderColor: "#d5e6df" }, actionNoticeDark: { backgroundColor: "#1b1d1c", borderColor: "#484c4a", shadowColor: "#000000" }, actionNoticeTap: { flex: 1, minWidth: 0, height: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 5 }, actionNoticeIcon: { width: 27, height: 27, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#d9fae9" }, actionNoticeIconText: { color: "#087052", fontSize: 13, lineHeight: 16, fontWeight: "800" }, actionNoticeTitle: { flex: 1, minWidth: 0, color: "#10211c", fontSize: 13, lineHeight: 17, fontWeight: "800" }, actionNoticeClose: { width: 30, height: 38, alignItems: "center", justifyContent: "center" }, actionNoticeCloseText: { color: "#c4cbc7", fontSize: 27, lineHeight: 28, fontWeight: "300" },
  actionNoticeTitleDark: { color: "#edf8f2" }, actionNoticeBodyDark: { color: "#a9bcb4" },
  topicGrid: { flexDirection: "row", alignItems: "stretch", paddingTop: 9, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: theme.colors.line }, topicCard: { minWidth: 94, minHeight: 86, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent", borderBottomWidth: 3, borderBottomColor: "transparent" }, topicSelected: { borderBottomColor: theme.colors.soft, transform: [{ scale: 0.98 }] }, topicInlineLabel: { alignItems: "center", justifyContent: "center", gap: 4 }, topicImage: { width: 0, height: 0, marginBottom: 0 }, topicTitle: { color: theme.colors.muted, fontWeight: "600", textAlign: "center", letterSpacing: -0.14 }, topicSubtitle: { display: "none" }, tipCard: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 13, borderRadius: 18, paddingHorizontal: 17, backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line }, tipIcon: { fontSize: 25 }, tipTitle: { color: theme.colors.text, fontWeight: "700", fontSize: 16 }, tipBody: { color: theme.colors.muted, fontSize: 12, lineHeight: 18, marginTop: 3 }, tipArrow: { color: theme.colors.soft, fontSize: 38, fontWeight: "300" },
  needGrid: { flexDirection: "row", flexWrap: "wrap", gap: 9 }, needOption: { width: "48%", minHeight: 76, flexDirection: "row", alignItems: "center", gap: 9, padding: 12, borderRadius: 15, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel }, needIcon: { fontSize: 22 }, needText: { flex: 1, color: theme.colors.soft, fontWeight: "800", fontSize: 13 },
  searchRow: { flexDirection: "row", gap: 8 }, searchInput: { flex: 1, minHeight: 48, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 15, backgroundColor: theme.colors.panel, color: theme.colors.text, paddingHorizontal: 14 }, searchButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: 16, borderRadius: 15, backgroundColor: theme.colors.brand }, searchButtonText: { color: "#06291e", fontWeight: "800" },
  chips: { gap: 8, paddingRight: 12 }, chip: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: 999, paddingHorizontal: 14, minHeight: 38, justifyContent: "center", marginRight: 8, backgroundColor: theme.colors.panel }, chipActive: { backgroundColor: "#d8fff0", borderColor: "#d8fff0" }, chipText: { color: theme.colors.soft, fontWeight: "700", fontSize: 13 }, chipTextActive: { color: "#093525" }, groups: { gap: 7, paddingTop: 7, paddingRight: 8 }, groupCard: { width: 96, minHeight: 78, backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 14, padding: 9, gap: 3 }, groupActive: { borderColor: theme.colors.brand, backgroundColor: "#14271f" }, groupEmoji: { fontSize: 20 }, groupPhoto: { width: 24, height: 24, borderRadius: 8 }, groupName: { color: theme.colors.text, fontWeight: "800", fontSize: 11 }, groupCount: { color: theme.colors.muted, fontSize: 9 }, feedHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }, feedHint: { color: theme.colors.muted, fontSize: 11 }, loader: { marginVertical: 50 },
  postCard: { backgroundColor: theme.colors.panel, borderColor: theme.colors.line, borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 15, gap: 12, shadowColor: "#000", shadowOpacity: .10, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 }, postHead: { flexDirection: "row", alignItems: "center", gap: 10 }, avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.colors.panel2 }, avatarImage: { borderRadius: 22 }, avatarInitials: { color: theme.colors.soft, fontSize: 14, fontWeight: "900" }, postAuthor: { flex: 1, minWidth: 0 }, author: { color: theme.colors.text, fontWeight: "900", fontSize: 15 }, meta: { color: theme.colors.muted, fontSize: 11, marginTop: 2 }, postTitle: { color: theme.colors.text, fontSize: 19, lineHeight: 25, fontWeight: "800" }, postBody: { color: theme.colors.soft, fontSize: 14, lineHeight: 21 }, imageRow: { gap: 5 }, postImage: { width: 255, height: 175, borderRadius: 12, backgroundColor: theme.colors.panel2 }, composerLinkPreview: { gap: 7, paddingTop: 2 }, composerLinkPreviewHead: { minHeight: 24, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }, composerLinkPreviewTitle: { color: theme.colors.text, fontSize: 12, fontWeight: "900" }, composerLinkPreviewHint: { color: theme.colors.muted, fontSize: 10, marginTop: 1 }, composerLinkRemove: { color: theme.colors.brand, fontSize: 11, fontWeight: "900", paddingVertical: 6, paddingLeft: 12 }, linkCard: { minHeight: 92, flexDirection: "row", alignItems: "center", gap: 11, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel2, borderRadius: 14, padding: 9, overflow: "hidden" }, linkPreviewImage: { width: 74, height: 74, borderRadius: 10, backgroundColor: theme.colors.panel }, linkPreviewPlaceholder: { width: 74, height: 74, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel }, linkPreviewPlaceholderText: { color: theme.colors.brand, fontSize: 28 }, linkContent: { flex: 1, minWidth: 0, gap: 4 }, linkLabel: { color: theme.colors.text, fontWeight: "800", fontSize: 13, lineHeight: 17 }, linkDescription: { color: theme.colors.muted, fontSize: 10, lineHeight: 14 }, linkSource: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }, linkFavicon: { width: 15, height: 15, borderRadius: 3 }, linkFaviconFallback: { width: 15, height: 15, borderRadius: 3, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.panel }, linkFaviconFallbackText: { color: theme.colors.brand, fontSize: 9 }, linkUrl: { flex: 1, color: theme.colors.muted, fontSize: 10 }, linkChevron: { color: theme.colors.brand, fontSize: 26, marginRight: 2 }, latestComment: { flexDirection: "row", alignItems: "flex-start", gap: 9 }, latestCommentAvatar: { width: 31, height: 31, borderRadius: 16, backgroundColor: theme.colors.panel2 }, latestCommentInitials: { color: theme.colors.soft, fontSize: 9, fontWeight: "900" }, latestCommentBubble: { flex: 1, minHeight: 46, borderRadius: 13, backgroundColor: theme.colors.panel2, paddingHorizontal: 11, paddingVertical: 8 }, latestCommentAuthor: { color: theme.colors.text, fontSize: 11, fontWeight: "900" }, latestCommentBody: { color: theme.colors.soft, fontSize: 12, lineHeight: 17, marginTop: 2 }, addCommentPrompt: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, borderRadius: 12, borderWidth: 1, borderStyle: "dashed", borderColor: theme.colors.line }, addCommentIcon: { color: theme.colors.brand, fontSize: 15 }, addCommentText: { color: theme.colors.muted, fontSize: 12, fontWeight: "700" }, postActions: { position: "relative", flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5, borderTopWidth: 1, borderTopColor: theme.colors.line, paddingTop: 10, overflow: "visible" }, postActionsCompact: { flexWrap: "nowrap", justifyContent: "space-between", gap: 0 }, compactPostAction: { flex: 1, minWidth: 0, marginLeft: 0, paddingHorizontal: 2, justifyContent: "center" }, reactionDismissLayer: { ...StyleSheet.absoluteFillObject, zIndex: 0, backgroundColor: "transparent" }, reactionControl: { position: "relative", zIndex: 30 }, reactionTray: { position: "absolute", left: 0, bottom: 40, height: 50, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 7, borderRadius: 25, borderWidth: 1, borderColor: "#dedede", backgroundColor: "#fff", shadowColor: "#000", shadowOpacity: .24, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 24, zIndex: 50 }, reactionChoice: { width: 37, height: 42, alignItems: "center", justifyContent: "center" }, reactionChoiceEmoji: { fontSize: 24 }, reactionSummary: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 7, borderRadius: 9 }, compactReactionSummary: { minWidth: 0, justifyContent: "center", gap: 3, paddingHorizontal: 2 }, reactionSummaryEmoji: { fontSize: 16 }, reactionSummaryText: { color: theme.colors.soft, fontSize: 11, fontWeight: "800" }, reactionSummaryTextActive: { color: theme.colors.brand }, reactionTotal: { color: theme.colors.muted, fontSize: 10, fontWeight: "800" }, action: { backgroundColor: "transparent", borderRadius: 9, paddingHorizontal: 7, minHeight: 36, justifyContent: "center" }, iconAction: { width: 34, height: 34, borderRadius: 9, justifyContent: "center", alignItems: "center", backgroundColor: "transparent" }, actionActive: { backgroundColor: "rgba(24,184,132,.16)" }, actionText: { color: theme.colors.soft, fontSize: 11, fontWeight: "700" },
  activitySummary: { minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(145,145,150,.28)", paddingTop: 8 }, activitySummaryLight: { borderTopColor: "rgba(101,103,107,.16)" }, reactionBreakdown: { flex: 1, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }, answerReactionStats: { minHeight: 24, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 5 }, activityText: { color: theme.colors.soft, fontSize: 10, fontWeight: "700" }, commentCount: { color: theme.colors.muted, fontSize: 10, fontWeight: "700" }, footerIconAction: { minWidth: 58, height: 34, paddingHorizontal: 6, flexDirection: "row", gap: 4, borderRadius: 9, alignItems: "center", justifyContent: "center" }, footerIcon: { color: theme.colors.soft, fontSize: 20, lineHeight: 23 }, compactFooterIcon: { fontSize: 16, lineHeight: 19 }, footerShareIcon: { color: theme.colors.soft, fontSize: 19, fontWeight: "500", transform: [{ rotate: "-12deg" }] }, footerActionLabel: { color: theme.colors.soft, fontSize: 10, fontWeight: "800", flexShrink: 1 }, compactFooterActionLabel: { fontSize: 9 },
  postOpenArea: { gap: 12 },
  videoUploadCard: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: 11, borderRadius: 14, borderWidth: 1, borderColor: "rgba(24,184,132,.42)", backgroundColor: "rgba(24,184,132,.10)", padding: 11 },
  videoUploadCardLight: { borderColor: "rgba(10,142,94,.35)", backgroundColor: "rgba(16,185,129,.10)" },
  videoUploadRing: { width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 24, borderWidth: 3, borderColor: theme.colors.brand, backgroundColor: "rgba(255,255,255,.82)" },
  videoUploadPercent: { color: "#063f2d", fontSize: 11, fontWeight: "900" },
  videoUploadCopy: { flex: 1, minWidth: 0 },
  videoUploadTitle: { color: theme.colors.text, fontSize: 13, fontWeight: "900" },
  videoUploadBody: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  answerAuthorButton: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  postActionsLight: { borderTopColor: "rgba(101,103,107,.16)" },
  // Keep copy comfortably inset, while photographs use the full card width.
  postMediaGrid: { alignSelf: "stretch", marginHorizontal: -16, height: 310, flexDirection: "row", flexWrap: "wrap", gap: 3, borderRadius: 14, overflow: "hidden", backgroundColor: theme.colors.panel2 },
  // Give a standalone clip a predictable, full-width Instagram-style feed
  // frame. `contain` above preserves portrait and landscape video rather than
  // cutting off the edges; the dark frame safely letterboxes either shape.
  postMediaSingle: { alignSelf: "stretch", marginHorizontal: -16, aspectRatio: 4 / 5, borderRadius: 14, overflow: "hidden", backgroundColor: "#050807" },
  postMediaCell: { width: "49.5%", height: "49.5%", overflow: "hidden", backgroundColor: theme.colors.panel2 },
  postMediaCellPressed: { opacity: .78 },
  postMediaCellTwo: { width: "49.5%", height: "100%", flexGrow: 1 },
  postMediaCellThreeHero: { width: "100%", height: "58%" },
  postMediaCellThreeSmall: { width: "49.5%", height: "41%", flexGrow: 1 },
  postMediaCellFour: { width: "49.5%", height: "49.5%", flexGrow: 1 },
  postMediaImage: { width: "100%", height: "100%" },
  postMediaSingleImage: { width: "100%", height: "100%" },
  communityVideoSoundButton: { position: "absolute", top: 10, right: 10, zIndex: 3, width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,.62)", borderWidth: 1, borderColor: "rgba(255,255,255,.36)" },
  communityVideoSoundIcon: { fontSize: 17, lineHeight: 20 },
  photoViewerBackdrop: { ...StyleSheet.absoluteFillObject, zIndex: 30, backgroundColor: "#050807" }, photoViewerHeader: { minHeight: 58, paddingHorizontal: 16, paddingBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, photoViewerClose: { minWidth: 64, minHeight: 36, justifyContent: "center" }, photoViewerCloseText: { color: "#fff", fontSize: 16, fontWeight: "800" }, photoViewerCounter: { color: "#fff", fontSize: 14, fontWeight: "800" }, photoViewerHeaderSpacer: { width: 64 }, photoViewerStage: { flex: 1, overflow: "hidden", alignItems: "center", justifyContent: "center" }, photoViewerImage: { width: "100%", height: "100%" }, photoViewerThumbs: { alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 7 }, photoViewerThumb: { width: 58, height: 58, borderRadius: 9, overflow: "hidden", opacity: .55, borderWidth: 2, borderColor: "transparent" }, photoViewerThumbActive: { opacity: 1, borderColor: theme.colors.brand }, photoViewerThumbImage: { width: "100%", height: "100%" }, photoViewerHint: { color: "rgba(255,255,255,.72)", fontSize: 12, fontWeight: "700", textAlign: "center", paddingHorizontal: 20, paddingTop: 5, paddingBottom: 22 },
  postMediaMore: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,.48)" },
  postMediaMoreText: { color: "#fff", fontSize: 28, fontWeight: "900" },
  viewListingButton: { marginLeft: "auto", minHeight: 36, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9, borderRadius: 9 }, viewListingIcon: { color: theme.colors.brand, fontSize: 18, lineHeight: 20 }, viewListingButtonText: { color: theme.colors.soft, fontSize: 14, lineHeight: 19, fontWeight: "800", flexShrink: 1 }, compactViewListingButtonText: { fontSize: 11, lineHeight: 16 }, viewListingArrow: { color: theme.colors.muted, fontSize: 20, lineHeight: 21, marginTop: -1 }, compactViewListingArrow: { fontSize: 16, lineHeight: 18 },
  footerCommentAction: { minWidth: 42, height: 34, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingHorizontal: 7, borderRadius: 9 }, footerCommentCount: { color: theme.colors.soft, fontSize: 12, fontWeight: "800" },
  reactionSummaryIconOnly: { minWidth: 42, paddingHorizontal: 7, justifyContent: "center" },
  empty: { alignItems: "center", backgroundColor: theme.colors.panel, borderRadius: 22, borderWidth: 1, borderColor: theme.colors.line, padding: 30, gap: 8 }, emptyIcon: { fontSize: 36 }, emptyTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "800" }, emptyBody: { color: theme.colors.muted, textAlign: "center", lineHeight: 20 }, emptyButton: { marginTop: 8, backgroundColor: theme.colors.brand, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 11 }, emptyButtonText: { color: "#06291e", fontWeight: "800" },
  loadMore: { alignSelf: "center", borderWidth: 1, borderColor: "#315945", backgroundColor: "#10291f", borderRadius: 999, paddingHorizontal: 20, paddingVertical: 12 }, loadMoreText: { color: "#9be8c7", fontWeight: "800" },
  modal: { flex: 1, backgroundColor: theme.colors.bg }, modalHead: { minHeight: 62, borderBottomWidth: 1, borderBottomColor: theme.colors.line, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, cancel: { color: theme.colors.soft, fontSize: 15 }, modalTitle: { color: theme.colors.text, fontWeight: "800", fontSize: 16 }, publish: { color: theme.colors.brand, fontWeight: "800", fontSize: 15 }, danger: { color: theme.colors.accent, fontWeight: "800" }, disabled: { opacity: .45 }, form: { padding: 18, gap: 15, paddingBottom: 40 }, formLabel: { color: theme.colors.soft, fontWeight: "800", fontSize: 12, textTransform: "uppercase", letterSpacing: .5 }, formLabelOptional: { color: theme.colors.muted, fontWeight: "700", textTransform: "none", letterSpacing: 0 }, optionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, option: { width: "48%", backgroundColor: theme.colors.panel, borderColor: theme.colors.line, borderWidth: 1, borderRadius: 14, padding: 13 }, optionActive: { backgroundColor: "#173b2d", borderColor: theme.colors.brand }, optionText: { color: theme.colors.soft, fontWeight: "700" }, optionTextActive: { color: "#a9f2d2" }, detailFields: { gap: 7 }, fieldGroup: { gap: 5 }, fieldHeader: { gap: 2 }, fieldLabel: { color: theme.colors.text, fontSize: 14, fontWeight: "900" }, fieldHint: { color: theme.colors.muted, fontSize: 12, lineHeight: 17 }, fieldRequired: { color: theme.colors.brand, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: .2 }, fieldOptional: { color: theme.colors.muted, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: .2 }, titleInput: { color: theme.colors.text, fontSize: 17, fontWeight: "600", borderBottomWidth: 1, borderBottomColor: theme.colors.line, paddingVertical: 13 }, bodyInput: { minHeight: 150, backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 18, padding: 15, color: theme.colors.text, fontSize: 15, lineHeight: 22 }, fieldInputInvalid: { borderColor: "#dc2626", borderBottomColor: "#dc2626" }, fieldError: { color: "#dc2626", fontSize: 12, lineHeight: 16, fontWeight: "800" }, input: { minHeight: 50, backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 15, paddingHorizontal: 14, color: theme.colors.text }, counter: { alignItems: "flex-end", marginTop: -10 }, counterText: { color: theme.colors.muted, fontSize: 11 }, attachmentPanel: { gap: 10, padding: 13, borderRadius: 17, borderWidth: 1, borderColor: "#315348", backgroundColor: "#111d19" }, attachmentTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "900" }, attachmentOptional: { color: theme.colors.muted, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: .2 }, attachmentHint: { color: theme.colors.muted, fontSize: 11, lineHeight: 16, marginTop: 2 }, previewImage: { width: 105, height: 105, borderRadius: 15 }, removeImage: { position: "absolute", right: 5, top: 5, width: 25, height: 25, borderRadius: 13, backgroundColor: "rgba(0,0,0,.75)", alignItems: "center", justifyContent: "center" }, removeImageText: { color: "#fff", fontSize: 18 }, addPhoto: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderStyle: "dashed", borderColor: "#3f6554", borderRadius: 14, padding: 13 }, addPhotoIcon: { color: theme.colors.brand, fontSize: 24 }, addPhotoCopy: { flex: 1, minWidth: 0 }, addPhotoTitle: { color: theme.colors.text, fontWeight: "800" }, addPhotoBody: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 }, addPhotoChevron: { color: theme.colors.brand, fontSize: 25 }, safety: { color: theme.colors.muted, fontSize: 12, lineHeight: 18, backgroundColor: "#211f17", borderRadius: 14, padding: 13 },
  previewVideo: { width: 105, height: 105, borderRadius: 15, backgroundColor: "#10291f", alignItems: "center", justifyContent: "center", gap: 6 }, previewVideoIcon: { color: "#9be8c7", fontSize: 28 }, previewVideoText: { color: "#d8f5e7", fontSize: 12, fontWeight: "900" },
  detailContent: { padding: 14, gap: 14, paddingBottom: 45 }, answersTitle: { color: theme.colors.text, fontSize: 19, fontWeight: "800", marginTop: 6 }, answerCard: { backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 18, padding: 15, gap: 11 }, answerAvatar: { width: 36, height: 36, borderRadius: 12, backgroundColor: theme.colors.panel2 }, accepted: { color: "#7ee2b8", fontSize: 12, fontWeight: "800" }, acceptedLight: { color: "#126b4c" }, answerBody: { color: theme.colors.soft, lineHeight: 21 }, answerActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }, answerAction: { color: theme.colors.muted, fontWeight: "700", fontSize: 12 }, acceptAction: { color: theme.colors.brand, fontWeight: "800", fontSize: 12 }, answerComposer: { backgroundColor: theme.colors.panel, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.line, padding: 12, gap: 10 }, answerInput: { minHeight: 75, color: theme.colors.text, fontSize: 14, textAlignVertical: "top" }, sendAnswer: { alignSelf: "flex-end", backgroundColor: theme.colors.brand, borderRadius: 999, paddingHorizontal: 15, paddingVertical: 10 }, sendAnswerText: { color: "#06291e", fontWeight: "800" }, locked: { color: theme.colors.muted, textAlign: "center", padding: 18 },
  signInAnswer: { backgroundColor: "#10291f", borderWidth: 1, borderColor: "#315945", borderRadius: 18, padding: 18, alignItems: "center", gap: 4 }, signInAnswerTitle: { color: "#9be8c7", fontSize: 16, fontWeight: "800" }, signInAnswerBody: { color: theme.colors.muted, fontSize: 12, textAlign: "center" },
  replyLabel: { color: theme.colors.brand, fontSize: 10, fontWeight: "800" }, replyAction: { color: theme.colors.brand, fontWeight: "800", fontSize: 12 }, replyingTo: { minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, borderRadius: 9, backgroundColor: theme.colors.panel2 }, replyingToText: { color: theme.colors.soft, fontSize: 11, fontWeight: "700" }, replyingToClose: { color: theme.colors.muted, fontSize: 20 }, guestAllowance: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, guestAllowanceName: { color: theme.colors.brand, fontSize: 11, fontWeight: "900" }, guestAllowanceCount: { color: theme.colors.muted, fontSize: 10, fontWeight: "700" }, guestSignupHint: { color: theme.colors.brand, fontSize: 11, textAlign: "center", fontWeight: "800", paddingVertical: 3 },
  inlineReplies: { marginTop: 8, marginLeft: 38, borderLeftWidth: 2, borderLeftColor: "rgba(24,184,132,.28)", paddingLeft: 10, gap: 8 }, inlineReply: { paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.line }, inlineReplyHead: { flexDirection: "row", alignItems: "center", gap: 8 }, inlineReplyAvatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: theme.colors.panel2 }, inlineReplyAuthor: { color: theme.colors.text, fontSize: 12, fontWeight: "900" }, inlineReplyBody: { color: theme.colors.soft, fontSize: 13, lineHeight: 19, marginTop: 7 },
  inlineRepliesNested: { marginLeft: 12, paddingLeft: 8 },
  inlineRepliesDeep: { marginLeft: 0, paddingLeft: 6 },
  inlineReplyNested: { borderTopColor: "rgba(145,145,150,.20)" },
  moreRepliesButton: { alignSelf: "flex-start", paddingVertical: 7, paddingRight: 12 }, moreRepliesText: { color: theme.colors.brand, fontSize: 11, fontWeight: "900" }, inlineReplyComposer: { marginTop: 7, marginLeft: 38, gap: 8, padding: 10, borderRadius: 13, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: "rgba(24,184,132,.28)" }, inlineReplyInput: { minHeight: 58, maxHeight: 120, color: theme.colors.text, fontSize: 13, lineHeight: 18, textAlignVertical: "top" }, inlineReplySend: { alignSelf: "flex-end", minWidth: 72, alignItems: "center", borderRadius: 999, backgroundColor: theme.colors.brand, paddingHorizontal: 14, paddingVertical: 9 }, inlineGuestAllowance: { color: theme.colors.muted, fontSize: 10, fontWeight: "700" }, answerEditBox: { gap: 8, padding: 10, borderRadius: 13, backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: "rgba(24,184,132,.35)" }, answerEditInput: { minHeight: 72 }, answerEditActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 14 },
  guestBenefitsBackdrop: { ...StyleSheet.absoluteFillObject, zIndex: 20, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,.64)" }, guestBenefitsCard: { paddingHorizontal: 22, paddingTop: 24, paddingBottom: 34, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel, gap: 13 }, guestBenefitsClose: { position: "absolute", right: 17, top: 15, width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17, backgroundColor: theme.colors.panel2, zIndex: 2 }, guestBenefitsCloseText: { color: theme.colors.soft, fontSize: 23 }, guestBenefitsEyebrow: { color: theme.colors.brand, fontSize: 9, fontWeight: "900", letterSpacing: 1 }, guestBenefitsTitle: { color: theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: "900", paddingRight: 30 }, guestBenefitsIntro: { color: theme.colors.muted, fontSize: 13, marginBottom: 3 }, guestBenefit: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 5 }, guestBenefitIcon: { width: 36, fontSize: 25 }, guestBenefitTitle: { color: theme.colors.text, fontSize: 13, fontWeight: "900" }, guestBenefitBody: { maxWidth: 290, color: theme.colors.muted, fontSize: 11, lineHeight: 16, marginTop: 2 }, guestBenefitsPrimary: { minHeight: 50, marginTop: 5, alignItems: "center", justifyContent: "center", borderRadius: 15, backgroundColor: theme.colors.brand }, guestBenefitsPrimaryText: { color: "#06291e", fontWeight: "900", fontSize: 15 }, guestBenefitsSecondary: { minHeight: 42, alignItems: "center", justifyContent: "center" }, guestBenefitsSecondaryText: { color: theme.colors.soft, fontWeight: "800", fontSize: 13 },
  groupCreate: { backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 20, padding: 15, gap: 12 }, discoverGroup: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.panel, borderWidth: 1, borderColor: theme.colors.line, borderRadius: 16, padding: 14 }, joined: { color: theme.colors.brand, fontWeight: "800", fontSize: 12 }, joinButton: { backgroundColor: theme.colors.brand, borderRadius: 999, paddingHorizontal: 15, paddingVertical: 9 }, joinButtonText: { color: "#06291e", fontWeight: "800" },
  contentLight: { gap: 9 },
  quickComposerLight: { borderColor: "rgba(255,255,255,0.72)", borderRadius: 18, backgroundColor: "rgba(255,255,255,0.90)", shadowColor: "#101828", shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 5 },
  composerPromptLight: { borderColor: "rgba(255,255,255,0.62)", backgroundColor: "rgba(240,242,245,0.86)" },
  topicTitleSelected: { color: theme.colors.text },
  topicCardLight: { borderColor: "transparent", shadowOpacity: 0, elevation: 0 },
  topicCardDark: { borderColor: "transparent", shadowOpacity: 0 },
  topicTitleDark: { color: "#edf8f2" },
  topicSubtitleDark: { color: "#a7c1b5" },
  feedControlsLight: { borderBottomColor: "#e4e6eb" },
  postCardLight: { marginHorizontal: 0, borderColor: "rgba(255,255,255,0.74)", borderRadius: 20, backgroundColor: "rgba(255,255,255,0.92)", shadowColor: "#101828", shadowOpacity: 0.14, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6, paddingHorizontal: 16 },
  inlineCommunitiesLight: { marginHorizontal: 0, borderColor: "rgba(255,255,255,0.72)", borderRadius: 20, backgroundColor: "rgba(255,255,255,0.90)", shadowColor: "#101828", shadowOpacity: 0.13, shadowRadius: 15, shadowOffset: { width: 0, height: 8 }, elevation: 5 },
  inlineCommunityCardLight: { borderColor: "rgba(255,255,255,0.62)", backgroundColor: "rgba(240,242,245,0.84)", shadowColor: "#101828", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  // Keep category choices in one short, Uber-like horizontal row.
  topicCardHorizontal: { flex: 1, minWidth: 0, minHeight: 66, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
  topicInlineLabelHorizontal: { maxWidth: "100%", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  topicTitleHorizontal: { flexShrink: 1, color: theme.colors.muted, fontWeight: "600", textAlign: "center", letterSpacing: -0.28 },
  // Reference composition: a single inset card with a triangular people
  // cluster, one benefit sentence, and a compact map affordance.
  peopleDiscoveryReferenceFrame: { padding: 10, backgroundColor: "#101010", borderColor: "#2f2f2f", borderRadius: 16, shadowColor: "#000000", shadowOpacity: 0.38, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 7 },
  peopleDiscoveryReferenceInner: { minHeight: 112, flexDirection: "row", alignItems: "center", borderRadius: 4, backgroundColor: "#252525", paddingHorizontal: 14, shadowColor: "#000000", shadowOpacity: 0.20, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  peopleDiscoveryTriangle: { width: 104, height: 86, flexShrink: 0, position: "relative" },
  peopleDiscoveryTriangleAvatar: { position: "absolute", borderRadius: 999, backgroundColor: "#d9f9ea", padding: 1, shadowColor: "#000000", shadowOpacity: 0.36, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  peopleDiscoveryTriangleAvatar0: { left: 0, top: 17, width: 54, height: 54, zIndex: 2 },
  peopleDiscoveryTriangleAvatar1: { left: 39, top: 1, width: 44, height: 44, zIndex: 3 },
  peopleDiscoveryTriangleAvatar2: { left: 42, top: 43, width: 42, height: 42, zIndex: 1 },
  peopleDiscoveryTriangleAvatarImage: { width: "100%", height: "100%", borderRadius: 999, backgroundColor: "#d9f9ea" },
  peopleDiscoveryTriangleInitials: { color: "#087254", fontSize: 16, lineHeight: 45, textAlign: "center", fontWeight: "900" },
  peopleDiscoveryReferenceCopy: { flex: 1, minWidth: 0, paddingHorizontal: 8 },
  peopleDiscoveryReferenceMap: { width: 82, height: 68, alignItems: "center", justifyContent: "center" },
  peopleDiscoveryReferenceMapImage: { width: 78, height: 63, borderRadius: 7 },
  peopleDiscoveryReferenceMapCard: { width: 78, height: 58, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: "#080808", transform: [{ rotate: "-9deg" }], shadowColor: "#000000", shadowOpacity: 0.32, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  peopleDiscoveryReferenceMapIcon: { width: 27, height: 27, marginTop: -8 },
  peopleDiscoveryReferenceMapCardText: { position: "absolute", top: 8, right: 8, color: "#ffffff", fontSize: 8, lineHeight: 9, fontWeight: "800" },
  peopleDiscoveryReferenceMapDots: { position: "absolute", bottom: 7, left: 11, flexDirection: "row", alignItems: "center", gap: 4 },
  peopleDiscoveryReferenceMapDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#303030", borderWidth: 1, borderColor: "#414141" },
  peopleDiscoveryReferenceMapDotActive: { width: 11, height: 11, borderRadius: 6, backgroundColor: "#ffffff" },
  // Compact referral card: people, benefit, then a direct map affordance.
  peopleDiscoveryTeaserCompact: { minHeight: 88, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 13 },
  peopleDiscoveryTeaserAvatarsCompact: { width: 112, height: 54, flexShrink: 0 },
  peopleDiscoveryTeaserCopyCompact: { flex: 1, minWidth: 0 },
  peopleDiscoveryMapCompactAction: { width: 58, minHeight: 58, alignItems: "center", justifyContent: "center", gap: 1, borderRadius: 14, backgroundColor: "#292929", borderWidth: 1, borderColor: "rgba(255,255,255,.10)" },
  peopleDiscoveryMapCompactIcon: { width: 30, height: 30 },
  peopleDiscoveryMapCompactText: { color: "#d6e6df", fontSize: 8, lineHeight: 10, fontWeight: "800", textAlign: "center" },
  // Vertical promo treatment: people first, then a distinct map tile.
  peopleDiscoveryTeaserVertical: { padding: 18, gap: 16 },
  peopleDiscoveryTeaserVerticalHeader: { alignItems: "center", gap: 11 },
  peopleDiscoveryTeaserCopyVertical: { alignItems: "center" },
  peopleDiscoveryMapTile: { minHeight: 104, flexDirection: "row", alignItems: "center", gap: 12, overflow: "hidden", borderRadius: 18, backgroundColor: "#292929", paddingHorizontal: 16, borderWidth: 1, borderColor: "rgba(255,255,255,.10)" },
  peopleDiscoveryMapTileGlow: { position: "absolute", width: 180, height: 180, right: -50, top: -100, borderRadius: 999, backgroundColor: "rgba(24,193,138,.16)" },
  peopleDiscoveryMapTileIcon: { width: 54, height: 54 },
  peopleDiscoveryMapTileCopy: { flex: 1, minWidth: 0 },
  peopleDiscoveryMapTileTitle: { color: "#ffffff", fontSize: 17, lineHeight: 21, fontWeight: "800" },
  peopleDiscoveryMapTileBody: { color: "#b9c0bd", fontSize: 12, lineHeight: 16, marginTop: 2, fontWeight: "500" },
  peopleDiscoveryMapTileArrow: { color: "#ffffff", fontSize: 30, lineHeight: 32, fontWeight: "400" },
  peopleDiscoveryTeaserTopSpacious: { gap: 28 },
  peopleDiscoveryTeaserAvatarsLarge: { width: 124, height: 58 },
  peopleDiscoveryTeaserAvatarWrapLarge: { width: 58, height: 58, borderRadius: 29, padding: 3 },
  peopleDiscoveryTeaserAvatarOverlapLarge: { marginLeft: -12 },
  peopleDiscoveryTeaserAvatarLarge: { borderRadius: 25 },
  peopleDiscoveryTeaserAvatarImageLarge: { borderRadius: 25 },
  peopleDiscoveryTeaserInitialsLarge: { fontSize: 18, lineHeight: 52 },
  peopleDiscoveryTeaserMoreLarge: { width: 38, height: 38, marginLeft: -10, borderRadius: 19 },
  peopleDiscoveryTeaserMoreTextLarge: { fontSize: 12 },
  peopleDiscoveryTeaserMapActionIconLarge: { width: 28, height: 28 },
  // Testimonials intentionally stay neutral so the review, rather than a
  // themed frame or pager, is the focal point (like Uber's promo carousel).
  communityReviewCardUber: { minHeight: 104, backgroundColor: "#e7e7e7", borderColor: "#d4d4d4", borderRadius: 20, shadowColor: "#000000", shadowOpacity: 0.16, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  communityReviewAvatarWrapUber: { backgroundColor: "#ffffff", shadowOpacity: 0.12, elevation: 2 },
  textPrimaryLight: { color: "#151719" },
  textBodyLight: { color: "#1c1e21" },
  textSecondaryLight: { color: "#65676b" },
  relevanceTitleCompact: { fontSize: 17, lineHeight: 21, fontWeight: "700" },
  feedControlsCompact: { minHeight: 46 },
  feedLocationButtonCompact: { minHeight: 46 },
  languageQuickToggle: { minWidth: 42, height: 32, marginLeft: 8, paddingHorizontal: 8, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#252927", borderWidth: 1, borderColor: "rgba(255,255,255,.12)" },
  languageQuickToggleLight: { backgroundColor: "#ffffff", borderColor: "rgba(15,23,42,.14)" },
  languageQuickToggleText: { color: theme.colors.brand, fontSize: 12, lineHeight: 15, fontWeight: "900" },
  inlineCommunitiesFeatured: { marginTop: 16, marginBottom: 14, borderColor: "rgba(116, 209, 165, 0.42)", backgroundColor: "#1d211f", shadowOpacity: 0.46, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  inlineCommunityCardFeatured: { backgroundColor: "#292c2b", borderColor: "rgba(255,255,255,.13)", shadowOpacity: 0.34, elevation: 5 },
  referralLeads: { marginTop: 2, marginBottom: 14, paddingVertical: 14, gap: 8, borderRadius: 19, borderWidth: 1, borderColor: "rgba(255,255,255,.12)", backgroundColor: "#181a19", shadowColor: "#000", shadowOpacity: .32, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  referralLeadsLight: { backgroundColor: "#ffffff", borderColor: "rgba(15,23,42,.10)", shadowColor: "#101828", shadowOpacity: .12 },
  referralLeadsHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 },
  referralLeadsTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900", marginTop: 2 },
  referralLeadsHint: { color: theme.colors.brand, fontSize: 11, fontWeight: "900" },
  referralLeadsBody: { color: theme.colors.muted, fontSize: 11, lineHeight: 16, paddingHorizontal: 16 },
  referralLeadsRail: { paddingHorizontal: 16, gap: 10 },
  referralLeadCard: { width: 132, minHeight: 151, alignItems: "center", padding: 11, borderRadius: 15, borderWidth: 1, borderColor: "rgba(255,255,255,.09)", backgroundColor: "#262928" },
  referralLeadCardLight: { backgroundColor: "#f1f4f3", borderColor: "rgba(15,23,42,.08)" },
  referralLeadAvatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#d9fae9" },
  referralLeadAvatarImage: { borderRadius: 21 },
  referralLeadInitials: { color: "#087052", fontSize: 14, fontWeight: "900" },
  referralLeadName: { width: "100%", color: theme.colors.text, fontSize: 12, fontWeight: "900", textAlign: "center", marginTop: 7 },
  referralLeadReason: { width: "100%", color: theme.colors.muted, fontSize: 9, fontWeight: "700", textAlign: "center", marginTop: 3 },
  referralLeadAsk: { width: "100%", minHeight: 29, alignItems: "center", justifyContent: "center", marginTop: "auto", borderRadius: 15, backgroundColor: theme.colors.brand },
  referralLeadAskText: { color: "#06291e", fontSize: 11, fontWeight: "900" },
});
