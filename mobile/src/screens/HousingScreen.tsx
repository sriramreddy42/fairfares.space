import { decideRepeatRides } from "../api/client";
import { RepeatDates } from "../components/RepeatDates";
import { usePersonalStops } from "../utils/usePersonalStops";
import { favoriteLimit, personalStop, privateStop, rankedStops, stopKey, type PersonalStop } from "../utils/personalStops";
import { createRideSelections } from "../utils/rideSelection";
import { suppressStoreReview } from "../utils/storeReview";
import { pickupLabels, resolvePickupPosition, usablePickupFix, withinPickupDeadline } from "../utils/ridePickup";
import { listingError, type ListingStep } from "../utils/rideListing";
import { canCancelPickup, cancellationWarning, riderNoShowEligible, rideNoShowEligible } from "../utils/rideCancellation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "react-native-get-random-values";
import * as Location from "expo-location";
import { BlurView } from "expo-blur";
import { ActivityIndicator, Alert, AppState, Image, ImageBackground, ImageSourcePropType, KeyboardAvoidingView, LayoutAnimation, LayoutChangeEvent, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useColorScheme, useWindowDimensions, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { absoluteAssetUrl, createMobileRide, deleteMobileRide, getCachedHousingAreaStats, getCars, getHousingAreaStats, getMyRentalCarListings, getRideActivityDetail, getRideActivitySummary, getRideDriverLocation, getRideAvailability, getRides, getRidePlaceSuggestions, recentRideActivity, recordPublicStopSelection, ridePlaceSearch, hydrateCachedHousingAreaStats, HousingAreaStat, listRentalCar, quoteRentalCar, rateCompletedRide, reportMobileRideIssue, respondToRideDispatch, reverseGeocodeRideLocation, RideDispatchAction, rideMapUrl, RidePlaceSuggestion, submitRideDriverManualVerification, submitAppFeedback, trackProductEvent, updateMobileRide, updateRideDriverLocation } from "../api/client";
import { appAssets } from "../assets";
import { HousingCard } from "../components/HousingCard";
import { DateTimeField } from "../components/DateTimeField";
import { EmbeddedRideMap, RideMapPoint } from "../components/RideMap";
import { nextRideQueueChoice } from "../utils/rideQueue";
import { compactRideRoute } from "../utils/rideLabels";
import { SectionHeader } from "../components/SectionHeader";
import { UserAvatar } from "../components/UserAvatar";
import { MemberRatingsSheet } from "../components/MemberRatingsSheet";
import { isLightAppearance, theme } from "../theme";
import { useResponsiveLayout } from "../utils/layout";
import { avatarInitials } from "../utils/text";
import { formatRideDistance } from "../utils/rideDistance";
import { BootstrapPayload, Car, HousingPost, RentalCarListingInput, RentalQuote, RentalSearchInput, RideInput, RidePost, RideType } from "../types";
import { mapDirectionsUrl, mapSearchUrl, nativeMapProviderName } from "../utils/maps";
import { shareCarpoolListing } from "../utils/listingShare";
import { deviceAddressCityLabel, explicitUsState, locationCountryCodeFromLabel } from "../utils/locationRegion";
import { requestUserLocationPermission } from "../utils/locationPermission";
import { driverWatchOptions, ensureActiveTripLocationReady, explainAndroidNotificationSetup, explainBackgroundLocationSetup, publishDriverPosition, requestActiveTripLocationPermission, startActiveRideLocationSharing, stopActiveRideLocationSharing } from "../utils/activeRideLocation";
import { pickCompressedImages, takeCompressedCameraImage } from "../utils/imageUpload";
import { canReviewTrip } from "../utils/completedRide";
import { useLanguage } from "../i18n";

type Props = {
  data: BootstrapPayload | null;
  posts: HousingPost[];
  cars: Car[];
  selectedNeed: string;
  selectedCategory: string;
  selectedGender: string;
  selectedBudget: string;
  selectedSort: "distanceAsc" | "distanceDesc" | "rentAsc" | "rentDesc";
  onMessage: (post: HousingPost) => void;
  onRideMessage: (ride: RidePost) => void;
  sentPostIds?: string[];
  sentRideIds?: string[];
  onSendPostMessage?: (post: HousingPost, message: string) => Promise<void>;
  onOpenPostConversation?: (post: HousingPost) => void;
  onOpenMessenger: () => void;
  onNeedSelect: (need: string) => void;
  onAreaSelect: (area: string) => void;
  onOpenSearch: () => void;
  hasExactLocationSearch?: boolean;
  onCategorySelect: (category: string) => void;
  onGenderSelect: (gender: string) => void;
  onBudgetSelect: (budget: string) => void;
  onSortSelect: (sort: "distanceAsc" | "distanceDesc" | "rentAsc" | "rentDesc") => void;
  onPostNeed: (intent?: string) => void;
  onRequireLogin?: () => void;
  onBookCar: (car: Car, details?: Partial<RentalSearchInput>, paymentOption?: "hold" | "full") => void;
  onBottomTabsHiddenChange?: (hidden: boolean) => void;
  onBottomTabsCompactChange?: (compact: boolean) => void;
  focusWelcomeKey?: number;
  focusListingResultsKey?: number;
  carpoolFocusKey?: number;
  rentalFocusKey?: number;
  rideOwnerOpenToken?: number;
  rideOwnerOpenTarget?: "workspace" | "requests" | "listings";
  rideOwnerEditId?: string;
  rideOwnerFocusId?: string;
  onRideOwnerClosed?: () => void;
  linkedHousingPost?: HousingPost | null;
  linkedCarpoolRide?: RidePost | null;
  rideSearchTarget?: RideSearchTarget | null;
  onLinkedHousingPostOpened?: () => void;
  onHousingDetailClosed?: () => void;
  onManageHousingListing?: (post: HousingPost) => void;
  onGoHome: () => void;
  onOpenAskCommunity?: () => void;
  onLinkedCarpoolRideOpened?: () => void;
  onRideSearchTargetOpened?: () => void;
  discoveryLocation?: string;
  showSearchResults?: boolean;
  isSearchRefreshing?: boolean;
};

export type RideSearchTarget = {
  origin: string;
  destination: string;
  pickupDate?: string;
  originLat?: number | null;
  originLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
};

type CurrentRideLocation = {
  detail: string;
  label: string;
  coords: {
    latitude: number;
    longitude: number;
  };
};

type DriverLocationStatus = {
  available: boolean;
  distanceMiles?: number;
  etaMinutes?: number | null;
  source?: "GEOAPIFY" | "GOOGLE_DIRECTIONS" | "ROUTED" | "STRAIGHT_LINE";
  ageSeconds?: number;
};

const quickLinks: Array<{
  key: "earn" | "cheapRide" | "carpoolMove";
  title: string;
  accent: string;
}> = [
  {
    key: "earn",
    title: "List a ride in your area",
    accent: theme.colors.brand
  },
  {
    key: "cheapRide",
    title: "Find affordable rides nearby",
    accent: theme.colors.blue
  },
  {
    key: "carpoolMove",
    title: "Traveling farther? Try carpool",
    accent: "#9b5cff"
  }
];

const SEARCH_PHRASE_AUTO_SLIDE_MS = 1800;
const QUICK_LINK_TYPE_MS = 85;
const QUICK_LINK_WORD_PAUSE_MS = 1200;
const quickLinkWords = ["RIDES", "RENTALS", "ROOMMATES", "CARPOOL"];
const rentalPromoSlides = [appAssets.rentalCarouselPriceMatch, appAssets.rentalCarouselHowItWorks];

const driverBadges: Record<string, { te: string; color: string; icon: string }> = {
  "New to FairFares": { te: "FairFaresకి కొత్త", color: "#9ACAFF", icon: "✦" },
  "Frequently cancels": { te: "తరచూ రద్దు చేస్తారు", color: "#FFAB9C", icon: "!" },
  "Rarely cancels": { te: "అరుదుగా రద్దు చేస్తారు", color: "#80E4BC", icon: "✓" },
  "Safe driver": { te: "జాగ్రత్తగా నడుపుతారు", color: "#80E4BC", icon: "✓" }
};

function RentalCarImage({ uri, name }: { uri: string; name: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [uri]);

  return (
    <Image
      source={!uri || failed ? appAssets.carFallback : { uri }}
      style={styles.carMiniImage}
      resizeMode="cover"
      onError={() => setFailed(true)}
      accessibilityLabel={`${name} rental car`}
    />
  );
}

function RentalPromoCarousel({ onPress }: { onPress: () => void }) {
  const { width: viewportWidth } = useWindowDimensions();
  const slideWidth = Math.max(280, viewportWidth - 28);
  const [activeSlide, setActiveSlide] = useState(0);
  return (
    <View style={styles.rentalCarouselShell}>
      <ScrollView
        horizontal
        pagingEnabled
        decelerationRate="fast"
        snapToInterval={slideWidth}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => setActiveSlide(Math.round(event.nativeEvent.contentOffset.x / slideWidth))}
      >
        {rentalPromoSlides.map((source, index) => (
          <TouchableOpacity key={index} activeOpacity={0.9} onPress={onPress} style={[styles.rentalCarouselSlide, { width: slideWidth }]} accessibilityLabel={index === 0 ? "How FairFares car rentals work" : "FairFares price match guarantee"}>
            <Image source={source} style={styles.rentalCarouselImage} resizeMode="cover" />
          </TouchableOpacity>
        ))}
      </ScrollView>
      <View style={styles.rentalCarouselDots} accessibilityLabel={`Slide ${activeSlide + 1} of ${rentalPromoSlides.length}`}>
        {rentalPromoSlides.map((_, index) => <View key={index} style={[styles.rentalCarouselDot, index === activeSlide && styles.rentalCarouselDotActive]} />)}
      </View>
    </View>
  );
}

const roomTypes: Array<{ label: string; category: string; icon: ImageSourcePropType }> = [
  { label: "Shared Room", category: "shared_room", icon: appAssets.roommates },
  { label: "Single Room", category: "single_room", icon: appAssets.bed },
  { label: "Paying Guest", category: "paying_guest", icon: appAssets.bed }
];
const housingIntentCards = [
  { value: "need_place", icon: require("../../assets/housing-needs/find-place.png"), title: "I need a place", subtitle: "Find rooms and homes", accent: "#f6b34d" },
  { value: "need_roommates", icon: require("../../assets/housing-needs/roommates.png"), title: "I need roommates", subtitle: "Find people to share with", accent: "#4ad99b" },
  { value: "have_place", icon: require("../../assets/housing-needs/list-property.png"), title: "I have a place", subtitle: "List a room or property", accent: "#67a9ff" },
  { value: "ride_need", icon: require("../../assets/housing-needs/find-ride.png"), title: "I need a ride", subtitle: "Find or offer a ride", accent: "#ff8d73" }
] as const;

const housingSearchPhrases = ["Search housing", "City or area"];
const rideSearchPhrases = ["Where are you going?"];
const rentalSearchPhrases = ["Search rental cars", "Airport pickup"];
const cityLocalityPresets: Record<string, string[]> = {
  "denver, co": ["Downtown Denver", "Capitol Hill", "Cherry Creek", "Five Points", "LoDo", "RiNo", "Highlands", "DU Area", "Aurora", "Lakewood", "Boulder"],
  "los angeles, ca": ["Downtown LA", "Hollywood", "Koreatown", "Santa Monica", "Westwood", "Culver City", "Pasadena", "Glendale", "Long Beach", "Irvine"],
  "austin, tx": ["Downtown Austin", "West Campus", "North Austin", "South Congress", "Riverside", "The Domain", "Round Rock", "Cedar Park"],
  "miami, fl": ["Downtown Miami", "Brickell", "Wynwood", "Coral Gables", "Doral", "Miami Beach", "Aventura", "Kendall"]
};
const sortOptions: Array<{ label: string; value: Props["selectedSort"] }> = [
  { label: "Distance ↑", value: "distanceAsc" },
  { label: "Distance ↓", value: "distanceDesc" },
  { label: "Rent ↑", value: "rentAsc" },
  { label: "Rent ↓", value: "rentDesc" }
];
const genderOptions = ["Any", "Female", "Male", "Couple", "Family"];
function formatDeviceAddress(address: Location.LocationGeocodedAddress | null | undefined) {
  if (!address) return "";
  const streetParts = [address.name, address.street].filter(Boolean);
  const street = streetParts.length
    ? Array.from(new Set(streetParts.map((part) => String(part).trim()).filter(Boolean))).join(" ")
    : "";
  const cityLabel = deviceAddressCityLabel(address);
  const postal = address.postalCode || "";
  return [street, cityLabel, postal]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(", ");
}

function hasRideCoordinates(latitude: number | null | undefined, longitude: number | null | undefined) {
  return typeof latitude === "number"
    && Number.isFinite(latitude)
    && latitude >= -90
    && latitude <= 90
    && typeof longitude === "number"
    && Number.isFinite(longitude)
    && longitude >= -180
    && longitude <= 180
    // 0,0 is our missing-geocode sentinel. Either coordinate can otherwise
    // legitimately be zero (for example, a route on the equator or prime
    // meridian), so do not reject it individually.
    && !(Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001);
}

function looksLikeBroadRideCityQuery(value: string) {
  const text = value.trim();
  if (text.length < 3) return false;
  if (/[,\d]/.test(text)) return false;
  if (/\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|station|airport|terminal|university|college|mall|hotel|apartments?)\b/i.test(text)) {
    return false;
  }
  return text.split(/\s+/).length <= 3;
}

const budgetValues = [700, 900, 1200, 1600, 2000];
const renterAgeOptions = ["21-24", "25+"];
const rideModes: Array<{ type: RideType; title: string; copy: string }> = [
  { type: "GENERAL_REQUEST", title: "Request a ride", copy: "Point-to-point ride for today or later." },
  { type: "SCHEDULED_REQUEST", title: "Scheduled", copy: "Recurring commute with daily ride instances." },
  { type: "CARPOOL_REQUEST", title: "Find carpool", copy: "Match with drivers going your direction." },
  { type: "CARPOOL_OFFER", title: "Offer a ride", copy: "List route, seats, luggage, and contribution." }
];
const indiaRidePopularCities: RidePlaceSuggestion[] = [
  { label: "Bengaluru, Karnataka, India", main: "Bengaluru", secondary: "Karnataka, India", distanceMiles: null, lat: 12.9716, lng: 77.5946, source: "country-fallback" },
  { label: "Chennai, Tamil Nadu, India", main: "Chennai", secondary: "Tamil Nadu, India", distanceMiles: null, lat: 13.0827, lng: 80.4365, source: "country-fallback" },
  { label: "Mumbai, Maharashtra, India", main: "Mumbai", secondary: "Maharashtra, India", distanceMiles: null, lat: 19.0760, lng: 72.8777, source: "country-fallback" },
  { label: "Pune, Maharashtra, India", main: "Pune", secondary: "Maharashtra, India", distanceMiles: null, lat: 18.5204, lng: 73.8567, source: "country-fallback" },
  { label: "Delhi, India", main: "Delhi", secondary: "India", distanceMiles: null, lat: 28.6139, lng: 77.2090, source: "country-fallback" },
  { label: "Vijayawada, Andhra Pradesh, India", main: "Vijayawada", secondary: "Andhra Pradesh, India", distanceMiles: null, lat: 16.5062, lng: 80.6480, source: "country-fallback" },
  { label: "Visakhapatnam, Andhra Pradesh, India", main: "Visakhapatnam", secondary: "Andhra Pradesh, India", distanceMiles: null, lat: 17.6868, lng: 83.2185, source: "country-fallback" },
  { label: "Warangal, Telangana, India", main: "Warangal", secondary: "Telangana, India", distanceMiles: null, lat: 17.9689, lng: 79.5941, source: "country-fallback" },
];
const usRidePopularCities: RidePlaceSuggestion[] = [
  { label: "New York, NY, USA", main: "New York", secondary: "NY, USA", distanceMiles: null, lat: 40.7128, lng: -74.0060, source: "country-fallback" },
  { label: "Los Angeles, CA, USA", main: "Los Angeles", secondary: "CA, USA", distanceMiles: null, lat: 34.0522, lng: -118.2437, source: "country-fallback" },
  { label: "Chicago, IL, USA", main: "Chicago", secondary: "IL, USA", distanceMiles: null, lat: 41.8781, lng: -87.6298, source: "country-fallback" },
  { label: "Denver, CO, USA", main: "Denver", secondary: "CO, USA", distanceMiles: null, lat: 39.7392, lng: -104.9903, source: "country-fallback" },
];

function mergeRidePopularCities(
  activeCities: RidePlaceSuggestion[],
  countryFallback: RidePlaceSuggestion[],
) {
  const merged: RidePlaceSuggestion[] = [];
  const seenCities = new Set<string>();
  for (const place of [...activeCities, ...countryFallback]) {
    const cityName = String(place.main || place.label.split(",", 1)[0] || "").trim().toLocaleLowerCase();
    if (!cityName || seenCities.has(cityName)) continue;
    seenCities.add(cityName);
    merged.push(place);
    if (merged.length >= 8) break;
  }
  return merged;
}

function bundledRideCityImage(place: Pick<RidePlaceSuggestion, "label" | "main">): ImageSourcePropType {
  const location = `${place.main} ${place.label}`.toLowerCase();
  if (location.includes("new york")) return appAssets.cityNewYork;
  if (location.includes("los angeles")) return appAssets.cityLosAngeles;
  if (location.includes("denver")) return appAssets.cityDenver;
  if (location.includes("austin")) return appAssets.cityAustin;
  if (location.includes("miami")) return appAssets.cityMiami;
  if (location.includes("bengaluru") || location.includes("bangalore")) return appAssets.cityBengaluru;
  if (location.includes("mumbai")) return appAssets.cityMumbai;
  return appAssets.launchCityscape;
}
const rideServicePosters: Array<{
  key: "scheduled" | "general" | "carpool";
  type: RideType;
  title: string;
  subtitle: string;
  stat: string;
  insight: string;
  tint: string;
  glyph: "scheduled" | "general" | "carpool";
  register: string;
  works: string[];
  access: string;
  available: boolean;
}> = [
  {
    key: "scheduled",
    type: "SCHEDULED_REQUEST",
    title: "Scheduled rides",
    subtitle: "Available soon",
    stat: "Example: Lone Tree to DU every weekday at 8:00 AM.",
    insight: "Scheduled rides will be available soon. For now, use Carpool to share a route with riders already going the same direction.",
    tint: "#8a5a00",
    glyph: "scheduled",
    register: "Enter pickup, destination, days, time, seats, and notes.",
    works: ["Create the schedule.", "Matched drivers or riders respond.", "Use Activity and Chitthi for each accepted ride."],
    access: "Choose this when the same route repeats.",
    available: false
  },
  {
    key: "general",
    type: "GENERAL_REQUEST",
    title: "General rides",
    subtitle: "Available soon",
    stat: "Example: Downtown to the train station today at 6:00 PM",
    insight: "General rides will be available soon. For now, use Carpool for shared route matching and direct rider-driver agreement.",
    tint: "#243b73",
    glyph: "general",
    register: "Enter pickup, destination, date/time, seats, luggage, and notes.",
    works: ["Choose pickup and destination from FairFares suggestions.", "Review the route and suggested contribution.", "Use Chitthi before requesting or accepting to confirm details."],
    access: "Choose this for one ride inside or near the city.",
    available: false
  },
  {
    key: "carpool",
    type: "CARPOOL_REQUEST",
    title: "Carpool",
    subtitle: "Shared route, shared cost",
    stat: "Example: Your city to a nearby city or a longer interstate route",
    insight: "Best when riders and drivers are already going the same direction. Useful for longer trips, airport runs, or shared commutes.",
    tint: "#0f5f4b",
    glyph: "carpool",
    register: "Enter route, date/time, seats, luggage, and contribution.",
    works: ["Drivers list open seats.", "Riders request seats on matching routes.", "Both sides confirm details in Chitthi."],
    access: "Choose this for city-to-city, long-distance, or shared-cost rides.",
    available: true
  }
];
const rideOfferSurfaces: Array<{
  key: "scheduled" | "general" | "carpool";
  title: string;
  subtitle: string;
  note: string;
  type: RideType;
  symbol: string;
  available: boolean;
}> = [
  {
    key: "scheduled",
    title: "Offer scheduled ride",
    subtitle: "Available soon",
    note: "Driver can offer recurring seats on this schedule. Include weekdays, pickup window, seat count, and contribution.",
    type: "CARPOOL_OFFER",
    symbol: "SOON",
    available: false
  },
  {
    key: "general",
    title: "Offer general ride",
    subtitle: "Available soon",
    note: "Driver can offer a one-time ride. Include pickup area, drop-off area, available time, seats, and contribution.",
    type: "CARPOOL_OFFER",
    symbol: "SOON",
    available: false
  },
  {
    key: "carpool",
    title: "Offer carpool",
    subtitle: "Shared route and seats",
    note: "Driver can offer open seats on a shared route. Include route, seat count, luggage space, timing, and contribution.",
    type: "CARPOOL_OFFER",
    symbol: "POOL",
    available: true
  }
];
const rideFlowSteps = ["List route", "Match nearby", "Request seat", "Ride together"];
const rideLifecycleStates = ["Requested", "Matching", "Accepted", "En route", "Arrived", "In progress", "Completed"];
const rideOwnerRequestStates = ["Listed", "Request", "Accepted", "Arriving", "Completed"];
const rideDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const timeOptions = Array.from({ length: 48 }, (_, index) => {
  const hour = Math.floor(index / 2);
  const minute = index % 2 === 0 ? "00" : "30";
  const date = new Date(`2026-01-01T${String(hour).padStart(2, "0")}:${minute}:00`);
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
});

function isoDateFromNow(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localIsoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function estimatedRideRouteKilometers(
  originLat: number | null | undefined,
  originLng: number | null | undefined,
  destinationLat: number | null | undefined,
  destinationLng: number | null | undefined,
) {
  if (![originLat, originLng, destinationLat, destinationLng].every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const latitudeDelta = toRadians((destinationLat as number) - (originLat as number));
  const longitudeDelta = toRadians((destinationLng as number) - (originLng as number));
  const startLatitude = toRadians(originLat as number);
  const endLatitude = toRadians(destinationLat as number);
  const arc = Math.min(1, Math.sin(latitudeDelta / 2) ** 2 + Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta / 2) ** 2);
  const straightLineKm = 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
  // A light road-distance multiplier is used until live turn-by-turn routing
  // is needed. The UI calls this an estimate and always leaves the final fare editable.
  return Math.max(1, Math.round(straightLineKm * 1.22));
}

function addDays(dateText: string, days: number) {
  const date = new Date(`${dateText}T00:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateOptionsFromToday(count = 90) {
  return Array.from({ length: count }, (_, index) => isoDateFromNow(index));
}

function todayIsoDate() {
  return isoDateFromNow(0);
}

function flexibleRideSchedule(date = todayIsoDate()) {
  return { pickupDate: date, startDate: date, pickupTime: "", departureFlexMinutes: "1440" };
}

function isSpecificRideLocationText(value: string) {
  return /\d/.test(value)
    || /\b(?:airport|apartments?|apt|station|terminal|building|ave(?:nue)?|street|st\.?|road|rd\.?|boulevard|blvd\.?|colony)\b/i.test(value);
}

function isBroadRidePlaceLabel(value: string) {
  const firstPart = value.split(",")[0].trim();
  return firstPart.split(/\s+/).length <= 2 && !isSpecificRideLocationText(value);
}

function formatDateLabel(dateText: string) {
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) return dateText || "Choose date";
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function timeTextToMinutes(timeText: string) {
  const match = String(timeText || "10:00 AM").trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return 600;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === "PM" && hours !== 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function minimumPickupTimeToday() {
  const now = new Date();
  now.setMinutes(now.getMinutes() === 0 ? 0 : 60, 0, 0);
  return now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function firstAllowedPickupTime(pickupDate: string) {
  if (pickupDate !== todayIsoDate()) return timeOptions[0];
  const minimum = timeTextToMinutes(minimumPickupTimeToday());
  return timeOptions.find((time) => timeTextToMinutes(time) >= minimum) || timeOptions[timeOptions.length - 1];
}

function ridePickupIsInPast(pickupDate: string, pickupTime: string) {
  if (!pickupDate || !pickupTime) return false;
  const [year, month, day] = pickupDate.split("-").map(Number);
  if (!year || !month || !day) return true;
  const minutes = timeTextToMinutes(pickupTime);
  const pickup = new Date(year, month - 1, day, Math.floor(minutes / 60), minutes % 60, 0, 0);
  return Number.isNaN(pickup.getTime()) || pickup.getTime() < Date.now();
}

function rentalDays(search: RentalSearchInput) {
  const pickup = new Date(`${search.pickupDate}T00:00:00`);
  const dropoff = new Date(`${search.returnDate}T00:00:00`);
  const diff = Math.ceil((dropoff.getTime() - pickup.getTime()) / 86400000);
  return Number.isFinite(diff) && diff > 0 ? diff : 0;
}

function durationRateTier(days: number) {
  if (days >= 30) return { rate: 0.3, label: "Monthly rate" };
  if (days >= 7) return { rate: 0.15, label: "Weekly rate" };
  return { rate: 0, label: "Standard rate" };
}

function rentalLengthText(days: number) {
  if (days <= 0) return "Choose valid dates";
  if (days >= 30) {
    const months = days / 30;
    return `${days} days · about ${Number.isInteger(months) ? months : months.toFixed(1)} months`;
  }
  return `${days} days`;
}

function displayedRentalRate(price: number | string, days: number) {
  const daily = Math.max(0, Number(price || 0));
  const tier = durationRateTier(days);
  const effective = Math.round(daily * (1 - tier.rate) * 100) / 100;
  return { daily, effective, tier };
}

function durationSavingsText(price: number | string, days: number) {
  const tier = durationRateTier(days);
  const daily = Number(price || 0);
  const savings = daily > 0 && days > 0 ? daily * days * tier.rate : 0;
  if (!tier.rate || savings <= 0) return "";
  return `${tier.label}: save about $${savings.toFixed(2)} vs daily pricing.`;
}

function dollars(value: unknown) {
  const numeric = Number(value || 0);
  return `$${numeric.toFixed(2)}`;
}

function normalizeLocalityKey(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ").replace(/,\s*(co|ca|tx|fl|usa)$/i, "");
}

function isStreetLikeLocality(value: string) {
  const clean = normalizeLocalityKey(value);
  if (!clean) return false;
  if (/^\d{3,}/.test(clean)) return true;
  if (/\b(?:street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|lane|ln|court|ct|circle|cir|way|place|pl|terrace|ter|parkway|pkwy|highway|hwy)\b\.?/i.test(clean)) return true;
  if (/\b(?:apt|apartment|unit|suite|ste|#)\s*[\w-]+/i.test(clean)) return true;
  if (/\b\d{5}(?:-\d{4})?\b/.test(clean)) return true;
  return false;
}

function cleanLocalityName(value: string, fallbackCity: string) {
  const clean = value
    .replace(/\s+/g, " ")
    .replace(/\b(?:co|ca|tx|fl|usa)\b\.?$/i, "")
    .replace(/[,\s]+$/g, "")
    .trim();
  const cityOnly = normalizeLocalityKey(fallbackCity || "");
  const cleanKey = normalizeLocalityKey(clean);
  if (!clean || cleanKey === cityOnly || cleanKey === "area open") return "";
  if (isStreetLikeLocality(clean)) return "";
  return clean;
}

function localityPresetsForCity(city: string) {
  const cityKey = city.trim().toLowerCase().replace(/\s+/g, " ").replace(/,\s*usa$/i, "");
  return cityLocalityPresets[cityKey] || [];
}

const initialRentalSearch: RentalSearchInput = {
  pickupLocation: "Denver International Airport (DEN)",
  returnLocation: "Denver International Airport (DEN)",
  pickupDate: isoDateFromNow(6),
  returnDate: isoDateFromNow(13),
  pickupTime: "10:00 AM",
  returnTime: "10:00 AM",
  renterAge: "25+",
  discountCode: "",
  days: 7,
  additionalDriverRequested: false,
  additionalDriverName: "",
  additionalDriverAge: ""
};

const initialRentalListingDraft: RentalCarListingInput = {
  name: "",
  brand: "",
  model: "",
  year: "",
  category: "Sedan",
  type: "Economy",
  fuelType: "Gas",
  seats: "5",
  bags: "2",
  doors: "4",
  transmission: "Automatic",
  dailyPrice: "",
  color: "",
  location: "Denver International Airport (DEN)",
  licensePlate: "",
  availableFrom: isoDateFromNow(1),
  availableTo: isoDateFromNow(30),
  features: "Airport pickup, no hidden fees, insured vehicle",
  notes: ""
};

const initialRideForm: RideInput = {
  rideType: "CARPOOL_REQUEST",
  city: "",
  origin: "",
  originLat: null,
  originLng: null,
  destination: "",
  destinationLat: null,
  destinationLng: null,
  pickupDate: isoDateFromNow(1),
  pickupTime: "8:00 AM",
  startDate: isoDateFromNow(1),
  endDate: "",
  daysOfWeek: ["Mon", "Tue", "Wed", "Thu", "Fri"],
  seats: "1",
  luggage: "1 small bag",
  accessibility: "",
  maxDetourMinutes: "15",
  maxPickupDistanceMiles: "50",
  departureFlexMinutes: "30",
  contributionPerSeat: "",
  approvalRequired: true,
  roundTrip: false,
  returnDate: isoDateFromNow(1),
  returnTime: "5:00 PM",
  recurrenceDates: [],
  vehicleMakeModel: "",
  vehicleModel: "",
  vehicleYear: "",
  vehicleColor: "",
  licensePlate: "",
  licenseState: "",
  preferences: "No smoking",
  notes: ""
};

function CarpoolOutlineIcon({ compact = false }: { compact?: boolean }) {
  return (
    <View style={[styles.carpoolIconCanvas, compact && styles.carpoolIconCanvasCompact]}>
      <View style={[styles.carpoolIconRoof, compact && styles.carpoolIconRoofCompact]} />
      <View style={[styles.carpoolIconBody, compact && styles.carpoolIconBodyCompact]} />
      <View style={[styles.carpoolIconWheel, styles.carpoolIconWheelLeft, compact && styles.carpoolIconWheelCompact]} />
      <View style={[styles.carpoolIconWheel, styles.carpoolIconWheelRight, compact && styles.carpoolIconWheelCompact]} />
    </View>
  );
}

export function HousingScreen({
  data,
  posts,
  cars,
  selectedNeed,
  selectedCategory,
  selectedGender,
  selectedBudget,
  selectedSort,
  onMessage,
  onRideMessage,
  sentPostIds = [],
  sentRideIds = [],
  onSendPostMessage,
  onOpenPostConversation,
  onOpenMessenger,
  onNeedSelect,
  onAreaSelect,
  onOpenSearch,
  onCategorySelect,
  onGenderSelect,
  onBudgetSelect,
  onSortSelect,
  onPostNeed,
  onRequireLogin,
  onBookCar,
  onBottomTabsHiddenChange,
  onBottomTabsCompactChange,
  focusWelcomeKey = 0,
  focusListingResultsKey = 0,
  carpoolFocusKey = 0,
  rentalFocusKey = 0,
  rideOwnerOpenToken = 0,
  rideOwnerOpenTarget = "workspace",
  rideOwnerEditId = "",
  rideOwnerFocusId = "",
  onRideOwnerClosed,
  linkedHousingPost,
  linkedCarpoolRide,
  rideSearchTarget,
  onLinkedHousingPostOpened,
  onHousingDetailClosed,
  onManageHousingListing,
  onGoHome,
  onOpenAskCommunity,
  onLinkedCarpoolRideOpened,
  onRideSearchTargetOpened,
  discoveryLocation = "",
  hasExactLocationSearch = false,
  showSearchResults = true,
  isSearchRefreshing = false
}: Props) {
  const { language, t } = useLanguage();
  const isLight = isLightAppearance(useColorScheme());
  const safeAreaInsets = useSafeAreaInsets();
  const [mode, setMode] = useState<"housing" | "ride" | "cheapCars">("housing");
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A listing opened from Ask must be present on the very first render. Waiting
  // for the synchronization effect caused the Housing page to flash before the
  // details modal appeared.
  const [detailPost, setDetailPost] = useState<HousingPost | null>(() => linkedHousingPost || null);
  const linkedDetailPresentation = useRef(Boolean(linkedHousingPost)).current;
  const [detailImageIndex, setDetailImageIndex] = useState(0);
  const [detailPreviewImage, setDetailPreviewImage] = useState("");
  const [detailPreviewImageIndex, setDetailPreviewImageIndex] = useState(0);
  const [detailPhotoScales, setDetailPhotoScales] = useState<Record<number, number>>({});
  const [detailCarouselWidth, setDetailCarouselWidth] = useState(0);
  const [detailImageErrors, setDetailImageErrors] = useState<Record<string, boolean>>({});
  const detailCarouselRef = useRef<ScrollView>(null);
  const detailPreviewCarouselRef = useRef<ScrollView>(null);
  const detailScrollRef = useRef<ScrollView>(null);
  const detailScrollOffsetRef = useRef(0);
  const lastNavigationScrollOffset = useRef(0);
  const [detailCanScrollMore, setDetailCanScrollMore] = useState(false);
  const [searchPhraseIndex, setSearchPhraseIndex] = useState(0);
  const [quickLinkWordIndex, setQuickLinkWordIndex] = useState(0);
  const [quickLinkLetterCount, setQuickLinkLetterCount] = useState(1);
  const [cityExperienceRating, setCityExperienceRating] = useState(0);
  const [cityExperienceText, setCityExperienceText] = useState("");
  const [cityExperienceBusy, setCityExperienceBusy] = useState(false);
  const [cityExperienceStatus, setCityExperienceStatus] = useState("");
  const [cityExperienceSubmitted, setCityExperienceSubmitted] = useState(false);
  const [cityExperienceModalOpen, setCityExperienceModalOpen] = useState(false);
  const [rentalSearch, setRentalSearch] = useState<RentalSearchInput>(initialRentalSearch);
  const [rentalCars, setRentalCars] = useState<Car[]>(cars);
  const [rentalBusy, setRentalBusy] = useState(false);
  const [rentalSearched, setRentalSearched] = useState(false);
  const [rentalResultsY, setRentalResultsY] = useState(0);
  const [selectedRentalCar, setSelectedRentalCar] = useState<Car | null>(null);
  const [rentalQuote, setRentalQuote] = useState<RentalQuote | null>(null);
  const [rentalCheckoutInfo, setRentalCheckoutInfo] = useState({ firstName: "", lastName: "", email: "", phone: "" });
  const [rentalPicker, setRentalPicker] = useState<null | "pickupLocation" | "returnLocation" | "pickupDate" | "returnDate" | "pickupTime" | "returnTime" | "renterAge">(null);
  const [rentalOwnerOpen, setRentalOwnerOpen] = useState(false);
  const [rentalOwnerBusy, setRentalOwnerBusy] = useState(false);
  const [rentalOwnerCars, setRentalOwnerCars] = useState<Car[]>([]);
  const [rentalListingDraft, setRentalListingDraft] = useState<RentalCarListingInput>(initialRentalListingDraft);
  const [rideForm, setRideForm] = useState<RideInput>(initialRideForm);
  const rideTimeFlexible = rideForm.departureFlexMinutes === "1440";
  const [loadingRideDate, setLoadingRideDate] = useState("");
  const [rideListingSetupOpen, setRideListingSetupOpen] = useState(false);
  const [rideListingDetailsStep, setRideListingDetailsStep] = useState<ListingStep>(1);
  const [rideRepeatCalendarOpen, setRideRepeatCalendarOpen] = useState(false);
  const [rideDriverLicenseImage, setRideDriverLicenseImage] = useState("");
  const [rideDriverSelfieImage, setRideDriverSelfieImage] = useState("");
  const [rideDriverVerificationSubmitted, setRideDriverVerificationSubmitted] = useState(false);
  const [rideDriverVerificationBusy, setRideDriverVerificationBusy] = useState(false);
  const [repeatSelection, setRepeatSelection] = useState<{offer: string; ids: string[]} | null>(null);
  const [rideRows, setRideRows] = useState<RidePost[]>([]);
  const [rideSearchMapPoints, setRideSearchMapPoints] = useState<{
    originLat: number | null;
    originLng: number | null;
    destinationLat: number | null;
    destinationLng: number | null;
  } | null>(null);
  const [rideActivityRows, setRideActivityRows] = useState<RidePost[]>([]);
  const [rideActivityHasMore, setRideActivityHasMore] = useState(false);
  const [rideActivityPageBusy, setRideActivityPageBusy] = useState(false);
  // Keep a short-lived local tombstone after deleting a route. An older
  // activity response may still be in flight; it must not flash the route
  // back into the owner's screen while the server catches up.
  const locallyRemovedRideIdsRef = useRef<Set<string>>(new Set());
  const [driverLocationByRideId, setDriverLocationByRideId] = useState<Record<string, DriverLocationStatus>>({});
  const [rideLoadState, setRideLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [rideActivityBusy, setRideActivityBusy] = useState(false);
  const [rideBusy, setRideBusy] = useState(false);
  const [ridePlanBusy, setRidePlanBusy] = useState(false);
  const pendingRideSearchRef = useRef(false);
  const [ridePosted, setRidePosted] = useState(false);
  const [editingRideId, setEditingRideId] = useState("");
  const [rideListingSuccess, setRideListingSuccess] = useState<RidePost | null>(null);
  const [ridePlannerOpen, setRidePlannerOpen] = useState(false);
  const [ridePlannerStage, setRidePlannerStage] = useState<"plan" | "choices">("plan");
  const [rideFocusedField, setRideFocusedField] = useState<"origin" | "destination">("destination");
  const [rideLocalSuggestions, setRideLocalSuggestions] = useState<RidePlaceSuggestion[]>([]);
  const memberId = Number(data?.user?.id || 0);
  const personal = usePersonalStops(memberId, ridePlannerOpen);
  const [showAllStops, setShowAllStops] = useState(false);
  useEffect(() => setShowAllStops(false), [ridePlannerOpen, rideFocusedField, memberId]);
  const rideSelections = useMemo(createRideSelections, [ridePlannerOpen, data?.user?.id]);
  const selectionContext = JSON.stringify([data?.location.city, discoveryLocation,
    rideFocusedField === "destination" ? [rideForm.originLat, rideForm.originLng] : null]);
  const extraSearch = useRef<(() => void) | null>(null);
  const [extraState, setExtraState] = useState<"hidden" | "ready" | "loading" | "empty" | "error" | "found">("hidden");
  const [extraPlace, setExtraPlace] = useState<RidePlaceSuggestion | null>(null);
  const [rideLocalSuggestionsBusy, setRideLocalSuggestionsBusy] = useState(false);
  const [rideEditorLoading, setRideEditorLoading] = useState(false);
  const [ridePopularPlaces, setRidePopularPlaces] = useState<RidePlaceSuggestion[]>([]);
  const [failedRidePopularImages, setFailedRidePopularImages] = useState<Record<string, boolean>>({});
  const [currentRideLocation, setCurrentRideLocation] = useState<CurrentRideLocation | null>(null);
  const [pickupStage, setPickupStage] = useState<"gps" | "address" | null>(null);
  const currentRideLocationBusy = pickupStage !== null;
  const pickupEditorInFlight = useRef<number | null>(null);
  const lastPickupAddress = useRef<CurrentRideLocation & { resolvedAt: number } | null>(null);
  const [currentRideLocationError, setCurrentRideLocationError] = useState("");
  const [selectedRideChoice, setSelectedRideChoice] = useState("");
  const [rideRatingDetailsTarget, setRideRatingDetailsTarget] = useState<{ id: number; name: string } | null>(null);
  const [rideNegotiationOffer, setRideNegotiationOffer] = useState<RidePost | null>(null);
  const [rideNegotiationAmount, setRideNegotiationAmount] = useState("");
  const [rideNegotiationNote, setRideNegotiationNote] = useState("");
  const [rideNegotiationSending, setRideNegotiationSending] = useState(false);
  const [rideSubmitSlow, setRideSubmitSlow] = useState(false);
  useEffect(() => {
    if (!rideNegotiationSending && !(rideBusy && ridePlannerStage === "choices")) {
      setRideSubmitSlow(false);
      return;
    }
    const timer = setTimeout(() => setRideSubmitSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [rideNegotiationSending, rideBusy, ridePlannerStage]);
  const rideSubmitHint = rideSubmitSlow ? (
    <Text accessibilityLiveRegion="polite" style={styles.rideSubmitHint}>
      {language === "te" ? "అభ్యర్థన పంపుతున్నాం. మళ్లీ నొక్కాల్సిన అవసరం లేదు." : "Still sending your request. No need to tap again."}
    </Text>
  ) : null;
  const [selectedRideService, setSelectedRideService] = useState<"scheduled" | "general" | "carpool">("carpool");
  const [rideRequestStatus, setRideRequestStatus] = useState("");
  const [savedUnmatchedRideId, setSavedUnmatchedRideId] = useState("");
  const [rideOwnerOpen, setRideOwnerOpen] = useState(false);
  const [pickupPinEntry, setPickupPinEntry] = useState("");
  const [pickupPinRide, setPickupPinRide] = useState<RidePost | null>(null);
  const [rideOwnerRequestsAfterListing, setRideOwnerRequestsAfterListing] = useState(false);
  const [rideOwnerStatusFilter, setRideOwnerStatusFilter] = useState<(typeof rideOwnerRequestStates)[number]>("Listed");
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const layout = useResponsiveLayout();
  const compactHousingHome = viewportWidth < 560;
  const housingCardWidth = compactHousingHome
    ? Math.max(288, viewportWidth - 68)
    : 328;
  const housingPosterWidth = Math.max(
    housingCardWidth,
    (typeof layout.contentMaxWidth === "number" ? layout.contentMaxWidth : viewportWidth) - 28
  );
  const housingCardHeight = compactHousingHome ? 558 : 638;
  const scrollRef = useRef<ScrollView | null>(null);
  const rideOriginInputRef = useRef<TextInput | null>(null);
  const rideDestinationInputRef = useRef<TextInput | null>(null);
  const ridePlanSubmittingRef = useRef(false);
  const bookingSubmitting = useRef(false);
  const rideActivityRead = useRef(0);
  const rideOwnerPlannerEntryRef = useRef(false);
  const pickupRevision = useRef(0);
  const selectedRideSuggestionRef = useRef("");
  const selectedRideLabelsRef = useRef({ origin: "", destination: "" });
  // iOS can deliver one late autocorrect update immediately after a member
  // taps a place suggestion. Keep that stale keystroke from replacing the
  // selected place and clearing its coordinates.
  const rideSuggestionSelectionGuardRef = useRef<{ field: "origin" | "destination"; previous: string; until: number } | null>(null);
  const lastRideOwnerOpenTokenRef = useRef(0);
  const rideEditorRequestRef = useRef(0);
  const rideOwnerLocationSubscription = useRef<Location.LocationSubscription | null>(null);
  const rideOwnerLocationRideId = useRef("");
  const [searchIsScrolled, setSearchIsScrolled] = useState(false);
  const [welcomeY, setWelcomeY] = useState(0);
  const [listingResultsY, setListingResultsY] = useState(0);
  const [housingAreaStats, setHousingAreaStats] = useState<HousingAreaStat[]>([]);
  const topOverscrollBackground = mode === "cheapCars" ? theme.colors.bg : "#dff3ff";

  useEffect(() => {
    let cancelled = false;
    const city = data?.location.city || discoveryLocation;
    if (!city) {
      setHousingAreaStats([]);
      return () => { cancelled = true; };
    }
    const cached = getCachedHousingAreaStats(city);
    if (cached) setHousingAreaStats(cached);
    else setHousingAreaStats([]);
    void hydrateCachedHousingAreaStats(city).then((areas) => {
      if (!cancelled && areas) setHousingAreaStats(areas);
    });
    void getHousingAreaStats(city).then((areas) => {
      if (!cancelled) setHousingAreaStats(areas);
    });
    return () => { cancelled = true; };
  }, [data?.location.city, discoveryLocation]);

  const liveRideOwnerRequest = useMemo(
    () => rideActivityRows.find((ride) => ride.activityRole === "DRIVER_NOTIFICATION" && ["EN_ROUTE", "ARRIVED"].includes((ride.dispatchStatus || "").toUpperCase())) || null,
    [rideActivityRows]
  );

  useEffect(() => {
    if (ridePlannerOpen || rideOwnerOpen || rideListingSuccess) return;
    onBottomTabsHiddenChange?.(false);
  }, [onBottomTabsHiddenChange, rideListingSuccess, rideOwnerOpen, ridePlannerOpen]);

  useEffect(() => {
    let cancelled = false;
    async function maintainRideOwnerLocation() {
      if (!liveRideOwnerRequest) {
        rideOwnerLocationSubscription.current?.remove();
        rideOwnerLocationSubscription.current = null;
        rideOwnerLocationRideId.current = "";
        return;
      }
      if (rideOwnerLocationRideId.current === liveRideOwnerRequest.id && rideOwnerLocationSubscription.current) return;
      const permission = await Location.getForegroundPermissionsAsync();
      if (cancelled || permission.status !== "granted") return;
      rideOwnerLocationSubscription.current?.remove();
      rideOwnerLocationRideId.current = liveRideOwnerRequest.id;
      rideOwnerLocationSubscription.current = await Location.watchPositionAsync(
        driverWatchOptions,
        (position) => void publishDriverPosition(liveRideOwnerRequest.id, position).catch(() => undefined)
      );
    }
    void maintainRideOwnerLocation();
    return () => { cancelled = true; };
  }, [liveRideOwnerRequest?.id]);

  useEffect(() => () => {
    rideOwnerLocationSubscription.current?.remove();
    rideOwnerLocationSubscription.current = null;
  }, []);

  useEffect(() => {
    if (!rideOwnerOpen) return;
    const activeRiderRideIds = rideActivityRows
      .filter((ride) => ride.activityRole === "MINE" && ride.role === "RIDER" && ["EN_ROUTE", "ARRIVED"].includes(String(ride.dispatchStatus || "").toUpperCase()))
      .map((ride) => ride.id)
      .filter(Boolean);
    if (!activeRiderRideIds.length) {
      setDriverLocationByRideId({});
      return;
    }
    let cancelled = false;
    const refreshDriverLocations = async () => {
      const results = await Promise.all(activeRiderRideIds.map(async (rideId) => {
        try {
          const response = await getRideDriverLocation(rideId);
          return [rideId, {
            available: response.available,
            distanceMiles: response.trip?.distanceMiles,
            etaMinutes: response.trip?.etaMinutes,
            source: response.trip?.source,
            ageSeconds: response.location?.ageSeconds,
          }] as const;
        } catch {
          return [rideId, { available: false }] as const;
        }
      }));
      if (!cancelled) setDriverLocationByRideId(Object.fromEntries(results));
    };
    void refreshDriverLocations();
    const interval = setInterval(() => void refreshDriverLocations(), 20_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [rideActivityRows, rideOwnerOpen]);

  useEffect(() => {
    if (!linkedHousingPost) return;
    setMode("housing");
    setDetailPost(linkedHousingPost);
    onLinkedHousingPostOpened?.();
  }, [linkedHousingPost, onLinkedHousingPostOpened]);

  function closeHousingDetail() {
    setDetailPost(null);
    onHousingDetailClosed?.();
  }

  useEffect(() => {
    if (!linkedCarpoolRide) return;
    ridePlanSubmittingRef.current = false;
    rideEditorRequestRef.current += 1;
    setLoadingRideDate("");
    selectedRideSuggestionRef.current = "";
    selectedRideLabelsRef.current = { origin: "", destination: "" };
    setEditingRideId("");
    setRidePosted(false);
    setRideBusy(false);
    setRidePlanBusy(false);
    setRideEditorLoading(false);
    setRideDriverLicenseImage("");
    setRideDriverSelfieImage("");
    setRideDriverVerificationSubmitted(false);
    setRideRequestStatus("");
    setRideOwnerOpen(false);
    setMode("ride");
    setRideRows([linkedCarpoolRide]);
    setRideForm({
      ...initialRideForm,
      city: linkedCarpoolRide.city || rideDefaultCity,
      origin: linkedCarpoolRide.origin,
      originLat: linkedCarpoolRide.originLat ?? null,
      originLng: linkedCarpoolRide.originLng ?? null,
      destination: linkedCarpoolRide.destination,
      destinationLat: linkedCarpoolRide.destinationLat ?? null,
      destinationLng: linkedCarpoolRide.destinationLng ?? null,
      ...flexibleRideSchedule(linkedCarpoolRide.pickupDate),
      pickupTime: linkedCarpoolRide.pickupTime,
      rideType: "CARPOOL_REQUEST"
    });
    setSelectedRideChoice(`offer:${linkedCarpoolRide.id}`);
    setRidePlannerStage("choices");
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
    onLinkedCarpoolRideOpened?.();
  }, [linkedCarpoolRide, onBottomTabsHiddenChange, onLinkedCarpoolRideOpened]);

  useEffect(() => {
    if (!rideSearchTarget) return;
    ridePlanSubmittingRef.current = false;
    pendingRideSearchRef.current = true;
    setMode("ride");
    setSelectedRideService("carpool");
    setRideRows([]);
    setRideRequestStatus("");
    setRidePlannerStage("plan");
    setRideForm({
      ...initialRideForm,
      city: rideSearchTarget.origin,
      origin: rideSearchTarget.origin,
      originLat: rideSearchTarget.originLat ?? null,
      originLng: rideSearchTarget.originLng ?? null,
      destination: rideSearchTarget.destination,
      destinationLat: rideSearchTarget.destinationLat ?? null,
      destinationLng: rideSearchTarget.destinationLng ?? null,
      ...flexibleRideSchedule(rideSearchTarget.pickupDate || todayIsoDate()),
      rideType: "CARPOOL_REQUEST"
    });
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
    onRideSearchTargetOpened?.();
  }, [rideSearchTarget, onBottomTabsHiddenChange, onRideSearchTargetOpened]);

  const displayName = data?.user?.name?.split(" ")[0] || "there";
  const cityExperienceLocation = data?.location.city || discoveryLocation || "your current city";
  const cityExperienceInitials = avatarInitials(data?.user?.name || "FairFares member", "FF");
  const selectedLocationText = (data?.location.selected || data?.location.city || "").trim();
  const distanceReference = selectedLocationText.includes("·")
    ? selectedLocationText.split("·").pop()?.trim()
    : selectedLocationText || data?.location.city || "";

  async function shareCityExperience() {
    if (!data?.user) {
      onRequireLogin?.();
      return;
    }
    if (!cityExperienceRating) {
      setCityExperienceStatus("Choose a star rating first.");
      return;
    }
    const reviewText = cityExperienceText.trim();
    if (reviewText.length < 8) {
      setCityExperienceStatus("Tell us a little more about your experience.");
      return;
    }
    if (cityExperienceBusy) return;
    setCityExperienceBusy(true);
    setCityExperienceStatus("");
    try {
      await submitAppFeedback(
        cityExperienceRating,
        `${cityExperienceLocation}: ${reviewText}`,
        "mobile-housing-city-experience"
      );
      setCityExperienceSubmitted(true);
      setCityExperienceStatus("Thanks! Your experience was sent for review.");
      setCityExperienceModalOpen(false);
    } catch (error) {
      setCityExperienceStatus(error instanceof Error ? error.message : "Could not send your experience. Please try again.");
    } finally {
      setCityExperienceBusy(false);
    }
  }
  const rideDefaultCity = data?.location.city || discoveryLocation || "";
  // Keep the display fallback separate from the actual route value. "Your
  // location" is useful copy, but it is never a valid address to plan from.

  const activeSearchPhrases =
    mode === "ride"
      ? rideSearchPhrases
      : mode === "cheapCars"
        ? rentalSearchPhrases
        : housingSearchPhrases;
  const activeSearchPhrase = activeSearchPhrases[searchPhraseIndex % activeSearchPhrases.length] || activeSearchPhrases[0];
  const searchBarText = activeSearchPhrase;
  const quickLinkDisplayWords = language === "te"
    ? ["రైడ్స్", "రెంటల్స్", "రూమ్‌మేట్స్", "కార్ షేర్"]
    : quickLinkWords;
  const currentQuickLinkWord = quickLinkDisplayWords[quickLinkWordIndex % quickLinkDisplayWords.length] || quickLinkDisplayWords[0];
  const quickLinkAnimatedWord = currentQuickLinkWord.slice(0, quickLinkLetterCount);
  const locationScopedPosts = useMemo(() => {
    if (!hasExactLocationSearch) return posts;
    const selectedState = explicitUsState(data?.location.city || "");
    if (!selectedState) return posts;
    return posts.filter((post) => {
      const listingStates = [post.city, post.addressLabel, post.location]
        .map((value) => explicitUsState(value || ""))
        .filter(Boolean);
      return listingStates.every((state) => state === selectedState);
    });
  }, [data?.location.city, hasExactLocationSearch, posts]);
  const sortedPosts = useMemo(() => {
    const compareOptionalNumber = (a: number | null | undefined, b: number | null | undefined, descending = false) => {
      const aKnown = a !== null && a !== undefined && Number.isFinite(Number(a));
      const bKnown = b !== null && b !== undefined && Number.isFinite(Number(b));
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
      if (!aKnown || !bKnown) return 0;
      return descending ? Number(b) - Number(a) : Number(a) - Number(b);
    };
    return [...locationScopedPosts].sort((a, b) => {
      // Demo housing records are useful when a search has few live results,
      // but must never displace an active member listing because of a lower
      // distance or rent value. Existing demo records use a stable FFH-DEMO
      // public id so this also covers older API responses.
      const isDemo = (post: HousingPost) => Boolean(post.sample) || String(post.id || "").startsWith("FFH-DEMO-");
      if (isDemo(a) !== isDemo(b)) return isDemo(a) ? 1 : -1;
      if (selectedSort === "distanceDesc") return compareOptionalNumber(a.distanceMiles, b.distanceMiles, true);
      if (selectedSort === "rentAsc") return compareOptionalNumber(a.rentValue || null, b.rentValue || null);
      if (selectedSort === "rentDesc") return compareOptionalNumber(a.rentValue || null, b.rentValue || null, true);
      return compareOptionalNumber(a.distanceMiles, b.distanceMiles);
    });
  }, [locationScopedPosts, selectedSort]);
  const nearbyHomes = sortedPosts.filter(post => post.localityMatch === "nearby");
  const localHomes = sortedPosts.filter(post => post.localityMatch !== "nearby");
  const housingCurrencySymbol = locationScopedPosts.find((post) => post.currencySymbol)?.currencySymbol || "$";
  const renderHousingPostCard = (post: HousingPost) => (
    <HousingCard
      key={post.id}
      post={post}
      onMessage={onMessage}
      onOpen={(selectedPost) => {
        // Listing IDs and housing details are deliberately excluded.
        void trackProductEvent("housing_listing_view", { source: "housing_card" });
        setDetailPost(selectedPost);
      }}
      distanceLabel={distanceReference}
      width={housingCardWidth}
      height={housingCardHeight}
      compact={compactHousingHome}
      messageSent={sentPostIds.includes(post.id)}
      onSendMessage={onSendPostMessage}
      onSeeConversation={onOpenPostConversation}
      ownListing={Boolean(data?.user?.id && Number(post.posterUserId) === Number(data.user.id))}
    />
  );
  const neighborhoodBars = useMemo(() => {
    return housingAreaStats.slice(0, 6).map((locality, index) => {
      return {
        ...locality,
        rentLabel: `${locality.currencySymbol || housingCurrencySymbol}${locality.averageRent.toLocaleString()}`,
        height: [66, 52, 78, 62, 46, 40][index % 6],
        color: ["#249cff", "#38c98f", "#ff9639", "#8b5cf6", "#f45b9a", "#47d4d4"][index % 6],
        image: appAssets.housingNeighborhoodCity
      };
    });
  }, [housingAreaStats, housingCurrencySymbol]);
  const neighborhoodCityName = (data?.location.city || discoveryLocation || "Denver").split(",")[0]?.trim() || "Denver";
  const rentalRows = rentalSearched ? rentalCars : [];
  const lowestRentalDailyPrice = useMemo(() => {
    const validRates = rentalCars
      .map((car) => Number(car.daily_price || 0))
      .filter((rate) => Number.isFinite(rate) && rate > 0);
    return validRates.length ? Math.min(...validRates) : null;
  }, [rentalCars]);
  const rentalLocationOptions = useMemo(() => {
    const locations = new Map<string, string>();
    const addLocation = (raw: string) => {
      raw.split(/[\n;|]+/).forEach((part) => {
        const location = part.trim();
        if (!location) return;
        const key = location.toLowerCase().replace(/[^a-z0-9]/g, "");
        const existing = locations.get(key);
        if (!existing || (location.match(/,/g) || []).length > (existing.match(/,/g) || []).length) {
          locations.set(key, location);
        }
      });
    };
    cars.forEach((car) => {
      if (car.location) addLocation(car.location);
    });
    if (!locations.size) {
      addLocation(rentalSearch.pickupLocation);
      addLocation(rentalSearch.returnLocation);
    }
    return Array.from(locations.values());
  }, [cars, rentalSearch.pickupLocation, rentalSearch.returnLocation]);
  const rentalDayCount = rentalDays(rentalSearch);
  const rentalTier = durationRateTier(rentalDayCount);
  const calendarDates = useMemo(() => dateOptionsFromToday(90), []);
  const detailImages = detailPost
    ? (detailPost.images?.length ? detailPost.images : detailPost.imageUrl ? [detailPost.imageUrl] : []).slice(0, 4)
    : [];
  const detailPhotoScale = detailPhotoScales[detailPreviewImageIndex] || 1;
  const detailImageWidth = Math.max(260, detailCarouselWidth || viewportWidth - theme.spacing.md * 4);
  const detailPhotoHeight = Math.max(360, viewportHeight - (Platform.OS === "ios" ? 112 : 58));

  useEffect(() => {
    setDetailImageIndex(0);
    setDetailPreviewImage("");
    setDetailPreviewImageIndex(0);
    setDetailCarouselWidth(0);
    setDetailImageErrors({});
    detailScrollOffsetRef.current = 0;
    setDetailCanScrollMore(false);
  }, [detailPost?.id]);

  function markDetailImageError(uri: string) {
    setDetailImageErrors((current) => ({ ...current, [uri]: true }));
  }

  function handleDetailCarouselLayout(event: LayoutChangeEvent) {
    const width = event.nativeEvent.layout.width;
    if (width > 0) setDetailCarouselWidth(width);
  }

  function showNextDetailImage() {
    if (detailImages.length < 2) return;
    const nextIndex = (detailImageIndex + 1) % detailImages.length;
    detailCarouselRef.current?.scrollTo({ x: nextIndex * detailImageWidth, animated: true });
    setDetailImageIndex(nextIndex);
  }

  function openDetailPreviewImage(index: number) {
    const image = detailImages[index];
    if (!image) return;
    setDetailPreviewImageIndex(index);
    setDetailPreviewImage(absoluteAssetUrl(image));
    requestAnimationFrame(() => detailPreviewCarouselRef.current?.scrollTo({ x: index * viewportWidth, animated: false }));
    setTimeout(() => detailPreviewCarouselRef.current?.scrollTo({ x: index * viewportWidth, animated: false }), 80);
  }

  function showDetailPreviewImage(index: number) {
    if (!detailImages.length) return;
    const nextIndex = (index + detailImages.length) % detailImages.length;
    setDetailPreviewImageIndex(nextIndex);
    setDetailPreviewImage(absoluteAssetUrl(detailImages[nextIndex]));
    detailPreviewCarouselRef.current?.scrollTo({ x: nextIndex * viewportWidth, animated: true });
  }

  function renderDetailImageFallback(post: HousingPost) {
    const title = post.roommateIntent
      ? "Need roommate"
      : post.mode === "NEED_PLACE"
        ? "Need a place"
        : "Place photos coming soon";
    const copy = post.roommateIntent
      ? "Photos are optional for roommate searches. Use the description and preferences to decide if it is a fit."
      : post.mode === "NEED_PLACE"
        ? "No photos needed for place requests. Check the preferred area, budget, move-in date, and requirements below."
        : "The owner has not added photos yet. Review the description and listing details below.";
    return (
      <View style={styles.detailImageFallback}>
        <Text style={styles.detailImageFallbackIcon}>{post.roommateIntent ? "👥" : post.mode === "NEED_PLACE" ? "🏠" : "🛏️"}</Text>
        <Text style={styles.detailImageFallbackTitle}>{title}</Text>
        <Text style={styles.detailImageFallbackCopy}>{copy}</Text>
      </View>
    );
  }

  useEffect(() => {
    if (activeSearchPhrases.length < 2) return;
    const timer = setTimeout(() => {
      setSearchPhraseIndex((value) => (value + 1) % activeSearchPhrases.length);
    }, SEARCH_PHRASE_AUTO_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [activeSearchPhrases.length, searchPhraseIndex]);

  useEffect(() => {
    setSearchPhraseIndex(0);
  }, [mode]);

  useEffect(() => {
    if (quickLinkWords.length < 2) return;
    const isComplete = quickLinkLetterCount >= currentQuickLinkWord.length;
    const timer = setTimeout(() => {
      if (isComplete) {
        setQuickLinkWordIndex((value) => (value + 1) % quickLinkWords.length);
        setQuickLinkLetterCount(1);
        return;
      }
      setQuickLinkLetterCount((value) => value + 1);
    }, isComplete ? QUICK_LINK_WORD_PAUSE_MS : QUICK_LINK_TYPE_MS);
    return () => clearTimeout(timer);
  }, [currentQuickLinkWord.length, quickLinkLetterCount]);

  useEffect(() => {
    setQuickLinkLetterCount(1);
  }, [quickLinkWordIndex]);

  useEffect(() => {
    // A parent inventory refresh can finish after a renter has searched for a
    // pickup location and date window. Do not replace that filtered result or
    // clear the result state; doing so made cars disappear until the renter
    // searched again.
    if (rentalSearched) return;
    setRentalCars(cars);
  }, [cars, rentalSearched]);

  useEffect(() => {
    if (!rentalSearched || !rentalResultsY) return;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(rentalResultsY - 92, 0), animated: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [rentalResultsY, rentalSearched]);

  useEffect(() => {
    setRideForm((current) => ({
      ...current,
      city: data?.location.city || current.city
    }));
  }, [data?.location.city]);

  useEffect(() => {
    if (selectedNeed === "rental_cars") {
      setMode("cheapCars");
      setRentalSearched(false);
      return;
    }
    // Navigation away from rentals must also dismiss its native overlays.
    // Otherwise a notification or bottom-tab change can update the selected
    // destination while the previous quote remains above the new screen.
    setRentalQuote(null);
    setSelectedRentalCar(null);
    setRentalPicker(null);
    setRentalBusy(false);
    if (selectedNeed === "ride_need" || selectedNeed === "ride_offer") {
      setMode("ride");
      setRideForm((current) => ({
        ...current,
        rideType: selectedNeed === "ride_offer" ? "CARPOOL_OFFER" : "CARPOOL_REQUEST"
      }));
      return;
    }
    // The visible Housing tab and housing notification targets use the normal
    // housing intents. Always restore the housing surface instead of retaining
    // whichever carpool/rental mode happened to be open previously.
    setMode("housing");
  }, [selectedNeed]);

  useEffect(() => {
    if (!carpoolFocusKey || (selectedNeed !== "ride_need" && selectedNeed !== "ride_offer")) return;
    setMode("ride");
    setSelectedRideService("carpool");
  }, [carpoolFocusKey, selectedNeed]);

  useEffect(() => {
    if (!rentalFocusKey || selectedNeed !== "rental_cars") return;
    // A Stripe return can arrive while the native full-screen quote modal is
    // still mounted. Reset every transient rental surface before showing the
    // car list again; changing selectedNeed alone is a no-op when rentals were
    // already selected and leaves the stale modal owning the touch responder.
    setRentalQuote(null);
    setSelectedRentalCar(null);
    setRentalPicker(null);
    setRentalBusy(false);
    setMode("cheapCars");
    setRentalSearched(false);
  }, [rentalFocusKey, selectedNeed]);

  useEffect(() => {
    if (!focusWelcomeKey) return;
    if (selectedNeed === "rental_cars" || selectedNeed === "ride_need" || selectedNeed === "ride_offer") return;
    setMode("housing");
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(welcomeY - 92, 0), animated: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [focusWelcomeKey, selectedNeed, welcomeY]);

  useEffect(() => {
    if (!focusListingResultsKey) return;
    if (selectedNeed === "rental_cars" || selectedNeed === "ride_need" || selectedNeed === "ride_offer") return;
    setMode("housing");
    const scrollToListingResults = () => {
      scrollRef.current?.scrollTo({ y: Math.max(listingResultsY - safeAreaInsets.top - 18, 0), animated: true });
    };
    const timer = setTimeout(() => {
      scrollToListingResults();
    }, 160);
    const settleTimer = setTimeout(() => {
      scrollToListingResults();
    }, 520);
    return () => {
      clearTimeout(timer);
      clearTimeout(settleTimer);
    };
  }, [focusListingResultsKey, listingResultsY, selectedNeed, safeAreaInsets.top]);

  const pendingListingEdit = useRef<RidePost | null>(null);

  function openRideEditor(ride: RidePost) {
    setEditingRideId(ride.id);
    cancelPickupDetection();
    selectedRideLabelsRef.current = { origin: "", destination: "" };
    setRideForm({
      rideType: ride.type,
      city: ride.city || data?.location.city || discoveryLocation || "",
      origin: ride.origin,
      privatePoints: ride.privatePoints,
      originLat: ride.originLat ?? null,
      originLng: ride.originLng ?? null,
      destination: ride.destination,
      destinationLat: ride.destinationLat ?? null,
      destinationLng: ride.destinationLng ?? null,
      pickupDate: ride.pickupDate || ride.startDate,
      pickupTime: ride.pickupTime,
      startDate: ride.startDate,
      endDate: ride.endDate,
      daysOfWeek: ride.daysOfWeek || [],
      seats: String(ride.seats || 1),
      luggage: ride.luggage || "",
      accessibility: ride.accessibility || "",
      maxDetourMinutes: String(ride.maxDetourMinutes || 0),
      maxPickupDistanceMiles: String(ride.maxPickupDistanceMiles || 0),
      departureFlexMinutes: String(ride.departureFlexMinutes || 0),
      contributionPerSeat: String(ride.contributionPerSeat || 0),
      approvalRequired: ride.approvalRequired,
      roundTrip: false,
      returnDate: ride.pickupDate || ride.startDate || isoDateFromNow(1),
      returnTime: "5:00 PM",
      recurrenceDates: [],
      vehicleMakeModel: (ride.vehicleMakeModel || "").trim().split(/\s+/)[0] || "",
      vehicleModel: (ride.vehicleMakeModel || "").trim().split(/\s+/).slice(1).join(" "),
      vehicleYear: ride.vehicleYear || "",
      vehicleColor: ride.vehicleColor || "",
      licensePlate: ride.licensePlate || "",
      licenseState: ride.licenseState || "",
      preferences: ride.preferences || "",
      notes: ride.notes || ""
    });
    setMode("ride");
    setSelectedRideService("carpool");
    setRidePlannerStage("plan");
    setRideListingSetupOpen(false);
    setRideListingDetailsStep(1);
    setRideRepeatCalendarOpen(false);
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
  }

  function finishListingTransition() {
    const ride = pendingListingEdit.current;
    if (!ride) return;
    pendingListingEdit.current = null;
    rideOwnerPlannerEntryRef.current = true;
    openRideEditor(ride);
  }

  function editListedRide(ride: RidePost) {
    pendingListingEdit.current = ride;
    setRideOwnerOpen(false);
    // iOS must finish dismissing the tracker before presenting the planner.
    if (Platform.OS !== "ios") finishListingTransition();
  }

  useEffect(() => {
    if (!rideOwnerOpenToken || rideOwnerOpenToken === lastRideOwnerOpenTokenRef.current) return;
    lastRideOwnerOpenTokenRef.current = rideOwnerOpenToken;
    if (rideOwnerEditId) {
      const requestId = rideEditorRequestRef.current + 1;
      rideEditorRequestRef.current = requestId;
      setRideEditorLoading(true);
      onBottomTabsHiddenChange?.(true);
      // This route may have just been edited or deleted. Do not open an old
      // cached activity snapshot in the owner editor.
      void getRideActivityDetail(rideOwnerEditId).then((detailRide) => {
        const rows = [detailRide];
        if (rideEditorRequestRef.current !== requestId) return;
        const ride = rows.find((item) => item.id === rideOwnerEditId && item.activityRole === "MINE" && !item.isExpired);
        if (!ride) {
          setEditingRideId("");
          setRidePlannerOpen(false);
          onBottomTabsHiddenChange?.(false);
          onRideOwnerClosed?.();
          Alert.alert("Ride unavailable", "Only your current ride listings and requests can be edited.");
          return;
        }
        openRideEditor(ride);
      }).catch((error) => {
        if (rideEditorRequestRef.current !== requestId) return;
        setEditingRideId("");
        setRidePlannerOpen(false);
        onBottomTabsHiddenChange?.(false);
        onRideOwnerClosed?.();
        Alert.alert("Could not edit ride", error instanceof Error ? error.message : "Please try again.");
      }).finally(() => {
        if (rideEditorRequestRef.current === requestId) setRideEditorLoading(false);
      });
      return;
    }
    void openRideOwnerTracker();
  }, [rideOwnerEditId, rideOwnerOpenTarget, rideOwnerOpenToken]);

  useEffect(() => {
    if (rideOwnerOpenToken) return;
    setRideOwnerOpen(false);
    setRideOwnerRequestsAfterListing(false);
    onBottomTabsHiddenChange?.(false);
  }, [rideOwnerOpenToken]);

  useEffect(() => {
    let cancelled = false;
    setExtraState("hidden");
    setExtraPlace(null);
    extraSearch.current = null;
    if (!ridePlannerOpen || ridePlannerStage !== "plan") {
      setRideLocalSuggestions([]);
      setRideLocalSuggestionsBusy(false);
      return;
    }
    const query = (rideFocusedField === "origin" ? rideForm.origin : rideForm.destination).trim();
    if (query.length < 3 || query === selectedRideSuggestionRef.current) {
      setRideLocalSuggestions([]);
      setRideLocalSuggestionsBusy(false);
      return;
    }
    const recent = rideSelections.find(rideFocusedField, query, selectionContext);
    if (recent) {
      setExtraPlace({ ...recent, label: query, main: query, secondary: "", distanceMiles: null, source: "previous-selection" });
    }
    // Keep the previous results visible while the next provider request is
    // in flight; clearing them here made a slow response look like no match.
    setRideLocalSuggestionsBusy(true);
    const searchController = new AbortController();
    const timer = setTimeout(() => {
      const cityBias = rideForm.city || data?.location.city || discoveryLocation || "";
      // FairFares' local catalogue is checked first; Geoapify fills gaps such
      // as a city that has not appeared in a FairFares post yet.
      void ridePlaceSearch(cityBias, query, Boolean(cityBias), false, false, false, searchController.signal)
        .then(({ suggestions, moreAvailable, popularStop }) => {
          if (cancelled) return;
          // Geoapify is preferred by the backend, but a valid fallback result
          // from another configured provider is still a usable address.
          const places = suggestions.filter(place => hasRideCoordinates(place.lat, place.lng));
          // Keep a typed-address fallback visible while the app tries the
          // broader provider. It is informational until it has coordinates;
          // route matching still uses only `places` with real coordinates.
          setRideLocalSuggestions(suggestions.filter(place => hasRideCoordinates(place.lat, place.lng) || place.source === "entered-address"));
          if (!recent && popularStop && hasRideCoordinates(popularStop.lat, popularStop.lng) && !places.some(p => p.lat === popularStop.lat && p.lng === popularStop.lng)) {
            setExtraPlace(popularStop);
          }
          if (!moreAvailable) return;
          setExtraState("ready");
          extraSearch.current = () => {
            extraSearch.current = null;
            setExtraState("loading");
            void ridePlaceSearch(cityBias, query, false, false, false, true, searchController.signal)
              .then(({ suggestions: matches }) => {
                if (cancelled) return;
                const match = matches.find(item => item.source === "google-place-search" && hasRideCoordinates(item.lat, item.lng)
                  && !places.slice(0, 5).some(place => place.lat === item.lat && place.lng === item.lng));
                setExtraPlace(match ?? null);
                setExtraState(match ? "found" : "empty");
              })
            .catch((error) => {
              if (!cancelled && !(error instanceof Error && error.name === "AbortError")) setExtraState("error");
            });
          };
          // If the fast local/provider search has no usable result, expand
          // automatically. A valid address should not require the member to
          // discover a separate "Search more places" action.
          if (!places.length) extraSearch.current();
        })
        .catch((error) => {
          if (!cancelled && !(error instanceof Error && error.name === "AbortError")) setRideLocalSuggestions([]);
        })
        .finally(() => { if (!cancelled) setRideLocalSuggestionsBusy(false); });
    }, 300);
    return () => { cancelled = true; extraSearch.current = null; clearTimeout(timer); searchController.abort(); };
  }, [rideSelections, selectionContext, data?.location.city, discoveryLocation, rideFocusedField, rideForm.city, rideForm.destination, rideForm.origin, ridePlannerOpen, ridePlannerStage]);

  useEffect(() => {
    // Popular cities belong to the user's current country. Housing and ride
    // searches must never retarget this discovery rail.
    const selectedCity = currentRideLocation?.label || discoveryLocation || data?.location.city || "";
    if (!selectedCity) {
      return;
    }
    const selectedCountry = locationCountryCodeFromLabel(selectedCity);
    let cancelled = false;
    getRidePlaceSuggestions(selectedCity, "", true, true)
      .then((places) => {
        if (cancelled) return;
        const usablePlaces = places.filter((place) => {
          const placeCountry = locationCountryCodeFromLabel(`${place.label} ${place.main || ""} ${place.secondary || ""}`);
          return !selectedCountry || placeCountry === selectedCountry;
        });
        const countryFallback = selectedCountry === "IN" ? indiaRidePopularCities : selectedCountry === "US" ? usRidePopularCities : [];
        // The API may only have one active listing city (for example Denver).
        // Keep the full country discovery rail visible after that response by
        // filling its remaining cards from the bundled, zero-cost city list.
        setRidePopularPlaces(mergeRidePopularCities(usablePlaces, countryFallback));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentRideLocation?.label, data?.location.city, discoveryLocation]);

  useEffect(() => {
    const revision = pickupRevision.current;
    let cancelled = false;
    async function hydratePermittedCurrentLocation() {
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== Location.PermissionStatus.GRANTED || cancelled) return;
      // Prefer a live fix for country-scoped rails. Last-known can be a stale
      // simulator/device coordinate (for example San Francisco after moving
      // the simulator to Hyderabad), which makes the ride screen show U.S.
      // destination names for an India user.
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .catch(() => Location.getLastKnownPositionAsync({ maxAge: 60 * 1000, requiredAccuracy: 1000 }));
      if (cancelled || !position) return;
      let label = "";
      try {
        label = await reverseGeocodeRideLocation(position.coords.latitude, position.coords.longitude);
      } catch {
        label = "";
      }
      if (!label) {
        const [address] = await Location.reverseGeocodeAsync(position.coords).catch(() => []);
        label = formatDeviceAddress(address);
      }
      if (!cancelled && label && revision === pickupRevision.current) {
        setCurrentRideLocation({
          detail: "",
          label,
          coords: { latitude: position.coords.latitude, longitude: position.coords.longitude }
        });
      }
    }
    void hydratePermittedCurrentLocation().catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  function updateScrollVisibility(y: number) {
    const nextSearchIsScrolled = y > 8;
    setSearchIsScrolled((current) => current === nextSearchIsScrolled ? current : nextSearchIsScrolled);
    const currentOffset = Math.max(0, y);
    const delta = currentOffset - lastNavigationScrollOffset.current;
    if (currentOffset < 36 || delta < -8) onBottomTabsCompactChange?.(false);
    else if (currentOffset > 72 && delta > 8) onBottomTabsCompactChange?.(true);
    lastNavigationScrollOffset.current = currentOffset;
  }

  async function useCurrentRideLocationForOrigin() {
    const editor = rideEditorRequestRef.current;
    if (pickupEditorInFlight.current === editor) return;
    pickupEditorInFlight.current = editor;
    const revision = ++pickupRevision.current;
    const active = () => revision === pickupRevision.current && editor === rideEditorRequestRef.current;
    setPickupStage("gps");
    setCurrentRideLocationError("");
    try {
      const permitted = await requestUserLocationPermission({
        precise: true,
        title: "Location permission is off",
        requestMessage: "Allow location access, or type your pickup address manually.",
        settingsMessage: "Enable location for FairFares in Settings, or type your pickup address manually."
      });
      if (!active()) return;
      if (!permitted) throw new Error();
      const position = await resolvePickupPosition(
        () => Location.getLastKnownPositionAsync({ maxAge: 10000, requiredAccuracy: 25 }),
        () => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
        active
      );
      if (!active()) return;
      if (!position) throw new Error("GPS timeout");
      const { latitude, longitude, accuracy } = position.coords;
      if (!usablePickupFix(position.timestamp, accuracy) || !hasRideCoordinates(latitude, longitude)) {
        setCurrentRideLocationError(t("pickupImprecise"));
        return;
      }
      const coords = { latitude, longitude };
      let pickup = lastPickupAddress.current;
      if (!pickup || pickup.coords.latitude !== latitude || pickup.coords.longitude !== longitude ||
          Date.now() - pickup.resolvedAt > 30000) {
        setPickupStage("address");
        const addresses = await withinPickupDeadline(Location.reverseGeocodeAsync(coords), 3500);
        if (!active()) return;
        const address = addresses?.[0];
        const city = deviceAddressCityLabel(address);
        const { area, detail } = pickupLabels(address, city);
        if (!area) throw new Error("Address unavailable");
        const display = detail === city ? `GPS · ±${Math.ceil(accuracy ?? 0)} m · ${area}` : detail;
        pickup = { label: area, detail: display, coords, resolvedAt: Date.now() };
        lastPickupAddress.current = pickup;
      }
      // Keep the semantic source visible. The reverse-geocoded area is only
      // context for search/matching; it must not replace “Current location”
      // in the saved route label.
      const area = pickup.label;
      const visibleOrigin = "Current location";
      setCurrentRideLocation(pickup);
      selectedRideLabelsRef.current.origin = visibleOrigin;
      selectedRideSuggestionRef.current = visibleOrigin;
      setRideForm(current => ({
        ...current, city: area, origin: visibleOrigin, originLat: latitude, originLng: longitude,
        privatePoints: (current.privatePoints ?? 0) | 1
      }));
    } catch {
      if (active()) setCurrentRideLocationError(t("pickupUnavailable"));
    } finally {
      if (revision === pickupRevision.current) {
        pickupEditorInFlight.current = null;
        setPickupStage(null);
      }
    }
  }

  function cancelPickupDetection() {
    pickupRevision.current += 1;
    pickupEditorInFlight.current = null;
    setPickupStage(null);
    setCurrentRideLocationError("");
  }

  function openRidePlanner() {
    // A previously selected city is useful for discovery, but it is not the
    // rider's pickup address. Start blank until device location is resolved.
    ridePlanSubmittingRef.current = false;
    rideEditorRequestRef.current += 1;
    setLoadingRideDate("");
    selectedRideSuggestionRef.current = "";
    selectedRideLabelsRef.current = { origin: "", destination: "" };
    setEditingRideId("");
    setRidePosted(false);
    setRideBusy(false);
    setRidePlanBusy(false);
    setRideEditorLoading(false);
    setMode("ride");
    setRidePlannerStage("plan");
    setRideListingSetupOpen(false);
    setRideListingDetailsStep(1);
    setRideRepeatCalendarOpen(false);
    setRideFocusedField("destination");
    setRideRequestStatus("");
    setSelectedRideChoice("");
    setRideForm({
      ...initialRideForm,
      ...flexibleRideSchedule(),
      city: rideDefaultCity || "",
      origin: "",
      originLat: null,
      originLng: null,
      rideType: "CARPOOL_REQUEST"
    });
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
    void useCurrentRideLocationForOrigin();
  }

  function closeRidePlanner() {
    ridePlanSubmittingRef.current = false;
    cancelPickupDetection();
    rideEditorRequestRef.current += 1;
    setLoadingRideDate("");
    selectedRideSuggestionRef.current = "";
    selectedRideLabelsRef.current = { origin: "", destination: "" };
    setEditingRideId("");
    setRidePosted(false);
    setRideBusy(false);
    setRidePlanBusy(false);
    setRideEditorLoading(false);
    setRideRequestStatus("");
    setSelectedRideChoice("");
    setRidePlannerOpen(false);
    onBottomTabsHiddenChange?.(false);
    if (rideOwnerPlannerEntryRef.current) {
      rideOwnerPlannerEntryRef.current = false;
      onRideOwnerClosed?.();
    }
  }

  async function refreshRideActivity(force = false) {
    const read = ++rideActivityRead.current;
    if (!data?.user) {
      setRideActivityRows([]);
      return;
    }
    setRideActivityBusy(true);
    try {
      const activity = rideOwnerFocusId && rideOwnerOpenTarget !== "requests"
        ? [await getRideActivityDetail(rideOwnerFocusId)]
        : rideOwnerFocusId
          ? (await getRideActivitySummary(20, 0)).rides
        : (await getRideActivitySummary(20, 0)).rides;
      if (read !== rideActivityRead.current) return;
      setRideLoadState("ready");
      setRideActivityRows(activity.filter((ride) => !locallyRemovedRideIdsRef.current.has(ride.id)));
      setRideActivityHasMore(activity.length >= 20);
    } catch {
      if (read === rideActivityRead.current) setRideLoadState("failed");
    } finally {
      if (read === rideActivityRead.current) setRideActivityBusy(false);
    }
  }

  async function loadOlderRideActivity() {
    if (rideActivityPageBusy || !rideActivityHasMore || !data?.user) return;
    setRideActivityPageBusy(true);
    try {
      const offset = rideActivityRows.length;
      const activity = (await getRideActivitySummary(20, offset)).rides;
      const visible = activity.filter((ride) => !locallyRemovedRideIdsRef.current.has(ride.id));
      setRideActivityRows((current) => {
        const known = new Set(current.map((ride) => ride.id));
        return [...current, ...visible.filter((ride) => !known.has(ride.id))];
      });
      setRideActivityHasMore(activity.length >= 20);
    } finally {
      setRideActivityPageBusy(false);
    }
  }

  useEffect(() => { if (!ridePlannerOpen || ridePlannerStage !== "choices") setRepeatSelection(null); }, [ridePlannerOpen, ridePlannerStage]);
  const inventoryKey = ridePlannerOpen && ridePlannerStage === "choices" && !rideBusy
    ? rideRows.filter(row => row.role === "DRIVER").map(row => row.id).join(",") : "";
  useEffect(() => {
    if (!inventoryKey) return;
    let disposed = false;
    let loading = false;
    async function refreshSeats() {
      if (loading || disposed || AppState.currentState !== "active") return;
      loading = true;
      try {
        const offers = await getRideAvailability(inventoryKey.split(","), rideForm);
        if (disposed || !offers) return;
        setRideRows(rows => rows.flatMap(row => {
          if (row.role !== "DRIVER") return [row];
          return offers[row.id] ? [{ ...row, repeatDates: undefined, ...offers[row.id] }] : [];
        }));
      } catch {
        // Keep the last search result while offline. Booking rechecks inventory.
      } finally {
        loading = false;
      }
    }
    void refreshSeats();
    const timer = setInterval(refreshSeats, 15000);
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") void refreshSeats();
    });
    return () => {
      disposed = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [inventoryKey, rideForm.originLat, rideForm.originLng, rideForm.destinationLat, rideForm.destinationLng]);

  // Treat same-day offers as an ordered driver queue. If the selected offer
  // disappears because it was completed, cancelled, or became unavailable,
  // move the map to the next available offer instead of leaving the driver on
  // a stale route. Availability refreshes above provide the transition signal.
  useEffect(() => {
    if (!ridePlannerOpen || ridePlannerStage !== "choices" || !selectedRideChoice.startsWith("offer:")) return;
    const nextChoice = nextRideQueueChoice(rideRows, selectedRideChoice);
    if (nextChoice !== selectedRideChoice) setSelectedRideChoice(nextChoice);
  }, [ridePlannerOpen, ridePlannerStage, rideRows, selectedRideChoice]);

  useEffect(() => {
    rideActivityRead.current += 1;
    setRideActivityRows([]);
    setRideLoadState("loading");
    setRideActivityBusy(false);
  }, [data?.user?.id]);

  // Start after the account reset above so the initial response remains valid.
  useEffect(() => {
    if (!rideOwnerOpen || !data?.user) return;
    setRideLoadState("loading");
    void refreshRideActivity(true);
  }, [rideOwnerOpen, rideOwnerOpenToken, data?.user?.id]);

  useEffect(() => {
    const viewingChoices = ridePlannerOpen && ridePlannerStage === "choices";
    if ((!rideOwnerOpen && !viewingChoices) || !data?.user) return;
    if (viewingChoices && !rideOwnerOpen) void refreshRideActivity(true);
  }, [rideOwnerOpen, ridePlannerOpen, ridePlannerStage, data?.user?.id]);

  useEffect(() => {
    if (!data?.user || (!rideOwnerOpen && !(ridePlannerOpen && ridePlannerStage === "choices"))) return;
    // Requests, acceptances, and arrival changes may originate on the other
    // member's device. Refresh the open driver/rider workspace so both sides
    // see the same state without closing and reopening it.
    if (rideActivityBusy) return;
    const interval = setInterval(() => void refreshRideActivity(), 15_000);
    return () => clearInterval(interval);
  }, [rideOwnerOpen, ridePlannerOpen, ridePlannerStage, data?.user?.id, rideActivityBusy]);

  function openRideOwnerTracker() {
    if (rideOwnerOpenTarget === "workspace") {
      startRideOfferListing(true);
      return;
    }
    setMode("ride");
    setRideOwnerRequestsAfterListing(false);
    setRideOwnerStatusFilter(rideOwnerOpenTarget === "listings" ? "Listed" : "Request");
    setRideLoadState("loading");
    setRideOwnerOpen(true);
    onBottomTabsHiddenChange?.(true);
  }

  function openQuickLink(key: (typeof quickLinks)[number]["key"]) {
    if (key === "earn") {
      onNeedSelect("ride_offer");
      startRideOfferListing();
      return;
    }
    onNeedSelect("ride_need");
    openRidePlanner();
    setSelectedRideService("carpool");
    setRideForm((current) => ({ ...current, rideType: "CARPOOL_REQUEST" }));
  }

  function closeRideOwnerTracker() {
    setRideOwnerOpen(false);
    setRideOwnerRequestsAfterListing(false);
    rideOwnerPlannerEntryRef.current = false;
    onBottomTabsHiddenChange?.(false);
    onRideOwnerClosed?.();
  }

  function openRideOfferPlanner() {
    const offerSurface = rideOfferSurfaces.find((item) => item.key === "carpool") || rideOfferSurfaces[0];
    ridePlanSubmittingRef.current = false;
    rideEditorRequestRef.current += 1;
    setLoadingRideDate("");
    selectedRideSuggestionRef.current = "";
    selectedRideLabelsRef.current = { origin: "", destination: "" };
    setEditingRideId("");
    setRidePosted(false);
    setRideBusy(false);
    setRidePlanBusy(false);
    setRideEditorLoading(false);
    setMode("ride");
    setRideOwnerOpen(false);
    setSelectedRideService(offerSurface.key);
    setRidePlannerStage("plan");
    setRideListingSetupOpen(false);
    setRideListingDetailsStep(1);
    setRideRepeatCalendarOpen(false);
    setRideFocusedField("destination");
    setRideRequestStatus("");
    setSelectedRideChoice("");
    setRideForm({
      ...initialRideForm,
      city: rideDefaultCity || "",
      origin: "",
      originLat: null,
      originLng: null,
      rideType: "CARPOOL_OFFER",
      // A driver must explicitly choose the pickup schedule. Search requests
      // may use today/flexible defaults, but a new listing must never publish
      // an accidental date or time.
      pickupDate: "",
      pickupTime: "",
      startDate: "",
      returnDate: "",
      returnTime: "",
      seats: "4",
      luggage: "1 small bag",
      maxDetourMinutes: "15",
      maxPickupDistanceMiles: "50",
      contributionPerSeat: "",
      preferences: offerSurface.title,
      notes: offerSurface.note
    });
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
    void useCurrentRideLocationForOrigin();
  }

  function startRideOfferListing(fromOwnerEntry = false) {
    if (!data?.user) {
      onRequireLogin?.();
      return;
    }
    rideOwnerPlannerEntryRef.current = fromOwnerEntry;
    openRideOfferPlanner();
  }

  function chooseLocalRidePlace(place: RidePlaceSuggestion) {
    const selectedField = rideFocusedField;
    const typedValue = rideForm[selectedField].trim();
    if (selectedField === "origin") cancelPickupDetection();
    const hasCoordinates = hasRideCoordinates(place.lat, place.lng);
    if (!hasCoordinates) {
      Alert.alert("Address needs verification", "We found the address text, but could not resolve its map coordinates yet. Edit it or try again.");
      return;
    }
    if (place.source === "previous-selection" && !rideSelections.find(selectedField, rideForm[selectedField], selectionContext)) {
      setExtraPlace(null);
      return;
    }
    // A real suggestion selection must replace the partially typed query with
    // the selected label. Only text-only/manual resolution results keep the
    // member's wording; otherwise the input, Activity, maps, and receipts can
    // disagree about which place was selected.
    const keepsTypedLabel = ["entered-address", "geocoded", "previous-selection"].includes(place.source);
    const displayValue = keepsTypedLabel ? (typedValue || place.label) : place.label;
    const stop = personalStop(place, rideForm[selectedField]);
    if (stop && stop.lat != null && stop.lng != null && place.source !== "personal") personal.change(stop, "use");
    if (place.source === "google-place-search" && hasCoordinates) {
      // A failed selection signal must never block pickup or destination selection.
      if (place.selectionToken) void recordPublicStopSelection(place.selectionToken).catch(() => undefined);
      rideSelections.remember(selectedField, rideForm[selectedField], selectionContext, place.lat, place.lng);
    } else if (place.source !== "previous-selection") {
      rideSelections.forget(selectedField);
    }
    selectedRideSuggestionRef.current = displayValue;
    selectedRideLabelsRef.current[selectedField] = displayValue;
    rideSuggestionSelectionGuardRef.current = {
      field: selectedField,
      previous: rideForm[selectedField],
      until: Date.now() + 700
    };
    setRideLocalSuggestions([]);
    setRideForm((current) => ({
      ...current,
      [selectedField]: displayValue,
      privatePoints: privateStop(place)
        ? (current.privatePoints ?? 0) | (selectedField === "origin" ? 1 : 2)
        : (current.privatePoints ?? 0) & (selectedField === "origin" ? 2 : 1),
      ...(selectedField === "origin"
        ? { city: current.city, originLat: hasCoordinates ? place.lat : null, originLng: hasCoordinates ? place.lng : null }
        : { destinationLat: hasCoordinates ? place.lat : null, destinationLng: hasCoordinates ? place.lng : null })
    }));
    if (selectedField === "origin") {
      setRideFocusedField("destination");
      requestAnimationFrame(() => rideDestinationInputRef.current?.focus());
    }
  }

  function choosePersonalStop(row: PersonalStop) {
    setShowAllStops(false);
    if (row.lat == null || row.lng == null) return;
    personal.change(row, "use");
    chooseLocalRidePlace({ label: row.label, main: row.label, secondary: "", distanceMiles: null,
      lat: row.lat, lng: row.lng, privatePoint: row.privatePoint, source: "personal" });
  }

  function toggleFavorite(row: PersonalStop) {
    if (row.favorite) return personal.change(row, "unstar");
    const favorites = personal.rows.filter(stop => stop.favorite);
    function save(kind: "star" | "home" | "work") {
      if (favorites.length >= favoriteLimit && (kind === "star" || !favorites.some(item => item.favorite === kind))) {
        Alert.alert(t("stopFull"));
        return;
      }
      personal.change(row, kind);
    }
    Alert.alert(t("stopStar"), row.label, [
      { text: t("stopHome"), onPress: () => save("home") },
      { text: t("stopWork"), onPress: () => save("work") },
      { text: t("stopFavorite"), onPress: () => save("star") },
      ...(Platform.OS === "ios" ? [{ text: t("cancel"), style: "cancel" as const }] : [])
    ], { cancelable: true });
  }

  function handleRideLocationTextChange(field: "origin" | "destination", text: string) {
    // Ignore the selected label and a delayed echo of the old query, but
    // allow a genuine edit immediately after tapping a suggestion.
    if (text && text === selectedRideLabelsRef.current[field]) return;
    const guard = rideSuggestionSelectionGuardRef.current;
    if (guard?.field === field) {
      rideSuggestionSelectionGuardRef.current = null;
      if (Date.now() < guard.until && text === guard.previous) return;
    }
    selectedRideSuggestionRef.current = "";
    setRideFocusedField(field);
    updateRideForm(field, text);
  }

  function openRidePlannerWithSuggestion(place: RidePlaceSuggestion) {
    ridePlanSubmittingRef.current = false;
    rideEditorRequestRef.current += 1;
    setLoadingRideDate("");
    selectedRideSuggestionRef.current = place.label;
    selectedRideLabelsRef.current = { origin: "", destination: place.label };
    setEditingRideId("");
    setRidePosted(false);
    setRideBusy(false);
    setRidePlanBusy(false);
    setRideEditorLoading(false);
    setMode("ride");
    setSelectedRideService("carpool");
    setRidePlannerStage("plan");
    setRideFocusedField("destination");
    setRideRequestStatus("");
    setSelectedRideChoice("");
    const plannedForm: RideInput = {
      ...initialRideForm,
      ...flexibleRideSchedule(),
      city: rideDefaultCity,
      origin: "",
      originLat: null,
      originLng: null,
      destination: place.label,
      destinationLat: place.lat,
      destinationLng: place.lng,
      rideType: "CARPOOL_REQUEST"
    };
    setRideForm(plannedForm);
    setRidePlannerOpen(true);
    onBottomTabsHiddenChange?.(true);
    void useCurrentRideLocationForOrigin();
  }

  function ridePlanComplete() {
    return Boolean(rideForm.origin.trim() && rideForm.destination.trim());
  }

  function formatRideMiles(value: number | string | null | undefined, ride?: RidePost) {
    return formatRideDistance(value, ride);
  }

  function formatRideTotalDetour(ride: RidePost) {
    const distance = formatRideMiles(ride.routeDeviationMiles, ride);
    if (!distance) return "Total detour: road check pending";
    const minutes = ride.routeDeviationMinutes === null || ride.routeDeviationMinutes === undefined ? null : Number(ride.routeDeviationMinutes);
    return Number.isFinite(minutes)
      ? `Total detour: ${Math.max(0, Math.round(minutes || 0))} min · ${distance} added`
      : `Total detour: ${distance} added · time pending`;
  }

  function formatRidePickupDropDetail(ride: RidePost) {
    const pickup = formatRideMiles(ride.pickupDistanceMiles ?? ride.distanceMiles, ride);
    const dropoff = formatRideMiles(ride.dropoffDistanceMiles, ride);
    return [
      pickup ? `${pickup} from pickup` : "",
      dropoff ? `${dropoff} from drop-off` : ""
    ].filter(Boolean).join(" · ");
  }

  function formatLiveDriverStatus(location?: DriverLocationStatus, ride?: RidePost) {
    if (!location?.available) return "Driver location will appear after the driver starts sharing it.";
    const distance = formatRideMiles(location.distanceMiles, ride);
    const isRoadRoute = Boolean(location.source && location.source !== "STRAIGHT_LINE");
    const eta = isRoadRoute && location.etaMinutes
      ? `${location.etaMinutes === 1 ? "1 min" : `${location.etaMinutes} mins`} away`
      : "Driver location shared";
    return [eta, distance ? `${distance}${isRoadRoute ? " by road" : " direct"}` : ""].filter(Boolean).join(" · ");
  }

  function selectRideService(service: (typeof rideServicePosters)[number]) {
    if (!service.available) {
      Alert.alert("Available soon", `${service.title} will be available soon. Carpool is open now for shared route matching.`);
      return;
    }
    setSelectedRideService(service.key);
    updateRideForm("rideType", service.type);
  }

  function updateRideType(type: RideType) {
    if (type === "GENERAL_REQUEST" || type === "SCHEDULED_REQUEST") {
      Alert.alert("Available soon", "General and scheduled rides will be available soon. For now, use carpool.");
      updateRideForm("rideType", "CARPOOL_REQUEST");
      setSelectedRideService("carpool");
      return;
    }
    updateRideForm("rideType", type);
    if (type === "CARPOOL_REQUEST" || type === "CARPOOL_OFFER") {
      setSelectedRideService("carpool");
    }
  }

  async function saveUnmatchedRideRequest(input: RideInput): Promise<RidePost> {
    const matchesTrip = (ride: RidePost) => ride.type === "CARPOOL_REQUEST"
      && !ride.isExpired
      && ride.status.toUpperCase() === "ACTIVE"
      && ride.origin.trim().toLowerCase() === input.origin.trim().toLowerCase()
      && ride.destination.trim().toLowerCase() === input.destination.trim().toLowerCase()
      && ride.pickupDate === input.pickupDate
      && ride.pickupTime === input.pickupTime;
    const activity = await getRideActivitySummary(50, 0).then((result) => result.rides).catch(() => [] as RidePost[]);
    const existing = activity.find(matchesTrip);
    if (existing) return existing;
    try {
      const result = await createMobileRide({ ...input, rideType: "CARPOOL_REQUEST" });
      if (!result.ride) throw new Error("The ride request was not saved.");
      return result.ride;
    } catch (error) {
      // A repeat search may race another save or meet the server's recent-post
      // guard. Confirm the existing request before claiming a failed save.
      if (error instanceof Error && error.message.toLowerCase().includes("already posted recently")) {
        const latest = await getRideActivitySummary(50, 0).then((result) => result.rides).catch(() => [] as RidePost[]);
        const saved = latest.find(matchesTrip);
        if (saved) return saved;
      }
      throw error;
    }
  }

  async function pickRideDriverLicense() {
    try {
      const images = await pickCompressedImages(1, 1280, 0.72);
      if (images[0]) {
        setRideDriverLicenseImage(images[0]);
        setRideDriverVerificationSubmitted(false);
      }
    } catch (error) {
      Alert.alert("Could not add license", error instanceof Error ? error.message : "Choose a clear photo of your driver license.");
    }
  }

  async function takeRideDriverSelfie() {
    try {
      const image = await takeCompressedCameraImage(1280, 0.72);
      if (image) {
        setRideDriverSelfieImage(image);
        setRideDriverVerificationSubmitted(false);
      }
    } catch (error) {
      Alert.alert("Could not take selfie", error instanceof Error ? error.message : "Allow camera access and try again.");
    }
  }

  async function submitRideDriverVerification(): Promise<boolean> {
    if (rideDriverVerificationSubmitted) return true;
    if (!rideDriverLicenseImage || !rideDriverSelfieImage) {
      Alert.alert("Driver verification", "Add a clear driver license photo and take a selfie first.");
      return false;
    }
    if (rideDriverVerificationBusy) return false;
    setRideDriverVerificationBusy(true);
    try {
      const result = await submitRideDriverManualVerification({
        licenseImage: rideDriverLicenseImage,
        selfieImage: rideDriverSelfieImage,
      });
      setRideDriverVerificationSubmitted(true);
      Alert.alert("Submitted for review", result.message || "We will review your driver license and selfie shortly.");
      return true;
    } catch (error) {
      Alert.alert("Could not submit verification", error instanceof Error ? error.message : "Please try again.");
      return false;
    } finally {
      setRideDriverVerificationBusy(false);
    }
  }

  async function submitRideOffer() {
    // Verification is a trust upgrade, not a publishing requirement. If the
    // driver chose both images, submit them before publishing; otherwise the
    // ride remains perfectly usable without a badge.
    if (!rideDriverVerificationSubmitted && rideDriverLicenseImage && rideDriverSelfieImage) {
      if (!await submitRideDriverVerification()) return;
    }
    await planRideRoute();
  }

  async function planRideRoute(
    selectedDestination?: RidePlaceSuggestion,
    requestedRideType: RideType = rideForm.rideType,
    formSnapshot: RideInput = rideForm,
    prepareListing = false,
  ) {
    if (ridePlanSubmittingRef.current) return;
    if (requestedRideType === "CARPOOL_REQUEST" && !editingRideId) {
      formSnapshot = { ...formSnapshot, ...flexibleRideSchedule(formSnapshot.pickupDate || todayIsoDate()) };
      setRideForm(formSnapshot);
    }
    if (!prepareListing && requestedRideType === "CARPOOL_OFFER" && ridePickupIsInPast(formSnapshot.pickupDate, formSnapshot.pickupTime)) {
      Alert.alert("Choose a future pickup", "Pickup date and time must be later than the current time.");
      return;
    }
    const submittedDestination = selectedDestination?.label || formSnapshot.destination.trim();
    if (!submittedDestination) {
      Alert.alert("Destination needed", "Enter where you want to go.");
      return;
    }
    ridePlanSubmittingRef.current = true;
    // A discovery city (for example, Denver) is only a search context. It is
    // never a pickup address, especially for a driver publishing an offer.
    let effectiveOrigin = formSnapshot.origin.trim();
    if (!effectiveOrigin) {
      ridePlanSubmittingRef.current = false;
      Alert.alert("Current location needed", "Allow location access or enter your pickup location.");
      return;
    }
    let effectiveDestination = submittedDestination;
    const listingRide = requestedRideType === "CARPOOL_OFFER";
    const preserveSpecificLocationText = (typed: string, resolved?: string) => {
      // The resolved suggestion supplies coordinates only. Keep the exact
      // text currently shown to the member as the route label, including city
      // names and manually entered addresses.
      return typed.trim() || resolved || "";
    };
    const destinationAlreadyPicked = Boolean(
      selectedDestination && hasRideCoordinates(selectedDestination.lat, selectedDestination.lng)
    ) || Boolean(
      formSnapshot.destination.trim() && hasRideCoordinates(formSnapshot.destinationLat, formSnapshot.destinationLng)
    );
    // A broad autocomplete selection must not lock in a city-center point for
    // a specific address. Re-resolve numbered streets, airports and apartment
    // names at submit time so route matching uses their actual coordinates.
    const destinationNeedsExactResolution = isSpecificRideLocationText(effectiveDestination)
      && selectedRideLabelsRef.current.destination !== effectiveDestination;
    const originNeedsExactResolution = isSpecificRideLocationText(effectiveOrigin)
      && selectedRideLabelsRef.current.origin !== effectiveOrigin;
    if (!listingRide) {
      setSavedUnmatchedRideId("");
      setRideRequestStatus("");
    }
    setRideBusy(true);
    async function resolvePlace(text: string, matches: RidePlaceSuggestion[], title: string) {
      const exact = matches.find(place => place.label.trim().toLowerCase() === text.trim().toLowerCase());
      if (exact) return exact;
      if (!matches.length) throw new Error(`No match for “${text}”. Check the address or choose a suggestion.`);
      const usePlace = await new Promise<boolean>(resolve => {
        Alert.alert(title, matches[0].label, [
          { text: "Edit", style: "cancel", onPress: () => resolve(false) },
          { text: "Use location", onPress: () => resolve(true) }
        ], { cancelable: true, onDismiss: () => resolve(false) });
      });
      return usePlace ? matches[0] : undefined;
    }
    // Keep the member's precise text for the route summary when a resolver
    // returns only a broad city label (for example, "Denver") for a specific
    // address such as an airport or apartment. Coordinates still come from
    // the selected result; the visible route must not silently lose detail.
    setRidePlanBusy(true);
    try {
      let originPoint: RidePlaceSuggestion | undefined;
      const originAlreadyPicked = Boolean(
        formSnapshot.origin.trim() && hasRideCoordinates(formSnapshot.originLat, formSnapshot.originLng) && !originNeedsExactResolution
      );
      if (!originAlreadyPicked) {
        // Resolve manually typed origins without the device/current-city bias.
        // Otherwise an international route such as Hyderabad -> Chennai can
        // be geocoded against a previous US discovery location.
        if (!originPoint) {
          const originMatches = await getRidePlaceSuggestions(formSnapshot.city, effectiveOrigin, false, false, true);
          originPoint = await resolvePlace(effectiveOrigin, originMatches, "Confirm pickup");
          if (!originPoint) return;
          if (originPoint?.label && selectedRideLabelsRef.current.origin !== effectiveOrigin) {
            effectiveOrigin = preserveSpecificLocationText(effectiveOrigin, originPoint.label);
          }
        }
      }
      const routeCity = effectiveOrigin;
      let destinationPoint: RidePlaceSuggestion | undefined = selectedDestination;
      if (!destinationAlreadyPicked || destinationNeedsExactResolution) {
        const broadDestination = looksLikeBroadRideCityQuery(effectiveDestination);
        const destinationMatches = await getRidePlaceSuggestions(
          broadDestination ? "" : routeCity,
          effectiveDestination,
          false,
          false,
          true
        );
        destinationPoint = await resolvePlace(effectiveDestination, destinationMatches, "Confirm destination");
        if (!destinationPoint) return;
        if (destinationPoint?.label && selectedRideLabelsRef.current.destination !== effectiveDestination) {
          effectiveDestination = preserveSpecificLocationText(effectiveDestination, destinationPoint.label);
        }
      }
      selectedRideSuggestionRef.current = effectiveDestination;
      const nextRideType: RideType = listingRide ? "CARPOOL_OFFER" : "CARPOOL_REQUEST";
      setSelectedRideService("carpool");
      const nextRideForm = {
        ...formSnapshot,
        vehicleMakeModel: [formSnapshot.vehicleMakeModel, formSnapshot.vehicleModel].filter(Boolean).join(" ").trim(),
        licenseState: formSnapshot.licenseState || "N/A",
        city: routeCity,
        origin: effectiveOrigin,
        originLat: originPoint?.lat ?? (originAlreadyPicked ? formSnapshot.originLat : null),
        originLng: originPoint?.lng ?? (originAlreadyPicked ? formSnapshot.originLng : null),
        destination: effectiveDestination,
        destinationLat: destinationPoint?.lat ?? (destinationAlreadyPicked ? formSnapshot.destinationLat : null),
        destinationLng: destinationPoint?.lng ?? (destinationAlreadyPicked ? formSnapshot.destinationLng : null),
        rideType: nextRideType
      };
      if (!hasRideCoordinates(nextRideForm.originLat, nextRideForm.originLng)) {
        throw new Error("We couldn't locate your pickup. Use current location or choose a pickup suggestion.");
      }
      if (!hasRideCoordinates(nextRideForm.destinationLat, nextRideForm.destinationLng)) {
        throw new Error("We couldn't locate your destination. Choose a suggestion or enter a fuller address.");
      }
      setRideForm((current) => ({
        ...current,
        city: routeCity,
        origin: effectiveOrigin,
        originLat: nextRideForm.originLat,
        originLng: nextRideForm.originLng,
        destination: effectiveDestination,
        destinationLat: nextRideForm.destinationLat,
        destinationLng: nextRideForm.destinationLng,
        rideType: nextRideType
      }));
      if (listingRide && (prepareListing || !destinationAlreadyPicked)) {
        if (prepareListing) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setRideListingSetupOpen(true);
          setRideListingDetailsStep(1);
        }
        return;
      }
      if (nextRideType === "CARPOOL_OFFER" || editingRideId) {
        const result = editingRideId ? null : await createMobileRide(nextRideForm);
        const ride = editingRideId ? await updateMobileRide(editingRideId, nextRideForm) : result?.ride;
        if (!ride) throw new Error("Ride listing was not saved.");
        const wasEditing = Boolean(editingRideId);
        setEditingRideId("");
        setRideRows((current) => [ride, ...current.filter((item) => item.id !== ride.id)]);
        setRideActivityRows((current) => [ride, ...current.filter((item) => item.id !== ride.id)]);
        setRidePosted(true);
        setRideRequestStatus(wasEditing ? "Ride updated." : "Ride listed. Matching rider requests will show in your driver workspace, and accepted riders can coordinate in Chitthi.");
        setRidePlannerOpen(false);
        setRideOwnerOpen(false);
        if (wasEditing) {
          rideOwnerPlannerEntryRef.current = false;
          onBottomTabsHiddenChange?.(false);
          onRideOwnerClosed?.();
        }
        if (!wasEditing) setRideListingSuccess(ride);
        void refreshRideActivity(true);
        return;
      }
      const searchRideType: RideType = "CARPOOL_OFFER";
      // Freeze the rider's requested route for the result map. The form can
      // continue receiving autocomplete updates while the search response is
      // in flight; the map must not briefly render those stale/intermediate
      // coordinates.
      setRideSearchMapPoints({
        originLat: nextRideForm.originLat ?? null,
        originLng: nextRideForm.originLng ?? null,
        destinationLat: nextRideForm.destinationLat ?? null,
        destinationLng: nextRideForm.destinationLng ?? null,
      });
      const rides = await getRides(nextRideForm.city, nextRideForm.origin, nextRideForm.destination, searchRideType, {
        originLat: nextRideForm.originLat,
        originLng: nextRideForm.originLng,
        destinationLat: nextRideForm.destinationLat,
        destinationLng: nextRideForm.destinationLng,
        pickupDate: nextRideForm.pickupDate
      });
      // A successful route match is a carpool search. Never send the route,
      // addresses, coordinates, or date to product analytics.
      void trackProductEvent("carpool_search", { resultCount: rides.length, source: "route_planner" });
      setRideRows(rides);
      setSelectedRideChoice("");
      setRidePlannerStage("choices");
      setSavedUnmatchedRideId("");
      // Let riders choose their day before they opt into match alerts.
      setRideRequestStatus("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to search rides.";
      Alert.alert(listingRide ? "Ride listing failed" : "Ride search failed", message);
    } finally {
      setRideBusy(false);
      setRidePlanBusy(false);
      ridePlanSubmittingRef.current = false;
    }
  }

  useEffect(() => {
    if (!pendingRideSearchRef.current || !ridePlannerOpen || !rideForm.origin.trim() || !rideForm.destination.trim()) return;
    pendingRideSearchRef.current = false;
    void planRideRoute(undefined, "CARPOOL_REQUEST", rideForm);
  }, [ridePlannerOpen, rideForm.origin, rideForm.destination, rideForm.originLat, rideForm.originLng, rideForm.destinationLat, rideForm.destinationLng, rideForm.pickupDate]);

  function bookingActions(offer: RidePost) {
    const te = language === "te";
    return [
      { text: te ? "హోమ్‌కి వెళ్లండి" : "Go home", onPress: () => {
        closeRidePlanner();
        onGoHome();
      } },
      { text: te ? "చిట్టి తెరవండి" : "Open Chitthi", onPress: () => {
        closeRidePlanner();
        onRideMessage(offer);
      } }
    ];
  }

  async function requestPlannedRide(offer?: RidePost, dates?: string[]) {
    if (!data?.user) {
      Alert.alert("Login required", "Please login before requesting a ride so drivers can message you.");
      return;
    }
    const selectedOffer = offer || (selectedRideChoice.startsWith("offer:")
      ? rideRows.find((ride) => `offer:${ride.id}` === selectedRideChoice)
      : null);
    if (!selectedOffer && (!rideForm.pickupTime || ridePickupIsInPast(rideForm.pickupDate, rideForm.pickupTime))) {
      Alert.alert(t("pickupTime"), language === "te" ? "రిక్వెస్ట్ సేవ్ చేయడానికి రాబోయే సమయాన్ని ఎంచుకోండి." : "Choose a future pickup time to save a ride request.");
      return;
    }
    if (selectedOffer?.isExpired) {
      Alert.alert("Ride expired", "This ride date has passed. It remains visible for history, but cannot be requested.");
      return;
    }
    if (bookingSubmitting.current) return;
    bookingSubmitting.current = true;
    const selectedLabel = selectedOffer?.title || "Ride request";
    setRideBusy(true);
    try {
      const result = selectedOffer
        ? await createMobileRide({
            ...rideForm,
            rideType: "CARPOOL_REQUEST",
            selectedDriverOfferId: selectedOffer.id,
            ...(dates && dates.length > 1 ? {repeatOfferIds: dates} : {}),
            pickupDate: selectedOffer.pickupDate, startDate: selectedOffer.pickupDate,
            pickupTime: selectedOffer.pickupTime,
            notes: [rideForm.notes, `${selectedLabel} selected.`].filter(Boolean).join(" ")
          })
        : { ride: await saveUnmatchedRideRequest(rideForm), dispatch: undefined };
      const ride = result.ride;
      if (!ride) throw new Error("Ride request was not saved.");
      if (selectedOffer) {
        if (!result.dispatch?.instantAccepted && !result.dispatch?.alreadyRequested && !result.dispatch?.notifiedCount) {
          throw new Error("No request reached this driver. Refresh your search and choose another ride.");
        }
        rememberBooking(ride, selectedOffer.id, Boolean(result.dispatch?.instantAccepted));
      } else setSavedUnmatchedRideId(ride.id);
      setRidePosted(true);
      if (dates && selectedOffer) {
        setRepeatSelection(null);
        void refreshRideActivity(true);
        const te = language === "te";
        const message = result.dispatch?.instantAccepted
          ? (te ? "రైడ్‌లు ఖరారయ్యాయి" : "Rides confirmed")
          : (te ? "అభ్యర్థన పంపాం" : "Request sent");
        setRideRequestStatus(message);
        Alert.alert(message, te ? `${dates.length} తేదీలు · యాక్టివిటీలో వివరాలు చూడండి.` : `${dates.length} ${dates.length === 1 ? "date" : "dates"} · Check Activity for details.`, bookingActions(selectedOffer));
        return;
      }
      const notifiedCount = Number(result.dispatch?.notifiedCount || 0);
      const radius = Number(result.dispatch?.nearestRadius || 0);
      const instantAccepted = Boolean(result.dispatch?.instantAccepted);
      void refreshRideActivity(true);
      setRideRequestStatus(
        result.dispatch?.alreadyRequested && !instantAccepted ? "Request pending" : instantAccepted
          ? "Your seat is confirmed. You can coordinate with the driver in Chitthi."
          : notifiedCount
          ? `Request sent to ${notifiedCount} nearby driver offer${notifiedCount === 1 ? "" : "s"} within ${radius || 10} miles. You can use Chitthi with a selected listing owner before acceptance; the pickup PIN appears when the driver arrives.`
          : "Your ride request is saved. We'll notify you when a matching ride is listed."
      );
      if (selectedOffer) {
        const te = language === "te";
        Alert.alert(
          instantAccepted ? (te ? "రైడ్ ఖరారైంది" : "Ride confirmed")
            : result.dispatch?.alreadyRequested ? (te ? "డ్రైవర్ స్పందన కోసం వేచి ఉన్నాం" : "Request pending")
            : (te ? "అభ్యర్థన పంపాం" : "Booking request sent"),
          instantAccepted
            ? (te ? "మీ సీటు ఖరారైంది. చిట్టిలో డ్రైవర్‌తో మాట్లాడొచ్చు." : "Your seat is confirmed. You can message the driver in Chitthi.")
            : (te ? "డ్రైవర్ ఒప్పుకున్నాక మీ సీటు ఖరారవుతుంది. పికప్ దగ్గర పిన్ కనిపిస్తుంది." : "Your seat is confirmed once the driver accepts. Your PIN appears at pickup."),
          bookingActions(selectedOffer)
        );
      } else {
        Alert.alert("Ride request saved", "We'll notify you when a matching ride is listed.");
      }
    } catch (error) {
      Alert.alert("Ride request failed", error instanceof Error ? error.message : "Unable to request this ride.");
    } finally {
      bookingSubmitting.current = false;
      setRideBusy(false);
    }
  }

  function rememberBooking(request: RidePost, offerId: string, confirmed: boolean) {
    setRideActivityRows(rows => {
      const previous = rows.find(item => item.id === request.id);
      const updated: RidePost = {
        ...request, activityRole: "MINE",
        pendingOfferIds: confirmed ? [] : [...new Set([...(previous?.pendingOfferIds || []), offerId])],
        ...(confirmed ? { acceptedDriverRideId: offerId, dispatchStatus: "ACCEPTED" as const } : {})
      };
      return [updated, ...rows.filter(item => item.id !== request.id)];
    });
  }

  function openRideNegotiation(offer: RidePost) {
    setRideNegotiationOffer(offer);
    setRideNegotiationAmount(offer.contributionPerSeat ? String(Math.round(Number(offer.contributionPerSeat))) : "");
    setRideNegotiationNote("");
  }

  async function sendRideNegotiation() {
    const parent = rideRows.find(row => row.repeatDates?.some(day => day.id === rideNegotiationOffer?.id));
    const day = parent?.repeatDates?.find(d => d.id === rideNegotiationOffer?.id);
    const offer = parent && day ? {...parent,id:day.id,pickupDate:day.date,availableSeats:day.availableSeats,
      bookingClosed:day.bookingClosed,isExpired:false} : rideRows.find(row => row.id === rideNegotiationOffer?.id);
    if (!offer || offer.bookingClosed || offer.isExpired || (offer.availableSeats ?? offer.seats) <= 0) {
      setRideNegotiationOffer(null);
      Alert.alert(offer?.availableSeats === 0 ? t("seatsFull") : t("bookingClosed"));
      return;
    }
    const amount = Number(rideNegotiationAmount.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert("Enter an amount", "Add the amount you would like to offer the driver.");
      return;
    }
    if (bookingSubmitting.current) return;
    bookingSubmitting.current = true;
    setRideNegotiationSending(true);
    try {
      // A negotiated price is a real driver-review request. It deliberately
      // does not create a Chitthi message or instant booking: the driver sees
      // the price and note in Rider requests first and can message from there.
      const negotiationNotes = [
        rideForm.notes,
        `Negotiated offer: ${offer.currencySymbol || "₹"}${amount.toFixed(0)}.`,
        rideNegotiationNote.trim() ? `Rider note: ${rideNegotiationNote.trim()}` : ""
      ].filter(Boolean).join(" ");
      const result = await createMobileRide({
        ...rideForm,
        rideType: "CARPOOL_REQUEST",
        selectedDriverOfferId: offer.id,
        pickupDate: offer.pickupDate, startDate: offer.pickupDate, pickupTime: offer.pickupTime,
        isNegotiation: true,
        notes: negotiationNotes
      });
      if (!result.ride) throw new Error("Your booking request could not be created.");
      if (!result.dispatch?.alreadyRequested && !result.dispatch?.notifiedCount) {
        throw new Error("No offer reached this driver. Please refresh the ride search.");
      }
      rememberBooking(result.ride, offer.id, Boolean(result.dispatch?.instantAccepted));
      if (result.dispatch?.alreadyRequested) {
        setRideNegotiationOffer(null);
        void refreshRideActivity(true);
        Alert.alert(result.dispatch.instantAccepted ? "Ride confirmed" : "Request pending", "No new price was sent. Use Chitthi to discuss a change.");
        return;
      }
      setRidePosted(true);
      void refreshRideActivity(true);
      setRideNegotiationOffer(null);
      setRideNegotiationAmount("");
      setRideNegotiationNote("");
      Alert.alert("Offer sent", "Your offer is now in the driver's rider requests. They can accept it or message you from there.");
    } catch (error) {
      Alert.alert("Offer not sent", error instanceof Error ? error.message : "Please try again.");
    } finally {
      bookingSubmitting.current = false;
      setRideNegotiationSending(false);
    }
  }

  function reportRideIssue(ride?: RidePost) {
    if (ride?.id) {
      Alert.alert("Report a ride issue", "Choose the issue that best describes what happened.", [
        { text: "Safety concern", style: "destructive", onPress: () => void submitRideIssue(ride, "SAFETY") },
        { text: "Driver or rider behavior", onPress: () => void submitRideIssue(ride, "DRIVER_BEHAVIOR") },
        { text: "Pickup or route problem", onPress: () => void submitRideIssue(ride, "PICKUP") },
        { text: "Cancel", style: "cancel" }
      ]);
      return;
    }
    const selectedOffer = selectedRideChoice.startsWith("offer:")
      ? rideRows.find((ride) => `offer:${ride.id}` === selectedRideChoice)
      : null;
    const route = selectedOffer
      ? `${selectedOffer.origin} to ${selectedOffer.destination}`
      : `${rideForm.origin || "Pickup not selected"} to ${rideForm.destination || "Destination not selected"}`;
    const subject = encodeURIComponent("FairFares carpool issue");
    const body = encodeURIComponent(`Please describe the issue below.\n\nRide: ${route}\nRide ID: ${selectedOffer?.id || "Not assigned"}\n\nIssue details:\n`);
    void Linking.openURL(`mailto:hello@fairfare.space?subject=${subject}&body=${body}`);
  }

  async function submitRideIssue(ride: RidePost, category: "SAFETY" | "DRIVER_BEHAVIOR" | "PICKUP" | "ROUTE" | "PAYMENT" | "OTHER") {
    try {
      await reportMobileRideIssue(ride.id, category, "Reported from the ride activity screen. FairFares support should review this trip.");
      Alert.alert("Report sent", "FairFares has saved your report. Our support team will review it.");
    } catch (error) {
      Alert.alert("Could not send report", error instanceof Error ? error.message : "Please try again.");
    }
  }

  async function updateRideDispatch(ride: RidePost, action: RideDispatchAction, options: { reason?: string; pickupPin?: string } = {}) {
    const actionLabels: Record<RideDispatchAction, string> = {
      ACCEPT: "accepted",
      DECLINE: "declined",
      EN_ROUTE: "marked en route",
      ARRIVED: "marked arrived",
      START_RIDE: "started",
      COMPLETED: "completed",
      CANCELLED: "cancelled",
      RIDER_CANCELLED: "cancelled",
      RIDER_NO_SHOW: "reported as not arrived",
      DRIVER_NO_SHOW: "reported as not arrived"
    };
    setRideActivityBusy(true);
    try {
      let backgroundAllowed = false;
      if (action === "EN_ROUTE") {
        if (!(await ensureActiveTripLocationReady())) return;
        const permission = await requestActiveTripLocationPermission();
        if (!permission.foreground) return;
        backgroundAllowed = permission.background;
        if (!permission.notifications) void explainAndroidNotificationSetup(ride.id);
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        await updateRideDriverLocation(ride.id, position.coords.latitude, position.coords.longitude, position.timestamp);
      }
      const updated = await respondToRideDispatch(ride.id, action, options);
      if (action === "EN_ROUTE") {
        if (backgroundAllowed) {
          try {
            if (!(await startActiveRideLocationSharing(updated.id)).backgroundAvailable) throw new Error("Background location unavailable");
          } catch {
            // The ride is already en route. Continue foreground sharing rather
            // than showing a false failure for the completed state transition.
            void explainBackgroundLocationSetup(updated.id);
          }
        } else {
          void explainBackgroundLocationSetup(updated.id);
        }
      }
      if (action === "CANCELLED") await stopActiveRideLocationSharing(ride.id);
      else if (["COMPLETED", "RIDER_NO_SHOW", "DRIVER_NO_SHOW"].includes(action)) await stopActiveRideLocationSharing();
      // The dispatch response is authoritative for this ride. Update only
      // the affected card instead of reloading the complete Activity feed
      // (which can contain up to 160 ride/request rows).
      setRideActivityRows((current) => current.map((item) => (
        item.id === updated.id
          ? { ...item, ...updated, activityRole: item.activityRole, role: item.role }
          : item
      )));
      if (action === "ACCEPT") {
        Alert.alert(
          "Ride request accepted",
          "Ask the rider for their PIN when you arrive. You can coordinate pickup in Chitthi.",
          [
            { text: "Stay here", style: "cancel" },
            { text: "Open Chitthi", onPress: () => onRideMessage(updated) }
          ]
        );
      } else if (action === "EN_ROUTE") {
        Alert.alert(
          "Rider notified",
          `The rider has been notified that you are on the way.${cleanRideRoutePoint(updated.origin || ride.origin) ? `\n\nPickup: ${cleanRideRoutePoint(updated.origin || ride.origin)}` : ""}`,
          [
            { text: "Later", style: "cancel" },
            { text: "Open map", onPress: () => void openRiderPickupNavigation({ ...ride, ...updated }) }
          ]
        );
      } else if (action === "ARRIVED") {
        Alert.alert(
          "Rider notified",
          `The rider has been notified that you have arrived.${cleanRideRoutePoint(updated.destination || ride.destination) ? `\n\nNext: ${cleanRideRoutePoint(updated.destination || ride.destination)}` : ""}`,
          [
            { text: "Later", style: "cancel" },
            { text: "Open destination", onPress: () => void openRiderDestinationNavigation({ ...ride, ...updated }) }
          ]
        );
      } else {
        Alert.alert("Ride updated", `This request was ${actionLabels[action]}.`);
      }
    } catch (error) {
      Alert.alert("Ride update failed", error instanceof Error ? error.message : "Unable to update this ride request.");
    } finally {
      setRideActivityBusy(false);
    }
  }

  function askToCancelRide(ride: RidePost, isRider: boolean) {
    const action: RideDispatchAction = isRider ? "RIDER_CANCELLED" : "CANCELLED";
    Alert.alert(
      isRider ? "Cancel your ride request?" : "Cancel this ride?",
      cancellationWarning(ride),
      [
        { text: "Plans changed", onPress: () => void updateRideDispatch(ride, action, { reason: "Plans changed" }) },
        { text: "Found another ride", onPress: () => void updateRideDispatch(ride, action, { reason: "Found another ride" }) },
        { text: "Keep ride", style: "cancel" }
      ]
    );
  }

  function confirmRideListingDeletion(ride: RidePost) {
    Alert.alert(
      "Delete this ride listing?",
      "It will be removed from search and pending rider matches will be closed. This cannot be undone.",
      [
        { text: "Keep listing", style: "cancel" },
        {
          text: "Delete listing",
          style: "destructive",
          onPress: async () => {
            const deleteStartedAt = Date.now();
            if (__DEV__) {
              console.info("[carpool/delete-ui] confirmed", {
                rideId: ride.id,
                origin: ride.origin,
                destination: ride.destination,
              });
            }
            // Remove it immediately so a successful destructive action feels
            // final. Keep the id as a tombstone while the background refresh
            // catches up, otherwise a cached activity response can redraw it.
            locallyRemovedRideIdsRef.current.add(ride.id);
            setRideActivityRows((current) => current.filter((item) => item.id !== ride.id));
            setRideRows((current) => current.filter((item) => item.id !== ride.id));
            setRideActivityBusy(true);
            try {
              const result = await deleteMobileRide(ride.id);
              if (__DEV__) {
                console.info("[carpool/delete-ui] endpoint-confirmed", {
                  rideId: ride.id,
                  deletedRideId: result.deletedRideId || "",
                  alreadyDeleted: Boolean(result.alreadyDeleted),
                  elapsedMs: Date.now() - deleteStartedAt,
                });
              }
              // The client invalidates the activity cache on success. A later
              // refresh failure must never roll back a confirmed deletion.
              Alert.alert("Listing deleted", "Your carpool route is no longer visible in search.");
            } catch (error) {
              const requestError = error as Error & { fairFaresHttpStatus?: number; fairFaresRequestId?: string };
              if (__DEV__) {
                console.warn("[carpool/delete-ui] failed", {
                  rideId: ride.id,
                  status: requestError.fairFaresHttpStatus || 0,
                  requestId: requestError.fairFaresRequestId || "",
                  message: requestError.message,
                  elapsedMs: Date.now() - deleteStartedAt,
                });
              }
              // A confirmed/active rider is a deliberate server-side block:
              // restore the card and surface the specific reason.
              locallyRemovedRideIdsRef.current.delete(ride.id);
              setRideActivityRows((current) => current.some((item) => item.id === ride.id) ? current : [ride, ...current]);
              setRideRows((current) => current.some((item) => item.id === ride.id) ? current : [ride, ...current]);
              Alert.alert("Could not delete listing", error instanceof Error ? error.message : "Please try again.");
            } finally {
              setRideActivityBusy(false);
            }
          }
        }
      ]
    );
  }

  function requestRideFeedback(ride: RidePost) {
    const chooseFeedback = (score: number) => {
      Alert.alert("How was the ride?", "Choose the feedback that best matches your experience.", [
        { text: "Safe driver", onPress: () => void submitRideFeedback(ride, score, ["SAFE_DRIVER"]) },
        { text: "Friendly / clean", onPress: () => void submitRideFeedback(ride, score, ["FRIENDLY", "CLEAN_CAR"]) },
        { text: "Report a safety concern", style: "destructive", onPress: () => void submitRideFeedback(ride, score, ["UNSAFE"]) },
        { text: "Skip tags", onPress: () => void submitRideFeedback(ride, score) },
      ]);
    };
    Alert.alert("Rate your driver", "Your rating is from a completed trip and helps keep FairFares trusted.", [
      { text: "★ 5", onPress: () => chooseFeedback(5) },
      { text: "★ 4", onPress: () => chooseFeedback(4) },
      { text: "★ 3", onPress: () => chooseFeedback(3) },
      { text: "★ 2", onPress: () => chooseFeedback(2) },
      { text: "★ 1", style: "destructive", onPress: () => chooseFeedback(1) },
      { text: "Not now", style: "cancel" },
    ]);
  }

  async function submitRideFeedback(ride: RidePost, score: number, tags: string[] = []) {
    try {
      await rateCompletedRide(ride.id, score, "", tags, false, ride.ownerUserId);
      await refreshRideActivity();
      Alert.alert("Thanks for your feedback", tags.includes("UNSAFE") ? "Your concern was sent privately to FairFares for review." : "Your rating has been saved.");
    } catch (error) {
      Alert.alert("Could not save rating", error instanceof Error ? error.message : "Please try again.");
    }
  }

  function openPostMap(post: HousingPost) {
    const preciseAddress = post.addressLabel || [post.streetAddress, post.city || post.location, post.zipCode]
      .map((value) => String(value || "").trim())
      .filter((value, index, values) => value && values.findIndex((candidate) => candidate.toLowerCase() === value.toLowerCase()) === index)
      .join(", ");
    const hasExactCoordinates = !post.locationApproximate
      && Number.isFinite(post.lat)
      && Number.isFinite(post.lng)
      && Math.abs(post.lat) > 0.0001
      && Math.abs(post.lng) > 0.0001;
    const query = hasExactCoordinates
      ? `${post.lat},${post.lng}`
      : preciseAddress || `${post.title} ${post.location} ${post.area}`.trim();
    void Linking.openURL(mapSearchUrl(query));
  }

  function openRideGoogleMaps() {
    const origin = hasRideCoordinates(rideForm.originLat, rideForm.originLng)
      ? `${rideForm.originLat},${rideForm.originLng}` : rideForm.origin;
    const destination = hasRideCoordinates(rideForm.destinationLat, rideForm.destinationLng)
      ? `${rideForm.destinationLat},${rideForm.destinationLng}` : rideForm.destination;
    if (!origin || !destination) {
      Alert.alert("Route needed", "Allow location access or enter both route locations.");
      return;
    }
    void Linking.openURL(mapDirectionsUrl(origin, destination));
  }

  function cleanRideRoutePoint(value?: string) {
    const raw = String(value || "").replace(/\s+/g, " ").trim();
    if (!raw || /^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(raw)) return "";
    if (/^current location$/i.test(raw)) return "Current location";
    const cityState = raw.match(/^(.+?,\s*[A-Z]{2})(?:,\s*[^,]+ County)?(?:,\s*United States(?: of America)?)?$/i);
    if (cityState) return cityState[1].trim();
    return raw;
  }

  async function openRiderPickupNavigation(ride: RidePost) {
    const pickup = cleanRideRoutePoint(ride.origin);
    if (!pickup) {
      Alert.alert("Pickup unavailable", "The rider pickup location is still being confirmed.");
      return;
    }
    const coordinateDestination = ride.originLat && ride.originLng ? `${ride.originLat},${ride.originLng}` : "";
    const destination = coordinateDestination || pickup;
    const url = Platform.OS === "ios"
      ? `https://maps.apple.com/?daddr=${encodeURIComponent(destination)}&q=${encodeURIComponent(pickup)}&dirflg=d`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert("Map unavailable", "The rider pickup route could not be opened on this device.");
    }
  }

  async function openRiderDestinationNavigation(ride: RidePost) {
    const dropoff = cleanRideRoutePoint(ride.destination);
    if (!dropoff) {
      Alert.alert("Destination unavailable", "The rider destination is still being confirmed.");
      return;
    }
    const coordinateDestination = ride.destinationLat && ride.destinationLng ? `${ride.destinationLat},${ride.destinationLng}` : "";
    const destination = coordinateDestination || dropoff;
    const url = Platform.OS === "ios"
      ? `https://maps.apple.com/?daddr=${encodeURIComponent(destination)}&q=${encodeURIComponent(dropoff)}&dirflg=d`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert("Map unavailable", "The rider destination route could not be opened on this device.");
    }
  }

  function renderRideOwnerTracker() {
    const ownerTarget = rideOwnerRequestsAfterListing || rideOwnerOpenTarget === "workspace" ? "requests" : rideOwnerOpenTarget;
    const allIncomingRequestRows = rideActivityRows.filter((ride) => {
      if (ride.activityRole !== "DRIVER_NOTIFICATION") return false;
      const status = String(ride.dispatchStatus || ride.status || "PENDING").toUpperCase();
      return ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "NO_SHOW"].includes(status);
    }).slice(0, rideOwnerFocusId ? undefined : 8);
    const incomingRequestRows = allIncomingRequestRows.filter((ride) => {
      if (ride.isExpired) return false;
      const status = String(ride.dispatchStatus || ride.status || "PENDING").toUpperCase();
      return ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN", "ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status);
    });
    const listedRouteRows = rideActivityRows.filter((ride) => (
      ride.activityRole === "MINE"
      && ride.role === "DRIVER"
      && !["DELETED", "COMPLETED"].includes(String(ride.status || "").toUpperCase())
    ));
    const filteredListingRows = rideOwnerStatusFilter === "Listed"
      ? listedRouteRows
      : allIncomingRequestRows.filter((ride) => {
        const status = String(ride.dispatchStatus || ride.status || "PENDING").toUpperCase();
        if (rideOwnerStatusFilter === "Request") return ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status);
        if (rideOwnerStatusFilter === "Accepted") return status === "ACCEPTED";
        if (rideOwnerStatusFilter === "Arriving") return ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(status);
        return status === "COMPLETED";
      });
    const requestRows = ownerTarget === "listings"
      ? filteredListingRows
      : ownerTarget === "requests"
        ? incomingRequestRows
        : incomingRequestRows.length ? incomingRequestRows : listedRouteRows;
    const reviewingListing = ownerTarget === "requests" && listedRouteRows.some(ride => ride.id === rideOwnerFocusId);
    const focusedRequestRows = reviewingListing
      ? incomingRequestRows.filter(ride => ride.matchedRideId === rideOwnerFocusId
        // A listing's request workspace must keep the matched rider visible
        // after acceptance. Previously this was pending-only, so same-day
        // accepted rides vanished from the listing detail even though the
        // activity API returned them.
        && ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(String(ride.dispatchStatus || ride.status || "PENDING").toUpperCase()))
      : rideOwnerFocusId
      ? requestRows.filter((ride) => ride.id === rideOwnerFocusId)
      : requestRows;
    const pendingByGroup = new Map<string, RidePost[]>();
    for (const item of rideActivityRows) {
      if (item.requestGroup && item.activityRole === "DRIVER_NOTIFICATION" && item.dispatchStatus === "PENDING" && !item.isExpired) {
        pendingByGroup.set(item.requestGroup, [...(pendingByGroup.get(item.requestGroup) || []), item]);
      }
    }
    const shownGroups = new Set<string>();
    const visibleRequestRows = focusedRequestRows.filter(item => {
      if (!item.requestGroup || item.dispatchStatus !== "PENDING") return true;
      if (shownGroups.has(item.requestGroup)) return false;
      shownGroups.add(item.requestGroup);
      return true;
    });
    const focusedRide = focusedRequestRows[0];
    const trackerTitle = reviewingListing ? "Pending requests" : rideOwnerFocusId && focusedRide
      ? focusedRide.activityRole === "DRIVER_NOTIFICATION" ? "Carpool request" : "Your carpool ride"
      : ownerTarget === "listings" ? "Your listings" : ownerTarget === "requests" ? "Requests" : "Request tracker";
    return (
      <Modal visible={rideOwnerOpen} onDismiss={finishListingTransition} animationType="slide" onRequestClose={closeRideOwnerTracker}>
        <SafeAreaView style={styles.rideOwnerScreen} edges={["right", "bottom", "left"]}>
          <ScrollView
            contentContainerStyle={[
              styles.rideOwnerContent,
              {
                paddingTop: Math.max(
                  safeAreaInsets.top,
                  Platform.OS === "ios" ? 47 : 32
                ) + 12
              }
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.rideOwnerHeader}>
              <TouchableOpacity style={styles.ridePlannerBack} onPress={closeRideOwnerTracker}>
                <Text style={styles.ridePlannerBackText}>‹</Text>
              </TouchableOpacity>
              <View style={styles.rideOwnerHeaderCopy}>
                <Text style={styles.rideOwnerEyebrow}>{ownerTarget === "requests" ? "Carpool requests" : "Carpool"}</Text>
                <Text style={styles.rideOwnerTitle}>{trackerTitle}</Text>
              </View>
            </View>

            {rideLoadState === "loading" && !visibleRequestRows.length ? (
              <View style={styles.rideOwnerLoadingCard} accessibilityRole="progressbar">
                <ActivityIndicator size="large" color={theme.colors.brand} />
                <Text style={styles.rideOwnerLoadingTitle}>{ownerTarget === "listings"
                  ? (language === "te" ? "మీ లిస్టింగ్‌లు లోడ్ అవుతున్నాయి…" : "Loading your listings…")
                  : (language === "te" ? "మీ అభ్యర్థనలు లోడ్ అవుతున్నాయి…" : "Loading your requests…")}</Text>
              </View>
            ) : rideLoadState === "failed" && !visibleRequestRows.length ? (
              <View style={styles.rideOwnerLoadingCard}>
                <Text style={styles.rideOwnerLoadingTitle}>{language === "te" ? "వివరాలు లోడ్ కాలేదు." : "Couldn’t load your carpool activity."}</Text>
                <TouchableOpacity accessibilityRole="button" onPress={() => { setRideLoadState("loading"); void refreshRideActivity(true); }}>
                  <Text style={styles.rideOwnerLoadingCopy}>{language === "te" ? "మళ్లీ ప్రయత్నించండి" : "Try again"}</Text>
                </TouchableOpacity>
              </View>
            ) : (
            <View style={styles.rideOwnerCard}>
              <View style={styles.rideOwnerSectionHeading}><Image source={appAssets.navActivity} style={styles.rideOwnerSectionIcon} resizeMode="contain" /><Text style={styles.rideOwnerSectionTitle}>{trackerTitle}</Text></View>
              {rideActivityBusy ? <Text style={styles.rideOwnerEmptyText}>Refreshing ride activity...</Text> : null}
              {ownerTarget !== "requests" && !rideOwnerFocusId ? (
                <View style={styles.rideOwnerStatusWrap}>
                  {rideOwnerRequestStates.map((state) => (
                    <TouchableOpacity
                      key={state}
                      style={[styles.rideOwnerStatusPill, rideOwnerStatusFilter === state && styles.rideOwnerStatusPillActive]}
                      onPress={() => setRideOwnerStatusFilter(state)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: rideOwnerStatusFilter === state }}
                      accessibilityLabel={`Show ${state.toLowerCase()} carpool rides`}
                    >
                      <Text style={styles.rideOwnerStatusPillText}>{state}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              {visibleRequestRows.length ? (
                visibleRequestRows.map((ride) => {
                  // A resolved dispatch outcome must win over the listing's
                  // search-expiry flag. Otherwise a completed/cancelled/no-
                  // show trip can be mislabeled as merely "Expired" in Past.
                  const status = String(ride.dispatchStatus || (ride.isExpired ? "EXPIRED" : (ride.activityRole === "DRIVER_NOTIFICATION" ? "PENDING" : "LISTED"))).toUpperCase();
                  const isIncoming = ride.activityRole === "DRIVER_NOTIFICATION";
                  const isRiderTrip = ride.activityRole === "MINE" && ride.role === "RIDER";
                  const driverLocation = isRiderTrip ? driverLocationByRideId[ride.id] : undefined;
                  const canAccept = isIncoming && ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status);
                  const repeatGroup = ride.requestGroup;
                  const repeatRows = repeatGroup && canAccept ? pendingByGroup.get(repeatGroup) : undefined;
                  if (repeatGroup && repeatRows && repeatRows.length > 1) {
                    const days = repeatRows.map(r => ({id:r.id,date:r.pickupDate})).sort((a,b) => a.date.localeCompare(b.date));
                    const updateGroup = async (ids: string[], action: "ACCEPT" | "DECLINE") => {
                      if (rideActivityBusy) return;
                      setRideActivityBusy(true);
                      try {
                        const result = await decideRepeatRides(repeatGroup, ids, action);
                        if (result.failed.length) Alert.alert(language === "te" ? "కొన్ని తేదీలు మారలేదు" : "Some dates could not be updated",
                          days.filter(d => result.failed.includes(d.id)).map(d => d.date).join(", "));
                      } catch {
                        Alert.alert(language === "te" ? "అభ్యర్థనలు మళ్లీ చూడండి" : "Refresh your requests to check the dates");
                      } finally { await refreshRideActivity(true); }
                    };
                    return <View key={repeatGroup} style={styles.rideOwnerRequestCard}>
                      <Text style={styles.rideOwnerRequestTitle}>{ride.ownerName} · {days.length} {language === "te" ? "తేదీలు" : "dates"}</Text>
                      <Text style={styles.rideOwnerRequestRoute}>{cleanRideRoutePoint(ride.origin)} → {cleanRideRoutePoint(ride.destination)} · {ride.pickupTime}</Text>
                      <Text style={styles.rideOwnerRequestFact}>{ride.seats} {language === "te" ? (ride.seats === 1 ? "సీటు" : "సీట్లు") : (ride.seats === 1 ? "seat" : "seats")}</Text>
                      <RepeatDates days={days} initial={days.map(d => d.id)} busy={rideActivityBusy}
                        confirm={language === "te" ? "అంగీకరించండి" : "Accept selected"}
                        submit={ids => void updateGroup(ids,"ACCEPT")} decline={ids => void updateGroup(ids,"DECLINE")} />
                      <TouchableOpacity onPress={() => onRideMessage(ride)}><Text style={styles.rideOwnerActionText}>{t("message")}</Text></TouchableOpacity>
                    </View>;
                  }
                  const canAdvance = isIncoming && (["ACCEPTED", "EN_ROUTE"].includes(status) || (status === "ARRIVED" && ride.dispatchPhase === "DROPOFF"));
                  const nextAction: RideDispatchAction | null = status === "ACCEPTED" ? "EN_ROUTE" : status === "EN_ROUTE" ? (ride.dispatchPhase === "DROPOFF" ? "COMPLETED" : "ARRIVED") : status === "ARRIVED" ? "COMPLETED" : null;
                  const nextLabel = status === "ACCEPTED" ? "Start trip" : status === "EN_ROUTE" ? (ride.dispatchPhase === "DROPOFF" ? "Complete drop-off" : "I've arrived") : status === "ARRIVED" ? "Complete drop-off" : "";
                  const statusLabel = status === "NO_SHOW"
                    ? (isIncoming
                      ? /rider did not arrive|rider no.show/i.test(ride.dispatchCancellationReason || "") ? "Rider didn’t arrive" : "You missed this ride"
                      : "Driver didn’t arrive")
                    : status === "CANCELLED" ? "Cancelled" : status.replace("_", " ");
                  return (
                    <View key={ride.id} style={styles.rideOwnerRequestCard}>
                      <View style={styles.rideOwnerRequestTop}>
                        <Text style={styles.rideOwnerRequestTitle} numberOfLines={2}>{ride.title || ride.typeLabel}</Text>
                        <Text style={[styles.rideOwnerRequestBadge, ride.isExpired && status !== "NO_SHOW" && styles.rideOwnerRequestBadgeExpired]}>
                          {status === "NO_SHOW" || status === "COMPLETED" || status === "CANCELLED" || status === "RIDER_CANCELLED"
                            ? statusLabel
                            : ride.isExpired ? "Expired" : isIncoming || isRiderTrip ? statusLabel : "Listed"}
                        </Text>
                      </View>
                      <Text style={styles.rideOwnerRequestRoute}>{cleanRideRoutePoint(ride.origin)} → {cleanRideRoutePoint(ride.destination)}</Text>
                      <View style={styles.rideOwnerRequestFacts}>
                        <Text style={styles.rideOwnerRequestFact}>{formatRidePickupDropDetail(ride) || "Pickup/drop-off calculating"}</Text>
                        <Text style={styles.rideOwnerRequestFact}>{formatRideTotalDetour(ride)}</Text>
                        <Text style={styles.rideOwnerRequestFact}>{ride.seats} seat{ride.seats === 1 ? "" : "s"}</Text>
                        <Text style={styles.rideOwnerRequestFact}>{ride.pickupDate || "Date open"} · {ride.pickupTime || "Time open"}</Text>
                      </View>
                      {isRiderTrip ? (
                        <View style={styles.rideOwnerLiveLocation}>
                          <Text style={styles.rideOwnerLiveLocationTitle}>● Driver location</Text>
                          <Text style={styles.rideOwnerLiveLocationCopy}>{formatLiveDriverStatus(driverLocation, ride)}</Text>
                        </View>
                      ) : null}
                      {isIncoming && ["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status) ? (
                        <Text style={styles.rideOwnerPickupLabel}>Rider pickup: {cleanRideRoutePoint(ride.origin) || "Location being confirmed"}</Text>
                      ) : null}
                      {isRiderTrip && status === "ARRIVED" && ride.dispatchPhase === "PICKUP" && ride.pickupPin ? (
                        <View style={styles.rideOwnerPinBox}>
                          <Text style={styles.rideOwnerPinLabel}>Pickup PIN</Text>
                          <Text style={styles.rideOwnerPinValue}>{ride.pickupPin}</Text>
                        </View>
                      ) : null}
                      {isIncoming && /Negotiated offer:/i.test(ride.notes || "") ? (
                        <View style={styles.rideOwnerNegotiation}>
                          <Text style={styles.rideOwnerNegotiationTitle}>{(ride.notes || "").match(/Negotiated offer:\s*([^\s.]+)/i)?.[1] || "Offer"} offered</Text>
                          {((ride.notes || "").match(/Rider note:\s*(.+)$/i)?.[1] || "").trim() ? (
                            <Text style={styles.rideOwnerNegotiationNote} numberOfLines={2}>{((ride.notes || "").match(/Rider note:\s*(.+)$/i)?.[1] || "").trim()}</Text>
                          ) : null}
                        </View>
                      ) : null}
                      {isIncoming && ride.riderTrust?.labels?.length ? (
                        <Text style={styles.rideOwnerRequestMeta} numberOfLines={1}>{ride.riderTrust.labels.join(" · ")}</Text>
                      ) : null}
                      <Text style={styles.rideOwnerRequestMeta}>
                        {isIncoming
                          ? ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status)
                            ? `Matched within a ${ride.dispatchNearestRadius || 10} mi route band. Messaging is available now; accept to confirm the seat and unlock the pickup PIN.`
                            : "Message the rider about ETA, pickup notes, route changes, and arrival updates."
                          : isRiderTrip
                            ? status === "ARRIVED"
                              ? "Your driver has arrived at the pickup point. Confirm the pickup PIN before starting the trip."
                              : "Live location refreshes while the driver is en route. The ETA appears only when road routing is available."
                          : ride.isExpired
                            ? "This ride date has passed. It remains visible here as expired."
                            : "Your route is listed. Matching rider requests will appear here with route distance, status, and Chitthi."}
                      </Text>
                      <View style={styles.rideOwnerRequestActionRow}>
                        {canAccept ? (
                          <>
                            <TouchableOpacity style={styles.rideOwnerAcceptButton} onPress={() => updateRideDispatch(ride, "ACCEPT")} disabled={rideActivityBusy}>
                              <Text style={styles.rideOwnerActionText}>✓ Accept</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.rideOwnerDeclineButton} onPress={() => updateRideDispatch(ride, "DECLINE")} disabled={rideActivityBusy}>
                              <Text style={styles.rideOwnerActionText}>× Decline</Text>
                            </TouchableOpacity>
                          </>
                        ) : null}
                        {canAdvance && nextAction ? (
                          <TouchableOpacity style={styles.rideOwnerAcceptButton} onPress={() => updateRideDispatch(ride, nextAction)} disabled={rideActivityBusy}>
                            <Text style={styles.rideOwnerActionText}>{nextLabel}</Text>
                          </TouchableOpacity>
                        ) : null}
                        {isIncoming && status === "ARRIVED" && ride.dispatchPhase === "PICKUP" && riderNoShowEligible(ride) ? (
                          <>
                            <TouchableOpacity style={styles.rideOwnerAcceptButton} onPress={() => { setPickupPinEntry(""); setPickupPinRide(ride); }} disabled={rideActivityBusy}>
                              <Text style={styles.rideOwnerActionText}>Enter pickup PIN</Text>
                            </TouchableOpacity>
                          </>
                        ) : null}
                        {isRiderTrip && ["ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(status) && rideNoShowEligible(ride) ? (
                          <TouchableOpacity
                            style={styles.rideOwnerDeclineButton}
                            onPress={() => Alert.alert(
                              "Driver did not arrive?",
                              "Only report this after waiting at the agreed pickup point. This ends this ride and records the missed pickup.",
                              [
                                { text: "Keep waiting", style: "cancel" },
                                { text: "Report no-show", style: "destructive", onPress: () => void updateRideDispatch(ride, "RIDER_NO_SHOW", { reason: "Driver did not arrive" }) },
                              ],
                            )}
                            disabled={rideActivityBusy}
                          >
                            <Text style={styles.rideOwnerActionText}>Driver did not arrive</Text>
                          </TouchableOpacity>
                        ) : null}
                        {isIncoming && status === "ARRIVED" && ride.dispatchPhase === "PICKUP" ? (
                          <>
                            {pickupPinRide?.id === ride.id ? renderPickupPinForm() : null}
                            <TouchableOpacity style={styles.rideOwnerDeclineButton} onPress={() => riderNoShowEligible(ride)
                              ? updateRideDispatch(ride, "DRIVER_NO_SHOW", { reason: "Rider did not arrive" })
                              : Alert.alert("Not yet", "You can report a rider no-show 10 minutes after marking arrived.")} disabled={rideActivityBusy}>
                              <Text style={styles.rideOwnerActionText}>Rider did not arrive</Text>
                            </TouchableOpacity>
                          </>
                        ) : null}
                        {isRiderTrip && canReviewTrip(ride, Number(data?.user?.id)) && !ride.myRating ? (
                          <TouchableOpacity style={styles.rideOwnerAcceptButton} onPress={() => requestRideFeedback(ride)} disabled={rideActivityBusy}>
                            <Text style={styles.rideOwnerActionText}>★ Rate your ride</Text>
                          </TouchableOpacity>
                        ) : null}
                        {(isIncoming || isRiderTrip) && canCancelPickup(ride) && !(isIncoming && status === "ARRIVED" && ride.dispatchPhase === "PICKUP") ? (
                          <TouchableOpacity style={styles.rideOwnerDeclineButton} onPress={() => askToCancelRide(ride, isRiderTrip)} disabled={rideActivityBusy}>
                            <Text style={styles.rideOwnerActionText}>Cancel ride</Text>
                          </TouchableOpacity>
                        ) : null}
                        {(isIncoming || isRiderTrip) && ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED"].includes(status) ? (
                          <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => reportRideIssue(ride)}>
                            <Text style={styles.rideOwnerChatText}>Report issue</Text>
                          </TouchableOpacity>
                        ) : null}
                        {isIncoming && status === "EN_ROUTE" ? (
                          <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => void openRiderPickupNavigation(ride)}>
                            <Text style={styles.rideOwnerChatText}>Navigate pickup</Text>
                          </TouchableOpacity>
                        ) : null}
                        {isIncoming && status === "ACCEPTED" ? (
                          <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => void openRiderPickupNavigation(ride)}>
                            <Text style={styles.rideOwnerChatText}>Open pickup map</Text>
                          </TouchableOpacity>
                        ) : null}
                        {isIncoming && ["ARRIVED", "IN_PROGRESS"].includes(status) ? (
                          <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => void openRiderDestinationNavigation(ride)}>
                            <Text style={styles.rideOwnerChatText}>Navigate destination</Text>
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => onRideMessage(ride)}>
                          <Text style={styles.rideOwnerChatText}>{sentRideIds.includes(ride.id) ? "✓ Sent" : "Message"}</Text>
                        </TouchableOpacity>
                        {!isIncoming ? (
                          <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => void shareCarpoolListing(ride)} accessibilityRole="button" accessibilityLabel={`Share carpool ${compactRideRoute(ride.origin, ride.destination)}`}>
                            <Text style={styles.rideOwnerChatText}>↗ Share</Text>
                          </TouchableOpacity>
                        ) : null}
                        {ownerTarget === "listings" && !ride.isExpired && status === "LISTED" && !rideActivityRows.some(item => item.matchedRideId === ride.id && ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(item.dispatchStatus || "")) ? (
                          <View style={styles.rideOwnerRequestActionRow}>
                            <TouchableOpacity style={styles.rideOwnerChatButton} onPress={() => editListedRide(ride)} disabled={rideActivityBusy} accessibilityRole="button" accessibilityLabel={`Edit ride listing ${compactRideRoute(ride.origin, ride.destination)}`}>
                              <Text style={styles.rideOwnerChatText}>Edit listing</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.rideOwnerDeclineButton} onPress={() => confirmRideListingDeletion(ride)} disabled={rideActivityBusy} accessibilityRole="button" accessibilityLabel={`Delete ride listing ${compactRideRoute(ride.origin, ride.destination)}`}>
                              <Text style={styles.rideOwnerActionText}>Delete listing</Text>
                            </TouchableOpacity>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              ) : (
                <View style={styles.rideOwnerEmpty}>
                  <Text style={styles.rideOwnerEmptyTitle}>{ownerTarget === "listings" ? "No listed routes yet." : ownerTarget === "requests" ? "No rider requests yet." : "No ride activity yet."}</Text>
                  <Text style={styles.rideOwnerEmptyText}>
                    {rideOwnerFocusId ? "Go back to see your current activity." : ownerTarget === "listings"
                      ? "List a ride to publish a route and available seats."
                      : ownerTarget === "requests"
                        ? "New matching rider requests will appear here with route fit, status, and Chitthi."
                        : "List a route first. When riders match or request your seats, this tracker shows route details, status, and Chitthi."}
                  </Text>
                </View>
              )}
              {rideActivityHasMore && !rideOwnerFocusId ? (
                <TouchableOpacity
                  style={styles.rideOwnerChatButton}
                  onPress={() => void loadOlderRideActivity()}
                  disabled={rideActivityPageBusy}
                  accessibilityRole="button"
                >
                  <Text style={styles.rideOwnerChatText}>{rideActivityPageBusy ? "Loading older activity…" : "Load older activity"}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    );
  }

  function renderPickupPinForm() {
    return (
          <View style={styles.pickupPinCard}>
            <Text style={styles.pickupPinTitle}>Confirm pickup</Text>
            <Text style={styles.pickupPinCopy}>Ask the rider for their four-digit pickup PIN. This starts the ride for both of you.</Text>
            <TextInput
              value={pickupPinEntry}
              onChangeText={(value) => setPickupPinEntry(value.replace(/\D/g, "").slice(0, 4))}
              placeholder="Enter 4-digit PIN"
              placeholderTextColor={theme.colors.muted}
              keyboardType="number-pad"
              autoFocus
              maxLength={4}
              style={styles.pickupPinInput}
            />
            <View style={styles.pickupPinActions}>
              <TouchableOpacity style={styles.pickupPinCancel} onPress={() => setPickupPinRide(null)}>
                <Text style={styles.pickupPinCancelText}>Not now</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pickupPinConfirm, pickupPinEntry.length !== 4 && styles.pickupPinConfirmDisabled]}
                disabled={pickupPinEntry.length !== 4 || rideActivityBusy}
                onPress={() => {
                  const ride = pickupPinRide;
                  setPickupPinRide(null);
                  if (ride) void updateRideDispatch(ride, "START_RIDE", { pickupPin: pickupPinEntry });
                }}
              >
                <Text style={styles.pickupPinConfirmText}>Start ride</Text>
              </TouchableOpacity>
            </View>
          </View>
    );
  }

  function updateRentalListingDraft<K extends keyof RentalCarListingInput>(key: K, value: RentalCarListingInput[K]) {
    setRentalListingDraft((current) => ({ ...current, [key]: value }));
  }

  async function openRentalOwnerForm() {
    if (!data?.user) {
      Alert.alert("Login required", "Please login before listing a rental car.");
      return;
    }
    setRentalOwnerOpen(true);
    setRentalOwnerBusy(true);
    try {
      const ownerCars = await getMyRentalCarListings();
      setRentalOwnerCars(ownerCars);
    } catch {
      setRentalOwnerCars([]);
    } finally {
      setRentalOwnerBusy(false);
    }
  }

  function closeRentalOwnerForm() {
    setRentalOwnerOpen(false);
  }

  async function submitRentalListing() {
    if (!data?.user) {
      Alert.alert("Login required", "Please login before listing a rental car.");
      return;
    }
    const missing = [
      !rentalListingDraft.name?.trim() && !(`${rentalListingDraft.brand || ""} ${rentalListingDraft.model || ""}`.trim()) ? "vehicle name" : "",
      !rentalListingDraft.dailyPrice?.trim() ? "daily price" : "",
      !rentalListingDraft.location?.trim() ? "pickup location" : "",
      !rentalListingDraft.licensePlate?.trim() ? "license plate" : "",
      !rentalListingDraft.availableFrom?.trim() ? "available from date" : ""
    ].filter(Boolean);
    if (missing.length) {
      Alert.alert("More details needed", `Add ${missing.join(", ")} before submitting for review.`);
      return;
    }
    setRentalOwnerBusy(true);
    try {
      const payload = await listRentalCar({
        ...rentalListingDraft,
        name: rentalListingDraft.name?.trim() || `${rentalListingDraft.brand || ""} ${rentalListingDraft.model || ""}`.trim(),
        dailyPrice: String(rentalListingDraft.dailyPrice || "").replace(/[^0-9.]/g, "")
      });
      if (payload.car) {
        setRentalOwnerCars((current) => [payload.car, ...current.filter((car) => car.id !== payload.car.id)]);
        setRentalCars((current) => [payload.car, ...current.filter((car) => car.id !== payload.car.id)]);
        setRentalSearched(true);
      }
      setRentalListingDraft(initialRentalListingDraft);
      Alert.alert("Car submitted", payload.message || "Your rental car listing was submitted for review.");
    } catch (error) {
      Alert.alert("Could not list car", error instanceof Error ? error.message : "Try again.");
    } finally {
      setRentalOwnerBusy(false);
    }
  }

  function renderRentalOwnerModal() {
    const categoryOptions = ["Sedan", "SUV", "Minivan", "Compact"];
    const fuelOptions = ["Gas", "Hybrid", "Electric"];
    return (
      <Modal visible={rentalOwnerOpen} animationType="slide" presentationStyle="fullScreen" onRequestClose={closeRentalOwnerForm}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.rentalOwnerScreen}>
          <ScrollView contentContainerStyle={styles.rentalOwnerContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.rentalOwnerHeader}>
              <TouchableOpacity style={styles.ridePlannerBack} onPress={closeRentalOwnerForm}>
                <Text style={styles.ridePlannerBackText}>‹</Text>
              </TouchableOpacity>
              <View style={styles.rentalOwnerHeaderCopy}>
                <Text style={styles.rideOwnerEyebrow}>Car owner</Text>
                <Text style={styles.rideOwnerTitle}>List your car</Text>
              </View>
            </View>

            <View style={styles.rentalOwnerHero}>
              <Image source={appAssets.carFallback} style={styles.rentalOwnerHeroIcon} resizeMode="contain" />
              <View style={styles.rideOwnerHeroCopy}>
                <Text style={styles.rideOwnerHeroTitle}>Submit vehicle, docs, availability, and pickup details.</Text>
                <Text style={styles.rideOwnerHeroText}>
                  FairFares reviews owner listings before they appear in rental search. Keep pickup notes and document readiness clear.
                </Text>
              </View>
            </View>

            {rentalOwnerCars.length ? (
              <View style={styles.rentalOwnerCard}>
                <Text style={styles.rideOwnerSectionTitle}>Your rental cars</Text>
                {rentalOwnerCars.slice(0, 4).map((car) => (
                  <View key={car.id} style={styles.rentalOwnerSavedCar}>
                    <Text style={styles.rentalOwnerSavedTitle} numberOfLines={1}>{car.name}</Text>
                    <Text style={styles.rentalOwnerSavedMeta}>{car.location || "Pickup location open"} · ${Number(car.daily_price || 0).toFixed(2)}/day</Text>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.rentalOwnerCard}>
              <Text style={styles.rideOwnerSectionTitle}>Vehicle details</Text>
              <TextInput
                style={styles.rideOwnerInput}
                placeholder="Listing title, e.g. Nissan Versa near DEN"
                placeholderTextColor={theme.colors.muted}
                value={rentalListingDraft.name || ""}
                onChangeText={(value) => updateRentalListingDraft("name", value)}
              />
              <View style={styles.rideOwnerInputRow}>
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Brand"
                  placeholderTextColor={theme.colors.muted}
                  value={rentalListingDraft.brand || ""}
                  onChangeText={(value) => updateRentalListingDraft("brand", value)}
                />
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Model"
                  placeholderTextColor={theme.colors.muted}
                  value={rentalListingDraft.model || ""}
                  onChangeText={(value) => updateRentalListingDraft("model", value)}
                />
              </View>
              <View style={styles.rideOwnerInputRow}>
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Year"
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="number-pad"
                  value={rentalListingDraft.year || ""}
                  onChangeText={(value) => updateRentalListingDraft("year", value)}
                />
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Color"
                  placeholderTextColor={theme.colors.muted}
                  value={rentalListingDraft.color || ""}
                  onChangeText={(value) => updateRentalListingDraft("color", value)}
                />
              </View>
              <Text style={styles.rideOwnerFieldLabel}>Category</Text>
              <View style={styles.rideOwnerStatusWrap}>
                {categoryOptions.map((category) => (
                  <TouchableOpacity
                    key={category}
                    style={[styles.rideOwnerStatusPill, rentalListingDraft.category === category && styles.rideOwnerStatusPillActive]}
                    onPress={() => updateRentalListingDraft("category", category)}
                  >
                    <Text style={styles.rideOwnerStatusPillText}>{category}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.rideOwnerFieldLabel}>Fuel type</Text>
              <View style={styles.rideOwnerStatusWrap}>
                {fuelOptions.map((fuel) => (
                  <TouchableOpacity
                    key={fuel}
                    style={[styles.rideOwnerStatusPill, rentalListingDraft.fuelType === fuel && styles.rideOwnerStatusPillActive]}
                    onPress={() => updateRentalListingDraft("fuelType", fuel)}
                  >
                    <Text style={styles.rideOwnerStatusPillText}>{fuel}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.rideOwnerInputRow}>
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Seats"
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="number-pad"
                  value={rentalListingDraft.seats || ""}
                  onChangeText={(value) => updateRentalListingDraft("seats", value)}
                />
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Bags"
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="number-pad"
                  value={rentalListingDraft.bags || ""}
                  onChangeText={(value) => updateRentalListingDraft("bags", value)}
                />
              </View>
              <View style={styles.rideOwnerInputRow}>
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Doors"
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="number-pad"
                  value={rentalListingDraft.doors || ""}
                  onChangeText={(value) => updateRentalListingDraft("doors", value)}
                />
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Transmission"
                  placeholderTextColor={theme.colors.muted}
                  value={rentalListingDraft.transmission || ""}
                  onChangeText={(value) => updateRentalListingDraft("transmission", value)}
                />
              </View>
            </View>

            <View style={styles.rentalOwnerCard}>
              <Text style={styles.rideOwnerSectionTitle}>Availability and pricing</Text>
              <TextInput
                style={styles.rideOwnerInput}
                placeholder="Pickup location, e.g. DEN or 1665 Logan St Denver"
                placeholderTextColor={theme.colors.muted}
                value={rentalListingDraft.location || ""}
                onChangeText={(value) => updateRentalListingDraft("location", value)}
              />
              <View style={styles.rideOwnerInputRow}>
                <DateTimeField
                  style={styles.rideOwnerHalfInput}
                  label="Available from"
                  mode="date"
                  minimumDate={todayIsoDate()}
                  value={rentalListingDraft.availableFrom || ""}
                  onChange={(value) => updateRentalListingDraft("availableFrom", value)}
                />
                <DateTimeField
                  style={styles.rideOwnerHalfInput}
                  label="Available to"
                  mode="date"
                  minimumDate={rentalListingDraft.availableFrom || todayIsoDate()}
                  value={rentalListingDraft.availableTo || ""}
                  onChange={(value) => updateRentalListingDraft("availableTo", value)}
                />
              </View>
              <View style={styles.rideOwnerInputRow}>
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="Daily price"
                  placeholderTextColor={theme.colors.muted}
                  keyboardType="decimal-pad"
                  value={rentalListingDraft.dailyPrice}
                  onChangeText={(value) => updateRentalListingDraft("dailyPrice", value)}
                />
                <TextInput
                  style={[styles.rideOwnerInput, styles.rideOwnerHalfInput]}
                  placeholder="License plate"
                  placeholderTextColor={theme.colors.muted}
                  autoCapitalize="characters"
                  value={rentalListingDraft.licensePlate || ""}
                  onChangeText={(value) => updateRentalListingDraft("licensePlate", value)}
                />
              </View>
              <TextInput
                style={styles.rideOwnerInput}
                placeholder="Features, e.g. airport pickup, child seat, snow tires"
                placeholderTextColor={theme.colors.muted}
                value={rentalListingDraft.features || ""}
                onChangeText={(value) => updateRentalListingDraft("features", value)}
              />
              <TextInput
                style={[styles.rideOwnerInput, styles.rentalOwnerNotes]}
                placeholder="Documents, insurance, pickup instructions, restrictions, and owner notes"
                placeholderTextColor={theme.colors.muted}
                value={rentalListingDraft.notes || ""}
                onChangeText={(value) => updateRentalListingDraft("notes", value)}
                multiline
              />
              <TouchableOpacity style={styles.rentalOwnerSubmit} onPress={submitRentalListing} disabled={rentalOwnerBusy}>
                <Text style={styles.rentalOwnerSubmitText}>{rentalOwnerBusy ? "Submitting..." : "Submit car for review"}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    );
  }

  function updateRentalSearch(key: keyof RentalSearchInput, value: string | boolean) {
    setRentalSearch((current) => {
      const next = { ...current, [key]: value };
      if (key === "pickupLocation" && !current.returnLocation) {
        next.returnLocation = String(value);
      }
      if (key === "pickupDate" && typeof value === "string" && current.returnDate <= value) {
        next.returnDate = addDays(value, 1);
      }
      if ((key === "pickupDate" || key === "pickupTime") && next.pickupDate === todayIsoDate()) {
        const minimum = firstAllowedPickupTime(next.pickupDate);
        if (timeTextToMinutes(String(next.pickupTime)) < timeTextToMinutes(minimum)) {
          next.pickupTime = minimum;
        }
      }
      if (key === "returnDate" && typeof value === "string" && value <= current.pickupDate) {
        next.returnDate = addDays(current.pickupDate, 1);
      }
      return next;
    });
  }

  async function searchRentalCars() {
    const today = todayIsoDate();
    if (!rentalSearch.pickupDate || rentalSearch.pickupDate < today) {
      const pickupDate = today;
      const returnDate = rentalSearch.returnDate > pickupDate ? rentalSearch.returnDate : addDays(pickupDate, 1);
      setRentalSearch((current) => ({
        ...current,
        pickupDate,
        returnDate,
        pickupTime: firstAllowedPickupTime(pickupDate)
      }));
      Alert.alert("Choose a current pickup date", "Past rental dates are unavailable. Select today or a future date.");
      return;
    }
    if (!rentalSearch.returnDate || rentalSearch.returnDate <= rentalSearch.pickupDate) {
      setRentalSearch((current) => ({ ...current, returnDate: addDays(current.pickupDate, 1) }));
      Alert.alert("Choose a valid return date", "Return must be at least one day after pickup.");
      return;
    }
    if (rentalSearch.pickupDate === today && timeTextToMinutes(rentalSearch.pickupTime) < timeTextToMinutes(firstAllowedPickupTime(today))) {
      setRentalSearch((current) => ({ ...current, pickupTime: firstAllowedPickupTime(today) }));
      Alert.alert("Choose a current pickup time", `Today's earliest available pickup is ${firstAllowedPickupTime(today)}.`);
      return;
    }
    setRentalBusy(true);
    try {
      const nextCars = await getCars(rentalSearch.pickupLocation, "", rentalSearch);
      void trackProductEvent("rental_search", { resultCount: nextCars.length, source: "rental_search" });
      setRentalCars(nextCars);
      setRentalSearched(true);
      setSelectedRentalCar(null);
      setRentalQuote(null);
    } catch (error) {
      Alert.alert("Rental search failed", error instanceof Error ? error.message : "Could not search rental cars.");
    } finally {
      setRentalBusy(false);
    }
  }

  async function reviewRentalCar(car: Car) {
    void trackProductEvent("rental_car_view", { carId: car.id, source: "rental_results" });
    setSelectedRentalCar(car);
    setRentalBusy(true);
    try {
      const nextQuote = await quoteRentalCar(Number(car.id), rentalSearch);
      setRentalQuote(nextQuote);
    } catch (error) {
      setRentalQuote(null);
      Alert.alert("Quote failed", error instanceof Error ? error.message : "Could not quote this rental.");
    } finally {
      setRentalBusy(false);
    }
  }

  function selectRentalPickerValue(value: string) {
    if (!rentalPicker) return;
    updateRentalSearch(rentalPicker, value);
    setRentalPicker(null);
  }

  function renderPickerModal() {
    const isDatePicker = rentalPicker === "pickupDate" || rentalPicker === "returnDate";
    const isTimePicker = rentalPicker === "pickupTime" || rentalPicker === "returnTime";
    const isLocationPicker = rentalPicker === "pickupLocation" || rentalPicker === "returnLocation";
    const title =
      rentalPicker === "pickupLocation" ? "Pickup location" :
      rentalPicker === "returnLocation" ? "Return location" :
      rentalPicker === "pickupDate" ? "Pick-up date" :
      rentalPicker === "returnDate" ? "Return date" :
      rentalPicker === "pickupTime" ? "Pick-up time" :
      rentalPicker === "returnTime" ? "Return time" :
      rentalPicker === "renterAge" ? "Renter age" : "";
    const values = isLocationPicker ? rentalLocationOptions : isDatePicker ? calendarDates : isTimePicker ? timeOptions : renterAgeOptions;
    const activeValue = rentalPicker ? String(rentalSearch[rentalPicker] || "") : "";

    return (
      <Modal visible={Boolean(rentalPicker)} transparent animationType="fade" onRequestClose={() => setRentalPicker(null)}>
        <View style={styles.pickerBackdrop}>
          <View style={[styles.pickerCard, isLight && styles.pickerCardLight]}>
            <View style={styles.pickerHeader}>
              <Text style={[styles.pickerTitle, isLight && styles.pickerTitleLight]}>{title}</Text>
              <TouchableOpacity style={[styles.pickerClose, isLight && styles.pickerCloseLight]} onPress={() => setRentalPicker(null)}>
                <Text style={[styles.pickerCloseText, isLight && styles.pickerCloseTextLight]}>×</Text>
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={isDatePicker ? styles.calendarGrid : styles.pickerList}>
              {values.map((value) => {
                const disabled = rentalPicker === "returnDate" && value <= rentalSearch.pickupDate;
                const timeDisabled = rentalPicker === "pickupTime"
                  && rentalSearch.pickupDate === todayIsoDate()
                  && timeTextToMinutes(value) < timeTextToMinutes(minimumPickupTimeToday());
                const selected = isLocationPicker
                  ? value.toLowerCase().replace(/[^a-z0-9]/g, "") === activeValue.toLowerCase().replace(/[^a-z0-9]/g, "")
                  : value === activeValue;
                return (
                  <TouchableOpacity
                    key={value}
                    disabled={disabled || timeDisabled}
                    style={[
                      isDatePicker ? styles.calendarCell : styles.pickerOption,
                      isLight && (isDatePicker ? styles.calendarCellLight : styles.pickerOptionLight),
                      selected && styles.pickerOptionActive,
                      (disabled || timeDisabled) && styles.pickerOptionDisabled
                    ]}
                    onPress={() => selectRentalPickerValue(value)}
                  >
                    <Text style={[styles.pickerOptionText, isLight && styles.pickerOptionTextLight, selected && styles.pickerOptionTextActive, (disabled || timeDisabled) && styles.pickerOptionTextDisabled]}>
                      {isDatePicker ? formatDateLabel(value) : value}
                    </Text>
                    {isDatePicker ? <Text style={styles.calendarDateText}>{value.slice(5)}</Text> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  }

  function renderRentalCarsOnly() {
    return (
      <>
        <View style={[styles.carRateNote, isLight && styles.carRateNoteLight]}>
          <Text style={[styles.carRateNoteTitle, { color: isLight ? "#B91C1C" : "#FF7474" }]}>{t("rentalIndiaNotice")}</Text>
        </View>
        <RentalPromoCarousel onPress={searchRentalCars} />
        <View style={[styles.carSearchPanel, isLight && styles.carSearchPanelLight]}>
          <Text style={styles.carSearchTitle}>Search rental cars</Text>
          <Text style={styles.carFieldLabel}>Pickup location</Text>
          <TouchableOpacity style={[styles.carSelectInput, isLight && styles.carInputLight]} onPress={() => setRentalPicker("pickupLocation")}>
            <Text style={styles.carSelectValue} numberOfLines={2}>{rentalSearch.pickupLocation || "Select pickup location"}</Text>
          </TouchableOpacity>
          <Text style={styles.carFieldLabel}>Return location</Text>
          <TouchableOpacity style={[styles.carSelectInput, isLight && styles.carInputLight]} onPress={() => setRentalPicker("returnLocation")}>
            <Text style={styles.carSelectValue} numberOfLines={2}>{rentalSearch.returnLocation || "Select return location"}</Text>
          </TouchableOpacity>
          <View style={styles.carTwoCol}>
            <DateTimeField style={styles.carTwoColField} label="Pickup date" value={rentalSearch.pickupDate} mode="date" minimumDate={todayIsoDate()} onChange={(value) => updateRentalSearch("pickupDate", value)} />
            <DateTimeField style={styles.carTwoColField} label="Return date" value={rentalSearch.returnDate} mode="date" minimumDate={addDays(rentalSearch.pickupDate, 1)} onChange={(value) => updateRentalSearch("returnDate", value)} />
          </View>
          <View style={styles.carTwoCol}>
            <DateTimeField style={styles.carTwoColField} label="Pickup time" value={rentalSearch.pickupTime} mode="time" onChange={(value) => updateRentalSearch("pickupTime", value)} />
            <DateTimeField style={styles.carTwoColField} label="Return time" value={rentalSearch.returnTime} mode="time" onChange={(value) => updateRentalSearch("returnTime", value)} />
          </View>
          <View style={styles.carTwoCol}>
            <View style={styles.carTwoColField}>
              <Text style={styles.carFieldLabel}>Renter age</Text>
              <TouchableOpacity style={[styles.carSelectInput, isLight && styles.carInputLight]} onPress={() => setRentalPicker("renterAge")}>
                <Text style={styles.carSelectValue}>{rentalSearch.renterAge || "25+"}</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.carTwoColField}>
              <Text style={styles.carFieldLabel}>Rental length</Text>
              <View style={[styles.carEstimateBox, isLight && styles.carInputLight]}>
                <Text style={styles.carEstimateValue}>{rentalLengthText(rentalDayCount)}</Text>
                <Text style={styles.carEstimateMeta}>{rentalTier.label}</Text>
              </View>
            </View>
          </View>
          <View style={[styles.carRateNote, isLight && styles.carRateNoteLight]}>
            <Text style={styles.carRateNoteTitle}>{rentalTier.label}</Text>
            <Text style={styles.carRateNoteText}>
              {rentalTier.rate > 0
                ? `${Math.round(rentalTier.rate * 100)}% duration savings are reflected in the displayed effective daily rate.`
                : "The displayed daily rate is the published vehicle rate. Weekly starts at 7 days; monthly starts at 30 days."}
            </Text>
          </View>
          <Text style={styles.carFieldLabel}>Promo / referral / student code</Text>
          <TextInput
            value={rentalSearch.discountCode}
            onChangeText={(text) => updateRentalSearch("discountCode", text.toUpperCase())}
            placeholder="Enter promo, referral, or student code"
            placeholderTextColor={theme.colors.muted}
            style={[styles.carSearchInput, isLight && styles.carSearchInputLight]}
            autoCapitalize="characters"
          />
          <TouchableOpacity style={styles.carSearchButton} onPress={searchRentalCars} disabled={rentalBusy}>
            <Text style={styles.carSearchButtonText}>{rentalBusy ? "Searching..." : "Search cars"}</Text>
          </TouchableOpacity>
        </View>
        {rentalRows.length ? (
          <View style={styles.carList} onLayout={(event) => setRentalResultsY(event.nativeEvent.layout.y)}>
            <Modal visible={Boolean(rentalQuote)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setRentalQuote(null)}>
              <View style={[styles.checkoutScreen, isLight && styles.checkoutScreenLight]}>
                <ScrollView contentContainerStyle={styles.checkoutContent} showsVerticalScrollIndicator={false}>
                  <View style={styles.checkoutHeader}>
                    <View>
                      <Text style={styles.reviewEyebrow}>Checkout</Text>
                      <Text style={styles.reviewTitle}>Finalize trip</Text>
                    </View>
                    <TouchableOpacity style={[styles.checkoutClose, isLight && styles.checkoutCloseLight]} onPress={() => setRentalQuote(null)}>
                      <Text style={styles.checkoutCloseText}>X</Text>
                    </TouchableOpacity>
                  </View>
            {rentalQuote ? (
              <View style={[styles.rentalReviewPanel, isLight && styles.rentalReviewPanelLight]}>
                <Text style={styles.reviewCarTitle}>{rentalQuote.booking.carName || selectedRentalCar?.name}</Text>
                <Text style={[styles.reviewMeta, isLight && styles.reviewMetaLight]}>{rentalQuote.booking.pickupLocation}</Text>
                <Text style={[styles.reviewMeta, isLight && styles.reviewMetaLight]}>{rentalQuote.booking.pickupDate} {rentalQuote.booking.pickupTime} to {rentalQuote.booking.returnDate} {rentalQuote.booking.returnTime}</Text>
                <View style={[styles.reviewInfoCard, isLight && styles.reviewInfoCardLight]}>
                  <Text style={styles.reviewInfoTitle}>Your information</Text>
                  <TextInput value={rentalCheckoutInfo.firstName} onChangeText={(text) => setRentalCheckoutInfo((current) => ({ ...current, firstName: text }))} placeholder="First name" placeholderTextColor={theme.colors.muted} style={[styles.reviewInput, isLight && styles.reviewInputLight]} />
                  <TextInput value={rentalCheckoutInfo.lastName} onChangeText={(text) => setRentalCheckoutInfo((current) => ({ ...current, lastName: text }))} placeholder="Last name" placeholderTextColor={theme.colors.muted} style={[styles.reviewInput, isLight && styles.reviewInputLight]} />
                  <TextInput value={rentalCheckoutInfo.email} onChangeText={(text) => setRentalCheckoutInfo((current) => ({ ...current, email: text }))} placeholder="Email address" placeholderTextColor={theme.colors.muted} style={[styles.reviewInput, isLight && styles.reviewInputLight]} autoCapitalize="none" />
                  <TextInput value={rentalCheckoutInfo.phone} onChangeText={(text) => setRentalCheckoutInfo((current) => ({ ...current, phone: text }))} placeholder="Mobile number" placeholderTextColor={theme.colors.muted} style={[styles.reviewInput, isLight && styles.reviewInputLight]} keyboardType="phone-pad" />
                  <Text style={[styles.reviewPolicy, isLight && styles.reviewPolicyLight]}>Used for booking confirmation, pickup coordination, and rental updates.</Text>
                </View>
                <View style={styles.reviewGrid}>
                  <Text style={[styles.reviewItem, isLight && styles.reviewItemLight]}>Trip: {rentalQuote.booking.days} days</Text>
                  <Text style={[styles.reviewItem, isLight && styles.reviewItemLight]}>Published rate: {dollars(rentalQuote.breakdown.daily)}/day</Text>
                  <Text style={[styles.reviewItem, isLight && styles.reviewItemLight]}>Rental: {dollars(rentalQuote.breakdown.base)}</Text>
                  <Text style={[styles.reviewItem, isLight && styles.reviewItemLight]}>Taxes/fees: {dollars(rentalQuote.breakdown.taxFeeAmount)}</Text>
                </View>
                {rentalQuote.breakdown.durationDiscountAmount > 0 ? (
                  <Text style={[styles.reviewPolicy, isLight && styles.reviewPolicyLight]}>
                    {rentalQuote.breakdown.durationDiscountLabel}: {dollars(rentalQuote.breakdown.effectiveDaily)}/day after {dollars(rentalQuote.breakdown.durationDiscountAmount)} savings.
                  </Text>
                ) : null}
                <Text style={styles.reviewTotal}>Total {dollars(rentalQuote.breakdown.total)}</Text>
                {rentalQuote.breakdown.savings > 0 ? <Text style={styles.reviewSavings}>You save {dollars(rentalQuote.breakdown.savings)} vs standard rental pricing.</Text> : null}
                <View style={styles.reviewActions}>
                  <TouchableOpacity style={styles.reviewHoldButton} onPress={() => selectedRentalCar && onBookCar(selectedRentalCar, rentalSearch, "hold")}>
                    <Text style={styles.reviewHoldText}>Pay 10% hold</Text>
                    <Text style={styles.reviewHoldMeta}>{dollars(rentalQuote.breakdown.holdAmount)} due now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.reviewFullButton} onPress={() => selectedRentalCar && onBookCar(selectedRentalCar, rentalSearch, "full")}>
                    <Text style={styles.reviewFullText}>Pay in full</Text>
                    <Text style={styles.reviewFullMeta}>{dollars(rentalQuote.breakdown.fullPaymentTotal)} today</Text>
                  </TouchableOpacity>
                </View>
                <Text style={[styles.reviewPolicy, isLight && styles.reviewPolicyLight]}>Deposit: {dollars(rentalQuote.policy.securityDepositAmount)} refundable authorization at pickup.</Text>
                <Text style={[styles.reviewPolicy, isLight && styles.reviewPolicyLight]}>{rentalQuote.policy.cancellation.cutoff_copy}</Text>
              </View>
            ) : null}
                </ScrollView>
              </View>
            </Modal>
            {rentalRows.map((car) => {
              const image = absoluteAssetUrl(car.image_url);
              const carDailyPrice = Number(car.daily_price || 0);
              const isLowestDailyRate = lowestRentalDailyPrice !== null && carDailyPrice === lowestRentalDailyPrice;
              const rate = displayedRentalRate(car.daily_price, rentalDayCount);
              return (
                <TouchableOpacity
                  key={car.id}
                  style={[styles.carMiniCard, isLight && styles.carMiniCardLight, isLowestDailyRate && styles.carMiniCardLowest, selectedRentalCar?.id === car.id && styles.carMiniCardActive]}
                  onPress={() => reviewRentalCar(car)}
                  accessibilityLabel={`${car.name}. ${isLowestDailyRate ? "Lowest daily rental rate. " : ""}${rate.tier.rate ? `${rate.tier.label}: ${dollars(rate.effective)} per day, reduced from ${dollars(rate.daily)} per day.` : `${dollars(rate.daily)} per day.`}`}
                >
                  <RentalCarImage uri={image} name={car.name} />
                  <View style={styles.carMiniBody}>
                    {isLowestDailyRate ? <Text style={styles.carMiniLowestLabel}>Lowest car rental</Text> : null}
                    <Text style={styles.carMiniTitle}>{car.name}</Text>
                    <Text style={styles.carMiniMeta}>{car.location || "Denver pickup"}</Text>
                    {rate.tier.rate ? <>
                      <View style={styles.carMiniRateLead}>
                        <Text style={styles.carMiniRateTier}>{rate.tier.label} applied</Text>
                        <Text style={styles.carMiniPrice}>{dollars(rate.effective)}/day</Text>
                      </View>
                      <Text style={styles.carMiniBasePrice}>Standard daily: <Text style={styles.carMiniStruckPrice}>{dollars(rate.daily)}/day</Text></Text>
                    </> : <Text style={styles.carMiniPrice}>{dollars(rate.daily)}/day</Text>}
                    {durationSavingsText(car.daily_price, rentalDayCount) ? (
                      <Text style={styles.carMiniSavings}>{durationSavingsText(car.daily_price, rentalDayCount)}</Text>
                    ) : null}
                    <Text style={styles.carMiniAction}>Review trip</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
      </>
    );
  }

  function updateRideForm<K extends keyof RideInput>(key: K, value: RideInput[K]) {
    if (key === "origin") {
      // A pending GPS lookup must not overwrite an address the member has
      // started typing or selected from the place results.
      pickupRevision.current += 1;
      pickupEditorInFlight.current = null;
      cancelPickupDetection();
      selectedRideLabelsRef.current.origin = "";
    }
    if (key === "destination") {
      selectedRideLabelsRef.current.destination = "";
    }
    setRideForm((current) => {
      const next = { ...current, [key]: value };
      if (key === "origin") {
        next.privatePoints = (current.privatePoints ?? 0) | 1;
        next.originLat = null;
        next.originLng = null;
      }
      if (key === "destination") {
        next.privatePoints = (current.privatePoints ?? 0) | 2;
        next.destinationLat = null;
        next.destinationLng = null;
      }
      return next;
    });
  }

  function toggleRideDay(day: string) {
    setRideForm((current) => ({
      ...current,
      daysOfWeek: current.daysOfWeek.includes(day)
        ? current.daysOfWeek.filter((item) => item !== day)
        : [...current.daysOfWeek, day]
    }));
  }

  function resetRideChoice() {
    setRepeatSelection(null);
    setSelectedRideChoice("");
    setSavedUnmatchedRideId("");
    setRideRequestStatus("");
  }

  async function changeRideDate(date: string) {
    if (rideBusy || loadingRideDate || date === rideForm.pickupDate) return;
    const editor = rideEditorRequestRef.current;
    setLoadingRideDate(date);
    try {
      const rides = await getRides(rideForm.city, rideForm.origin, rideForm.destination, "CARPOOL_OFFER", {
        originLat: rideForm.originLat, originLng: rideForm.originLng,
        destinationLat: rideForm.destinationLat, destinationLng: rideForm.destinationLng,
        pickupDate: date
      });
      if (editor !== rideEditorRequestRef.current) return;
      const schedule = rideTimeFlexible || ridePickupIsInPast(date, rideForm.pickupTime)
        ? flexibleRideSchedule(date) : { pickupDate: date, startDate: date };
      setRideForm(current => ({ ...current, ...schedule }));
      setRideRows(rides);
      resetRideChoice();
    } catch (error) {
      if (editor === rideEditorRequestRef.current) Alert.alert(language === "te" ? "రైడ్‌లు వెతకలేకపోయాం" : "Ride search failed", error instanceof Error ? error.message : "Please try again.");
    } finally {
      if (editor === rideEditorRequestRef.current) setLoadingRideDate("");
    }
  }

  async function postRide() {
    if (!data?.user) {
      Alert.alert("Login required", "Please login before posting or offering a ride.");
      return;
    }
    setRideBusy(true);
    try {
      const result = await createMobileRide({
        ...rideForm,
        rideType: rideForm.rideType === "CARPOOL_OFFER" ? "CARPOOL_OFFER" : "CARPOOL_REQUEST"
      });
      const ride = result.ride;
      if (!ride) throw new Error("Ride was not saved.");
      setRideRows((current) => [ride, ...current.filter((item) => item.id !== ride.id)]);
      setRideActivityRows((current) => [ride, ...current.filter((item) => item.id !== ride.id)]);
      setRidePosted(true);
      setRideListingSuccess(ride);
      onBottomTabsHiddenChange?.(true);
      void refreshRideActivity();
    } catch (error) {
      Alert.alert("Ride post failed", error instanceof Error ? error.message : "Unable to post this ride.");
    } finally {
      setRideBusy(false);
    }
  }

  function renderRidePlannerModal() {
    const pickupDetail = ((rideForm.privatePoints ?? 0) & 1)
      && currentRideLocation?.coords.latitude === rideForm.originLat
      && currentRideLocation?.coords.longitude === rideForm.originLng ? currentRideLocation?.detail : "";
    const activeRideInput = rideFocusedField === "origin" ? rideForm.origin : rideForm.destination;
    const matchingStops = rankedStops(personal.rows, rideActivityRows.length ? rideActivityRows : recentRideActivity(),
      memberId, activeRideInput).filter(({ row }) => hasRideCoordinates(row.lat, row.lng));
    const visibleStops = matchingStops.slice(0, showAllStops ? undefined : 3);
    const visiblePlaces = rideLocalSuggestions.filter((place, index, all) => {
      const samePoint = (point: { lat?: number; lng?: number }) =>
        point.lat === place.lat && point.lng === place.lng;
      return !visibleStops.some(({ row }) => samePoint(row)) &&
        !(extraPlace && samePoint(extraPlace)) && all.findIndex(samePoint) === index;
    }).slice(0, 5);
    const showingRideLocalSuggestions = rideLocalSuggestionsBusy
      || (activeRideInput.trim().length >= 3 && activeRideInput.trim() !== selectedRideSuggestionRef.current);
    const driverOffers = rideRows.filter(ride => ride.role === "DRIVER" && (rideTimeFlexible ||
      Math.abs(timeTextToMinutes(ride.pickupTime) - timeTextToMinutes(rideForm.pickupTime)) <= 30));
    const selectedDriverOffer = driverOffers.find((ride) => `offer:${ride.id}` === selectedRideChoice) || null;
    const mapRouteOrigin = selectedDriverOffer?.origin || rideForm.origin;
    const mapRouteDestination = selectedDriverOffer?.destination || rideForm.destination;
    const mapOriginLat = selectedDriverOffer?.originLat ?? rideSearchMapPoints?.originLat ?? rideForm.originLat;
    const mapOriginLng = selectedDriverOffer?.originLng ?? rideSearchMapPoints?.originLng ?? rideForm.originLng;
    const mapDestinationLat = selectedDriverOffer?.destinationLat ?? rideSearchMapPoints?.destinationLat ?? rideForm.destinationLat;
    const mapDestinationLng = selectedDriverOffer?.destinationLng ?? rideSearchMapPoints?.destinationLng ?? rideForm.destinationLng;
    const validRideMapPoint = (latitude: unknown, longitude: unknown) =>
      typeof latitude === "number"
      && Number.isFinite(latitude)
      && latitude >= -90
      && latitude <= 90
      && typeof longitude === "number"
      && Number.isFinite(longitude)
      && longitude >= -180
      && longitude <= 180
      // A missing geocode has historically been serialized as 0,0. Rendering
      // it makes Apple Maps frame the Gulf of Guinea as an empty blue map.
      && !(Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001);
    const nativeMapPoints = validRideMapPoint(mapOriginLat, mapOriginLng)
      && validRideMapPoint(mapDestinationLat, mapDestinationLng)
      ? {
          origin: { latitude: mapOriginLat as number, longitude: mapOriginLng as number },
          destination: { latitude: mapDestinationLat as number, longitude: mapDestinationLng as number }
        }
      : null;
    // A MapView's initialRegion only applies when it mounts. Give every
    // selected offer its own identity so switching cards always frames that
    // driver's actual route rather than preserving the first map camera.
    const routeMapKey = [
      selectedDriverOffer?.id || "rider-route",
      mapOriginLat ?? "",
      mapOriginLng ?? "",
      mapDestinationLat ?? "",
      mapDestinationLng ?? ""
    ].join(":");
    const mapUri = ridePlanComplete()
      ? rideMapUrl(
          rideForm.city,
          mapRouteOrigin,
          mapRouteDestination,
          selectedDriverOffer
            ? { riderOrigin: rideForm.origin, riderDestination: rideForm.destination }
            : undefined
        )
      : "";
    const listingRide = rideForm.rideType === "CARPOOL_OFFER";
    const estimatedRouteKm = estimatedRideRouteKilometers(
      rideForm.originLat,
      rideForm.originLng,
      rideForm.destinationLat,
      rideForm.destinationLng,
    );
    const isIndiaRide = /\bindia\b/i.test(`${rideForm.city} ${rideForm.origin} ${rideForm.destination}`);
    const suggestedContribution = isIndiaRide && estimatedRouteKm ? Math.ceil(estimatedRouteKm * 2) : null;
    const showingListingRoutePage = listingRide && !rideListingSetupOpen;
    const rideDestinationPicked = Boolean(
      rideForm.destination.trim() &&
        hasRideCoordinates(rideForm.destinationLat, rideForm.destinationLng)
    );
    const advanceRideListingDetails = listingRide && rideListingSetupOpen && rideDestinationPicked && rideListingDetailsStep < 4;
    const plannerActionText = showingListingRoutePage
      ? t("continue")
      : advanceRideListingDetails
      ? t("continue")
      : editingRideId ? t("saveChanges") : listingRide ? (rideDestinationPicked ? t("listRide") : t("continue")) : t("findRides");
    const showPlannerAction = listingRide || editingRideId || Boolean(rideForm.origin.trim() && rideForm.destination.trim());
    const handlePlannerBack = () => {
      if (!listingRide || !rideListingSetupOpen || ridePlannerStage !== "plan") {
        closeRidePlanner();
        return;
      }
      if (rideBusy || rideDriverVerificationBusy) return;
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      if (rideListingDetailsStep === 1) setRideListingSetupOpen(false);
      else setRideListingDetailsStep(rideListingDetailsStep === 4 ? 3 : rideListingDetailsStep === 3 ? 2 : 1);
    };
    const handlePlannerAction = () => {
      if (rideBusy || rideDriverVerificationBusy) return;
      if (showingListingRoutePage) {
        void planRideRoute(undefined, "CARPOOL_OFFER", rideForm, true);
        return;
      }
      if (listingRide && rideDestinationPicked) {
        // Recheck earlier steps before publishing in case pickup time has passed.
        const steps: ListingStep[] = rideListingDetailsStep === 4 ? [1, 2, 3] : [rideListingDetailsStep];
        for (const step of steps) {
          const error = listingError(rideForm, step);
          if (error) {
            setRideListingDetailsStep(step);
            Alert.alert(t("stepOf", { current: step, total: 4 }), error);
            return;
          }
        }
        if (advanceRideListingDetails) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          if (rideListingDetailsStep === 1) setRideRepeatCalendarOpen(true);
          setRideListingDetailsStep(rideListingDetailsStep === 1 ? 2 : rideListingDetailsStep === 2 ? 3 : 4);
          return;
        }
        if (!rideDriverVerificationSubmitted && Boolean(rideDriverLicenseImage) !== Boolean(rideDriverSelfieImage)) {
          Alert.alert(t("driverVerificationOptional"), rideDriverLicenseImage
            ? "Take a selfie to complete verification, or continue without verification."
            : "Add your license photo to complete verification, or continue without verification.", [
            { text: "Go back", style: "cancel" },
            { text: "Skip verification", onPress: () => void submitRideOffer() },
          ]);
          return;
        }
        void submitRideOffer();
        return;
      }
      void planRideRoute();
    };
    return (
      <Modal visible={ridePlannerOpen} animationType="slide" onRequestClose={handlePlannerBack}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.ridePlannerScreen}>
          {ridePlannerStage === "plan" ? (
            <View style={styles.ridePlannerPlanPage}>
            <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="always" contentContainerStyle={styles.ridePlannerContent}>
              <View style={styles.ridePlannerHandle} />
              <View style={styles.ridePlannerHeader}>
                <TouchableOpacity style={styles.ridePlannerBack} onPress={handlePlannerBack} accessibilityRole="button" accessibilityLabel={t("back")}>
                  <Text style={styles.ridePlannerBackText}>‹</Text>
                </TouchableOpacity>
                {(!listingRide || showingListingRoutePage) ? <Text style={styles.ridePlannerTitle}>{editingRideId ? t("editYourRide") : listingRide ? t("listYourRide") : t("planRide")}</Text> : <View style={styles.ridePlannerHeaderSpacer} />}
                <View style={styles.ridePlannerBack} />
              </View>

              {listingRide && showingListingRoutePage ? (
                <Text style={styles.ridePlannerOwnerHint}>{t("rideFirstHint")}</Text>
              ) : null}

              {(!listingRide || showingListingRoutePage) && (currentRideLocationBusy || (!rideForm.origin.trim() && !pickupDetail)) ? <TouchableOpacity
                style={styles.rideCurrentLocationPrimary}
                disabled={currentRideLocationBusy}
                accessibilityState={{ busy: currentRideLocationBusy }}
                onPress={() => {
                  setRideFocusedField("destination");
                  void useCurrentRideLocationForOrigin();
                }}
                accessibilityRole="button"
              >
                {currentRideLocationBusy ? <ActivityIndicator size="small" color={theme.colors.brand} style={{ width: 30 }} /> : <Text style={styles.rideCurrentLocationPrimaryIcon}>⌖</Text>}
                <View style={styles.rideCurrentLocationPrimaryCopy}>
                  <Text style={styles.rideCurrentLocationPrimaryTitle}>{pickupDetail ? t("yourLocation") : t("useYourCurrentLocation")}</Text>
                  <Text style={styles.rideCurrentLocationPrimaryMeta} numberOfLines={3}>
                    {pickupStage === "gps" ? t("findingPickup") : pickupStage === "address" ? t("detectingAddress") : currentRideLocationError || pickupDetail || t("tapDetectAddress")}
                  </Text>
                </View>
              </TouchableOpacity> : null}

              {(!listingRide || showingListingRoutePage) ? <View style={styles.rideRouteInputCard}>
                <View style={styles.rideRouteRail}>
                  <View style={styles.rideRouteDot} />
                  <View style={styles.rideRouteRailLine} />
                  <View style={styles.rideRouteSquare} />
                </View>
                <View style={styles.rideRouteInputs}>
                  <TextInput {...rideInputProps}
                    ref={rideOriginInputRef}
                    value={rideFocusedField === "origin" ? rideForm.origin : pickupDetail || rideForm.origin}
                    selectTextOnFocus={Boolean(pickupDetail)}
                    onFocus={() => setRideFocusedField("origin")}
                    onChangeText={(text) => handleRideLocationTextChange("origin", text)}
                    placeholder={listingRide ? t("startingPoint") : t("pickupLocation")}
                    placeholderTextColor="#9da1a8"
                    style={[styles.rideRouteInput, rideFocusedField === "origin" && styles.rideRouteInputActive]}
                  />
                  <TextInput {...rideInputProps}
                    ref={rideDestinationInputRef}
                    value={rideForm.destination}
                    onFocus={() => setRideFocusedField("destination")}
                    onChangeText={(text) => handleRideLocationTextChange("destination", text)}
                    onSubmitEditing={handlePlannerAction}
                    placeholder={listingRide ? t("whereGoing") : t("whereTo")}
                    placeholderTextColor="#9da1a8"
                    style={[styles.rideRouteInput, rideFocusedField === "destination" && styles.rideRouteInputActive]}
                  />
                </View>
                <TouchableOpacity
                  style={styles.rideRoutePlus}
                  accessibilityRole="button"
                  accessibilityLabel={t("enterDestination")}
                  onPress={() => {
                    setRideFocusedField("destination");
                    rideDestinationInputRef.current?.focus();
                  }}
                >
                  <Text style={styles.rideRoutePlusText}>+</Text>
                </TouchableOpacity>
              </View> : null}

              {listingRide && rideListingSetupOpen ? <View style={styles.rideListingRouteSummary}>
                <View>
                  <Text style={styles.rideListingRouteSummaryLabel}>YOUR ROUTE</Text>
                  <Text style={styles.rideListingRouteSummaryText} numberOfLines={2}>{pickupDetail || rideForm.origin} → {rideForm.destination}</Text>
                </View>
                <TouchableOpacity onPress={() => setRideListingSetupOpen(false)} accessibilityRole="button">
                  <Text style={styles.rideListingRouteEdit}>Edit route</Text>
                </TouchableOpacity>
              </View> : null}

              {(!listingRide || showingListingRoutePage) && personal.failed ? <Text style={styles.rideSuggestionHelp}>{t("stopStorageError")}</Text> : null}
              {(!listingRide || showingListingRoutePage) && visibleStops.length > 0 ? (
                <View style={styles.rideSuggestionList}>
                  {matchingStops.length > 3 ? <TouchableOpacity onPress={() => setShowAllStops(!showAllStops)} accessibilityRole="button">
                      <Text style={[styles.rideSuggestionHelp, { color: theme.colors.brand }]}>{t(showAllStops ? "stopLess" : "stopShowAll")}</Text>
                    </TouchableOpacity> : null}
                  {visibleStops.map(({ row }) => (
                    <View key={stopKey(row)} style={styles.rideSuggestionRow}>
                      <TouchableOpacity accessibilityRole="button" style={styles.rideSuggestionCopy} onPress={() => choosePersonalStop(row)}>
                        <Text style={styles.rideSuggestionTitle} numberOfLines={2}>{row.label}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.personalStopAction} accessibilityRole="button" accessibilityLabel={t(row.favorite ? "stopUnstar" : "stopStar")} onPress={() => toggleFavorite(row)}>
                        <Text style={{ color: theme.colors.brand, fontSize: 25 }}>{row.favorite ? "★" : "☆"}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.personalStopAction} accessibilityRole="button" accessibilityLabel={t("stopRemove")} onPress={() => personal.change(row, "remove")}>
                        <Text style={{ color: theme.colors.text, fontSize: 22 }}>×</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  {visibleStops.some(({ row }) => row.osm) ? <Text accessibilityRole="link" style={styles.rideSuggestionHelp}
                    onPress={() => void Linking.openURL("https://www.openstreetmap.org/copyright")}>© OpenStreetMap contributors</Text> : null}
                </View>
              ) : null}

              {showingRideLocalSuggestions ? (
                <View style={visibleStops.length ? undefined : styles.rideSuggestionList}>
                  {extraState === "loading" ? <ActivityIndicator accessibilityRole="progressbar" color={theme.colors.brand} /> : null}
                  {extraState === "empty" || extraState === "error" ? (
                    <Text accessibilityLiveRegion="polite" style={styles.rideSuggestionHelp}>{t(extraState === "empty" ? "noExtraPlaces" : "extraPlacesError")}</Text>
                  ) : null}
                  {extraPlace?.source === "popular-google-stop" && extraState !== "loading" ? (
                    <TouchableOpacity accessibilityRole="link" onPress={() => void Linking.openURL(
                      `https://www.google.com/maps/search/?api=1&query=${extraPlace.lat}%2C${extraPlace.lng}`
                    )}>
                      <Text style={[styles.rideSuggestionHelp, { color: theme.colors.brand }]}>{t("popularGoogleStop")} ↗</Text>
                    </TouchableOpacity>
                  ) : null}
                  {extraPlace && extraState !== "loading" ? (
                    <TouchableOpacity accessibilityRole="button" style={styles.rideSuggestionRow} onPress={() => chooseLocalRidePlace(extraPlace)}>
                      <View style={styles.rideSuggestionCopy}>
                        <Text style={styles.rideSuggestionTitle}>{extraPlace.label}</Text>
                        <Text style={{ fontSize: 14, color: theme.colors.text }}>Google Maps</Text>
                      </View>
                    </TouchableOpacity>
                  ) : null}
                  {rideLocalSuggestionsBusy ? <View style={styles.rideSuggestionLoading} accessibilityRole="progressbar"><ActivityIndicator size="small" color={theme.colors.brand} /><Text style={styles.rideSuggestionHelp}>{t("findingPlaces")}</Text></View> : null}
                  {!extraPlace && !visibleStops.length && !rideLocalSuggestionsBusy && !rideLocalSuggestions.length && (extraState === "ready" || extraState === "hidden") ? (
                    <Text style={styles.rideSuggestionHelp}>{t("noMatchingPlace")}</Text>
                  ) : null}
                  {visiblePlaces[0]?.lowConfidence ? (
                    <Text style={styles.rideSuggestionHelp}>{t("checkPlaceCity")}</Text>
                  ) : null}
                  {visiblePlaces.map((place) => (
                    <TouchableOpacity key={`${place.label}-${place.source}`} style={styles.rideSuggestionRow} onPress={() => chooseLocalRidePlace(place)}>
                      <View style={styles.rideSuggestionDistance}>
                        <Text style={styles.rideSuggestionIcon}>{place.main.toLowerCase().includes("airport") ? "✈" : place.main.toLowerCase().includes("station") ? "▤" : "⌖"}</Text>
                      </View>
                      <View style={styles.rideSuggestionCopy}>
                        <Text style={styles.rideSuggestionTitle}>{place.main}</Text>
                        {place.secondary ? <Text style={styles.rideSuggestionMeta} numberOfLines={1}>{place.secondary}</Text> : null}
                      </View>
                    </TouchableOpacity>
                  ))}
                  {visiblePlaces.some(place => place.source === "public-stop") ? (
                    <Text accessibilityRole="link" style={styles.rideSuggestionHelp}
                      onPress={() => void Linking.openURL("https://www.openstreetmap.org/copyright")}>
                      © OpenStreetMap contributors
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {listingRide && rideListingSetupOpen && rideDestinationPicked ? (
                <View style={styles.rideTripDetails}>
                  <View style={styles.rideListingStepHeader}>
                    <Text style={styles.rideTripDetailsTitle}>{rideListingDetailsStep === 1 ? t("whenTravelling") : rideListingDetailsStep === 2 ? t("repeatThisRide") : rideListingDetailsStep === 3 ? t("vehicleForRide") : t("driverVerificationOptional")}</Text>
                    <Text style={styles.rideListingStepCount}>{t("stepOf", { current: rideListingDetailsStep, total: 4 })}</Text>
                  </View>
                  {rideListingDetailsStep === 1 ? <>
                  <Text style={styles.rideTripHint}>These details are for this route listing. Change them each time you offer seats.</Text>
                  <View style={styles.rideTripModeRow}>
                    <TouchableOpacity style={[styles.rideTripModeButton, !rideForm.roundTrip && styles.rideTripModeButtonActive]} onPress={() => setRideForm((current) => ({ ...current, roundTrip: false }))}>
                      <Text style={[styles.rideTripModeText, !rideForm.roundTrip && styles.rideTripModeTextActive]}>{t("oneWay")}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.rideTripModeButton, rideForm.roundTrip && styles.rideTripModeButtonActive]} onPress={() => setRideForm((current) => ({ ...current, roundTrip: true, returnDate: current.returnDate || current.pickupDate }))}>
                      <Text style={[styles.rideTripModeText, rideForm.roundTrip && styles.rideTripModeTextActive]}>{t("roundTrip")}</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripField}>
                      <DateTimeField
                        label={t("pickupDate")}
                        mode="date"
                        minimumDate={todayIsoDate()}
                        value={rideForm.pickupDate}
                        onChange={(value) => setRideForm((current) => ({
                          ...current,
                          pickupDate: value,
                          returnDate: current.returnDate && current.returnDate >= value ? current.returnDate : value,
                          pickupTime: ridePickupIsInPast(value, current.pickupTime) ? firstAllowedPickupTime(value) : current.pickupTime
                        }))}
                      />
                    </View>
                    <View style={styles.rideTripField}>
                      <DateTimeField
                        label={t("pickupTime")}
                        mode="time"
                        value={rideForm.pickupTime}
                        onChange={(value) => updateRideForm("pickupTime", value)}
                      />
                    </View>
                  </View>
                  {rideForm.roundTrip ? <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripField}>
                      <DateTimeField label={t("returnDate")} mode="date" minimumDate={rideForm.pickupDate || todayIsoDate()} value={rideForm.returnDate || rideForm.pickupDate} onChange={(value) => updateRideForm("returnDate", value)} />
                    </View>
                    <View style={styles.rideTripField}>
                      <DateTimeField label={t("returnTime")} mode="time" value={rideForm.returnTime || "5:00 PM"} onChange={(value) => updateRideForm("returnTime", value)} />
                    </View>
                  </View> : null}
                  <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("seatsAvailable")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="4"
                        placeholderTextColor="#8f949b"
                        keyboardType="number-pad"
                        value={rideForm.seats}
                        onChangeText={(value) => updateRideForm("seats", value)}
                      />
                    </View>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("luggage")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="1 small bag"
                        placeholderTextColor="#8f949b"
                        value={rideForm.luggage}
                        onChangeText={(value) => updateRideForm("luggage", value)}
                      />
                    </View>
                  </View>
                  <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripFieldFull}>
                      <Text style={styles.rideTripLabel}>{t("contribution")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder={suggestedContribution ? `₹${suggestedContribution} suggested` : t("recommendedContribution")}
                        placeholderTextColor="#8f949b"
                        keyboardType="number-pad"
                        value={rideForm.contributionPerSeat}
                        onChangeText={(value) => updateRideForm("contributionPerSeat", value)}
                      />
                      {suggestedContribution ? <Text style={styles.rideContributionHint}>Recommended contribution: ₹{suggestedContribution}</Text> : null}
                    </View>
                  </View>
                  <TouchableOpacity
                    style={[styles.rideInstantBookingToggle, !rideForm.approvalRequired && styles.rideInstantBookingToggleActive]}
                    onPress={() => setRideForm((current) => ({ ...current, approvalRequired: !current.approvalRequired }))}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: !rideForm.approvalRequired }}
                  >
                    <View style={styles.rideInstantBookingCopy}>
                      <Text style={styles.rideInstantBookingTitle}>{t("instantBookingSetting")}</Text>
                      <Text style={styles.rideInstantBookingHint}>{t("instantBookingSettingCopy")}</Text>
                    </View>
                    <View style={[styles.rideInstantBookingKnob, !rideForm.approvalRequired && styles.rideInstantBookingKnobActive]}>
                      <Text style={styles.rideInstantBookingKnobText}>{rideForm.approvalRequired ? "○" : "✓"}</Text>
                    </View>
                  </TouchableOpacity>
                  </> : rideListingDetailsStep === 2 ? <>
                  <Text style={styles.rideTripHint}>{t("repeatRideHint")}</Text>
                  <TouchableOpacity style={[styles.rideRepeatToggle, rideRepeatCalendarOpen && styles.rideRepeatToggleActive]} onPress={() => setRideRepeatCalendarOpen((current) => !current)}>
                    <View style={styles.rideInstantBookingCopy}>
                      <Text style={styles.rideInstantBookingTitle}>{t("doingRideOften")}</Text>
                      <Text style={styles.rideInstantBookingHint}>{rideForm.recurrenceDates?.length ? t("rideDatesSelected", { count: rideForm.recurrenceDates.length }) : t("chooseUpTo20Days")}</Text>
                    </View>
                    <Text style={styles.rideRepeatToggleArrow}>{rideRepeatCalendarOpen ? "⌃" : "⌄"}</Text>
                  </TouchableOpacity>
                  {rideForm.recurrenceDates?.length ? (
                    <TouchableOpacity onPress={() => updateRideForm("recurrenceDates", [])}>
                      <Text style={styles.rideListingBackStepText}>Clear repeat dates</Text>
                    </TouchableOpacity>
                  ) : null}
                  {rideRepeatCalendarOpen ? <View style={styles.rideRepeatCalendar}>
                    {Array.from({ length: 20 }, (_, index) => {
                      const day = new Date(`${rideForm.pickupDate || todayIsoDate()}T12:00:00`);
                      day.setDate(day.getDate() + index);
                      const value = localIsoDate(day);
                      const selected = (rideForm.recurrenceDates || []).includes(value);
                      return <TouchableOpacity key={value} style={[styles.rideRepeatDay, selected && styles.rideRepeatDayActive]} onPress={() => setRideForm((current) => ({ ...current, recurrenceDates: selected ? (current.recurrenceDates || []).filter((item) => item !== value) : [...(current.recurrenceDates || []), value] }))}>
                        <Text style={[styles.rideRepeatDayText, selected && styles.rideRepeatDayTextActive]}>{day.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</Text>
                      </TouchableOpacity>;
                    })}
                  </View> : null}
                  </> : rideListingDetailsStep === 3 ? <>
                  <Text style={styles.rideTripHint}>{t("carDetailsHint")}</Text>
                  <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("vehicleMake")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="Toyota"
                        placeholderTextColor="#8f949b"
                        value={rideForm.vehicleMakeModel || ""}
                        onChangeText={(value) => updateRideForm("vehicleMakeModel", value)}
                      />
                    </View>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("vehicleModel")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="Camry"
                        placeholderTextColor="#8f949b"
                        value={rideForm.vehicleModel || ""}
                        onChangeText={(value) => updateRideForm("vehicleModel", value)}
                      />
                    </View>
                  </View>
                  <View style={styles.rideTripDetailsRow}>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("vehicleColor")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="White"
                        placeholderTextColor="#8f949b"
                        value={rideForm.vehicleColor || ""}
                        onChangeText={(value) => updateRideForm("vehicleColor", value)}
                      />
                    </View>
                    <View style={styles.rideTripField}>
                      <Text style={styles.rideTripLabel}>{t("numberPlate")}</Text>
                      <TextInput {...rideInputProps}
                        style={styles.rideTripInput}
                        placeholder="ABC123"
                        placeholderTextColor="#8f949b"
                        autoCapitalize="characters"
                        value={rideForm.licensePlate || ""}
                        onChangeText={(value) => updateRideForm("licensePlate", value)}
                      />
                    </View>
                  </View>
                  </> : <>
                  <Text style={styles.rideTripHint}>{t("driverVerificationOptionalCopy")}</Text>
                  <View style={[styles.rideIdentityGate, rideDriverVerificationSubmitted && styles.rideIdentityGateVerified]}>
                    <View style={styles.rideIdentityGateCopy}>
                      <Text style={styles.rideIdentityGateTitle}>{rideDriverVerificationSubmitted ? t("verificationSubmitted") : t("driverVerificationOptional")}</Text>
                      <Text style={styles.rideIdentityGateText}>{rideDriverVerificationSubmitted ? t("verificationPendingCopy") : t("driverVerificationCopy")}</Text>
                    </View>
                    {!rideDriverVerificationSubmitted ? <View style={styles.rideIdentityActions}>
                      <TouchableOpacity style={[styles.rideIdentityGateButton, rideDriverLicenseImage ? styles.rideIdentityGateButtonReady : null]} disabled={rideDriverVerificationBusy} onPress={() => void pickRideDriverLicense()}>
                        <Text style={styles.rideIdentityGateButtonText}>{rideDriverLicenseImage ? t("licenseAdded") : t("addDriverLicense")}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.rideIdentityGateButton, rideDriverSelfieImage ? styles.rideIdentityGateButtonReady : null]} disabled={rideDriverVerificationBusy} onPress={() => void takeRideDriverSelfie()}>
                        <Text style={styles.rideIdentityGateButtonText}>{rideDriverSelfieImage ? t("selfieAdded") : t("takeSelfie")}</Text>
                      </TouchableOpacity>
                    </View> : null}
                  </View>
                  </>}
                  <TouchableOpacity style={styles.rideListingBackStep} onPress={handlePlannerBack}>
                    <Text style={styles.rideListingBackStepText}>‹ {t("back")}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {(showingListingRoutePage || !listingRide) ? <View style={styles.rideSuggestionList}>
                {!showingRideLocalSuggestions ? <Text style={styles.rideSuggestionHelp}>{t("rideSuggestionHelp")}</Text> : null}
                {!listingRide ? (
                  <>
                    <TouchableOpacity
                      style={styles.rideUtilityRow}
                      onPress={() => {
                        updateRideForm("city", "");
                        setRideFocusedField("origin");
                        rideOriginInputRef.current?.focus();
                      }}
                    >
                      <Text style={styles.rideUtilityIcon}>◎</Text>
                      <Text style={styles.rideUtilityText}>{t("useDifferentPickupCity")}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.rideUtilityRow} onPress={openRideGoogleMaps}>
                      <Text style={styles.rideUtilityIcon}>⌖</Text>
                      <Text style={styles.rideUtilityText}>{t("previewRouteMaps")}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </View> : null}

            </ScrollView>
            {showPlannerAction ? <View style={styles.ridePlannerActionDock}>
              <Pressable style={styles.ridePlannerSearchButton} onPress={handlePlannerAction} disabled={rideBusy || rideDriverVerificationBusy}>
                <Text style={styles.ridePlannerSearchText}>{rideBusy ? (editingRideId ? t("saving") : t("listingRide")) : plannerActionText}</Text>
              </Pressable>
            </View> : null}
            </View>
          ) : (
            <ScrollView style={styles.rideChoiceScreen} contentContainerStyle={styles.rideChoiceScreenContent} showsVerticalScrollIndicator={false}>
              <View style={styles.rideChoiceMap}>
                {Platform.OS === "ios" && nativeMapPoints ? (
                  <EmbeddedRideMap key={routeMapKey} origin={nativeMapPoints.origin} destination={nativeMapPoints.destination} />
                ) : mapUri ? (
                  <Image key={routeMapKey} source={{ uri: mapUri, cache: "reload" }} style={styles.rideChoiceMapImage} resizeMode="cover" />
                ) : (
                  <View style={styles.rideChoiceMapFallback}><Text style={styles.rideChoiceMapFallbackIcon}>⌖</Text><Text style={styles.rideChoiceMapFallbackText}>{t("routePreviewUnavailable")}</Text></View>
                )}
                <TouchableOpacity style={styles.rideMapBackButton} onPress={() => { rideEditorRequestRef.current += 1; setLoadingRideDate(""); setRidePlannerStage("plan"); }}>
                  <Text style={styles.rideMapBackText}>‹</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.rideMapOpenButton} onPress={openRideGoogleMaps}>
                  <Text style={styles.rideMapOpenButtonText}>{t("openMap")}</Text>
                </TouchableOpacity>
              </View>
              <View style={[styles.rideChoiceSheet, styles.rideChoiceSheetContent]}>
                <View style={styles.ridePlannerHandle} />
                <Text style={styles.rideChoiceTitle}>{t("chooseRide")}</Text>
                <View style={styles.ridePlannerPillRow} pointerEvents={loadingRideDate || rideBusy ? "none" : "auto"}>
                  <DateTimeField darkSurface hideLabel style={styles.rideRequestScheduleField}
                    label={t("pickupDate")} mode="date" minimumDate={todayIsoDate()}
                    value={loadingRideDate || rideForm.pickupDate}
                    displayValue={(loadingRideDate || rideForm.pickupDate) === todayIsoDate()
                      ? (language === "te" ? "ఈరోజు" : "Today")
                      : new Date((loadingRideDate || rideForm.pickupDate) + "T00:00:00").toLocaleDateString(language === "te" ? "te-IN" : "en-US", { month: "short", day: "numeric" })}
                    onChange={date => void changeRideDate(date)} />
                  <DateTimeField darkSurface hideLabel style={styles.rideRequestScheduleField}
                    label={t("pickupTime")} mode="time" value={rideTimeFlexible ? "" : rideForm.pickupTime}
                    displayValue={rideTimeFlexible ? t("flexibleTime") : undefined} flexibleLabel={t("flexibleTime")}
                    onFlexible={() => {
                      resetRideChoice();
                      setRideForm(current => ({ ...current, ...flexibleRideSchedule(current.pickupDate) }));
                    }}
                    onChange={pickupTime => {
                      resetRideChoice();
                      setRideForm(current => ({ ...current, pickupTime, departureFlexMinutes: "30" }));
                    }} />
                </View>
                {loadingRideDate ? <ActivityIndicator color={theme.colors.brand} /> : <>
                <Text style={styles.rideDriverNotify}>
                  {!rideTimeFlexible
                    ? (driverOffers.length
                      ? (language === "te" ? "మీ సమయానికి 30 నిమిషాల ముందు లేదా తర్వాత ఉన్న రైడ్లు" : "Rides within 30 minutes of your time")
                      : (language === "te" ? "ఈ సమయానికి రైడ్లు లేవు. వేరే సమయం ఎంచుకోండి." : "No rides within 30 minutes. Try flexible time or another date."))
                    : driverOffers.length ? t("matchingDriverOffers")
                    : (language === "te" ? "ఈ తేదీన రైడ్లు లేవు. తేదీ మార్చండి లేదా రిక్వెస్ట్ సేవ్ చేయడానికి సమయం ఎంచుకోండి." : "No rides on this date. Try another day or choose a pickup time to save a request.")}
                </Text>
                {driverOffers.length ? (
                  driverOffers.map((offer) => {
                    const choice = `offer:${offer.id}`;
                    const selected = selectedRideChoice === choice;
                    const expired = Boolean(offer.isExpired);
                    const confirmed = rideActivityRows.some(item => item.acceptedDriverRideId === offer.id
                      && ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(item.dispatchStatus || ""));
                    const pending = rideActivityRows.some(item => !item.isExpired && item.pendingOfferIds?.includes(offer.id));
                    const bookingLabel = confirmed ? (language === "te" ? "ప్రయాణం ఖరారైంది" : "Ride confirmed")
                      : pending ? (language === "te" ? "ఆమోదం కోసం వేచి ఉంది" : "Request pending") : "";
                    const remaining = offer.availableSeats ?? offer.seats;
                    const unavailable = expired ? t("expired") : remaining <= 0 ? t("seatsFull") : offer.bookingClosed ? t("bookingClosed") : "";

                    const te = language === "te";
                    const days = (offer.repeatDates || []).map(day => ({
                      ...day, unavailable: day.bookingClosed || day.availableSeats < Number(rideForm.seats || 1)
                        || rideActivityRows.some(r => r.pendingOfferIds?.includes(day.id) ||
                          (r.acceptedDriverRideId === day.id && ["ACCEPTED","EN_ROUTE","ARRIVED","IN_PROGRESS"].includes(r.dispatchStatus || "")))
                    }));
                    const repeats = days.length > 1;
                    const available = days.filter(d => !d.unavailable);
                    const chosen = repeatSelection?.offer === offer.id ? repeatSelection.ids : [offer.id];
                    const ids = available.filter(d => chosen.includes(d.id)).map(d => d.id);
                    const first = available.find(d => d.id === ids[0]);
                    const disabled = rideBusy || (repeats ? !first : Boolean(bookingLabel || unavailable));
                    const negotiateDisabled = disabled || (repeats && ids.length !== 1);
                    const all = ids.length === available.length && ids.length > 0;
                    const total = Number(offer.contributionPerSeat || 0) * Number(rideForm.seats || 1) * ids.length;
                    const selectDates = (next: string[]) => setRepeatSelection({offer:offer.id, ids:next});
                    const toggleOffer = () => {
                      if (rideBusy) return;
                      if (!selected && expired && !repeats) {
                        Alert.alert("Ride expired", "This ride date has passed. It remains visible for history, but cannot be requested.");
                        return;
                      }
                      setSelectedRideChoice(current => current === choice ? "" : choice);
                    };
                    const rating = offer.ownerRatingSummary;
                    const riderTrip = [rideForm.origin, rideForm.destination].filter(Boolean).join(" → ");
                    return (
                      <View
                        key={offer.id}
                        style={[styles.rideChoiceRow, expired && styles.rideChoiceRowExpired, selected && styles.rideChoiceRowActive]}
                      >
                        <TouchableOpacity
                          activeOpacity={0.82}
                          style={styles.rideOfferTimeline}
                          onPress={toggleOffer}
                          accessibilityState={{ expanded: selected, disabled: rideBusy }}
                          accessibilityRole="button"
                          accessibilityLabel={`View ride from ${offer.origin} to ${offer.destination}`}
                        >
                          <View style={styles.rideOfferTimeBlock}>
                            <Text numberOfLines={1} style={styles.rideOfferTime}>{offer.pickupTime || t("flexibleTime")}</Text>
                            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.rideOfferDate}>{offer.pickupDate
                              ? new Date(offer.pickupDate + "T00:00:00").toLocaleDateString(language === "te" ? "te-IN" : "en-US", { month: "short", day: "numeric" })
                              : ""}</Text>
                          </View>
                          <View style={styles.rideOfferRail}>
                            <View style={styles.rideOfferRailDot} />
                            <View style={styles.rideOfferRailLine} />
                            <View style={styles.rideOfferRailDot} />
                          </View>
                          <View style={styles.rideOfferRouteCopy}>
                            <Text style={styles.rideOfferPlace} numberOfLines={2}>{offer.origin}</Text>
                            <Text style={styles.rideOfferPlace} numberOfLines={2}>{offer.destination}</Text>
                          </View>
                          <View style={styles.rideOfferFare}>
                            <Text style={[styles.rideOfferFareValue, expired && styles.rideChoicePriceExpired]}>{offer.contributionPerSeat ? `${offer.currencySymbol || ""}${Number(offer.contributionPerSeat).toFixed(0)}` : "Open"}</Text>
                            <Text style={styles.rideOfferFareMeta}>{offer.contributionPerSeat ? t("expected") : t("agreeInChat")}</Text>
                            <Text style={[styles.rideOfferFareSeats, expired && styles.rideChoiceChipExpired]}>{unavailable || t("seats", { count: remaining, suffix: remaining === 1 ? "" : language === "te" ? "లు" : "s" })}</Text>
                          </View>
                        </TouchableOpacity>
                        {repeats && !selected && <TouchableOpacity onPress={toggleOffer}>
                          <Text style={styles.rideOfferRating}>{te ? `↻ ${days.length} తేదీలు · చూడండి` : `↻ Recurring ride · ${days.length} dates`}</Text>
                        </TouchableOpacity>}
                        <View style={styles.rideOfferDivider} />
                        <Pressable accessible={false} onPress={toggleOffer} style={styles.rideOfferDriverRow}>
                          <View style={styles.rideOfferAvatar}>
                            <UserAvatar
                              photoUrl={offer.ownerPhotoUrl}
                              fallback={<Text style={styles.rideOfferAvatarInitial}>{(offer.ownerName || "F").trim().slice(0, 1).toUpperCase()}</Text>}
                            />
                            {offer.driverVerified ? <View style={styles.rideOfferVerifiedMark}><Text style={styles.rideOfferVerifiedMarkText}>✓</Text></View> : null}
                          </View>
                          <View style={styles.rideOfferDriverCopy}>
                            <Text style={styles.rideOfferDriverName} numberOfLines={1}>{offer.ownerName?.trim() || "FairFares driver"}</Text>
                            {rating?.count && offer.ownerUserId ? (
                              <TouchableOpacity
                                style={styles.rideReviewBadge}
                                activeOpacity={0.7}
                                hitSlop={6}
                                onPress={() => setRideRatingDetailsTarget({ id: Number(offer.ownerUserId), name: offer.ownerName?.trim() || "FairFares driver" })}
                                accessibilityRole="button"
                                accessibilityLabel={te
                                  ? `${offer.ownerName || "డ్రైవర్"}, రేటింగ్ ${rating.average.toFixed(1)}, ${rating.count} రివ్యూలు చూడండి`
                                  : `View reviews for ${offer.ownerName || "this driver"}, ${rating.average.toFixed(1)} out of 5, ${rating.count} ratings`}
                              >
                                <Text style={styles.rideReviewStar}>★</Text>
                                <Text style={styles.rideReviewScore}>{rating.average.toFixed(1)}</Text>
                                <Text style={styles.rideReviewCount}>({rating.count})</Text>
                                <View style={styles.rideReviewDivider} />
                                <Text style={styles.rideReviewLink}>{t("reviews")}</Text>
                              </TouchableOpacity>
                            ) : <Text style={styles.rideOfferRating}>{t("driverOffer")}</Text>}
                            {offer.driverTrust?.labels?.length ? (
                              <View style={styles.rideTrustBadges}>
                                {offer.driverTrust.labels.map(label => {
                                  const badge = driverBadges[label];
                                  const color = badge?.color ?? "#CCD6E4";
                                  return (
                                    <Text key={label} style={[styles.rideTrustBadge, { color, backgroundColor: color + "16", borderColor: color + "50" }]}>
                                      {badge ? badge.icon + "  " : ""}{te && badge ? badge.te : label}
                                    </Text>
                                  );
                                })}
                              </View>
                            ) : null}
                          </View>
                          <TouchableOpacity style={styles.rideOfferShareButton} onPress={() => void shareCarpoolListing(offer)} accessibilityRole="button" accessibilityLabel={`Share carpool from ${offer.origin} to ${offer.destination}`}>
                            <Text style={styles.rideOfferShareText}>↗ {t("shareRide")}</Text>
                          </TouchableOpacity>
                        </Pressable>
                        {selected ? <View style={styles.rideChoiceExpanded}>
                          {riderTrip ? <Text style={styles.rideChoiceUserTrip} numberOfLines={1}>{t("yourTrip", { trip: riderTrip })}</Text> : null}
                          <View style={styles.rideOfferDetails}>
                            {["PENDING", "VERIFIED"].includes(offer.driverVerificationStatus || "") ? <View style={styles.rideOfferDetailRow}>
                              <Text style={styles.rideOfferDetailLabel}>{t("verification")}</Text>
                              <Text style={[styles.rideOfferDetailValue, offer.driverVerified ? styles.rideOfferDetailVerified : styles.rideOfferDetailMuted]}>{offer.driverVerified ? t("verifiedDriver") : t("verificationPending")}</Text>
                            </View> : null}
                            <View style={styles.rideOfferDetailRow}>
                              <Text style={styles.rideOfferDetailLabel}>{t("booking")}</Text>
                              <Text style={styles.rideOfferDetailValue}>{offer.approvalRequired ? t("driverConfirmsBooking") : t("instantBooking")}</Text>
                            </View>
                            {offer.vehicleMakeModel || offer.vehicleYear || offer.vehicleColor ? <View style={styles.rideOfferDetailRow}>
                              <Text style={styles.rideOfferDetailLabel}>{t("vehicle")}</Text>
                              <Text style={styles.rideOfferDetailValue} numberOfLines={1}>{[offer.vehicleYear, offer.vehicleMakeModel, offer.vehicleColor].filter(Boolean).join(" · ")}</Text>
                            </View> : null}
                            <View style={styles.rideOfferDetailRow}>
                              <Text style={styles.rideOfferDetailLabel}>{t("passengers")}</Text>
                              <Text style={styles.rideOfferDetailMuted}>{t("passengerNamesAfterBooking")}</Text>
                            </View>
                          </View>
                          {repeats && <View style={[styles.rideOfferDetails, {padding:10,gap:8}]}>
                            <View style={styles.repeatHeader}>
                              <Text style={styles.repeatTitle}>{te ? "↻ రెగ్యులర్ రైడ్లు" : "↻ Recurring rides"}</Text>
                              <TouchableOpacity hitSlop={6} disabled={rideBusy || !available.length}
                                onPress={() => selectDates(all ? [offer.id] : available.map(d => d.id))}>
                                <Text style={styles.repeatLink}>{all ? (te ? "ఈ రైడ్ మాత్రమే" : "Just this ride") : (te ? "అన్నీ ఎంచుకోండి" : "Select all")}</Text>
                              </TouchableOpacity>
                            </View>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:6}}>
                              {days.map(day => {
                                const checked = ids.includes(day.id);
                                const date = new Date(day.date+"T00:00:00");
                                const locale = te ? "te-IN" : "en-IN";
                                return <TouchableOpacity key={day.id} accessibilityRole="checkbox"
                                  accessibilityState={{checked, disabled:rideBusy || day.unavailable}}
                                  disabled={rideBusy || day.unavailable}
                                  onPress={() => selectDates(checked ? ids.filter(id => id !== day.id) : [...ids,day.id])}
                                  style={[styles.repeatDay, checked && styles.repeatSelected, day.unavailable && {opacity:0.45}]}>
                                  <Text style={[styles.repeatWeek,checked && styles.repeatInk]}>{date.toLocaleDateString(locale,{weekday:"short"})}</Text>
                                  <Text style={[styles.repeatTitle,checked && styles.repeatInk,day.unavailable && {textDecorationLine:"line-through"}]}>{date.toLocaleDateString(locale,{day:"numeric",month:"short"})}</Text>
                                </TouchableOpacity>;
                              })}
                            </ScrollView>
                            <View style={styles.repeatHeader}>
                              <Text style={styles.repeatWeek}>{te ? `${ids.length} తేదీలు` : `${ids.length} of ${days.length} selected`}</Text>
                              <Text style={styles.repeatTitle}>{total ? `${te ? "మొత్తం అంచనా" : "Est. total"} ${offer.currencySymbol || ""}${Number(total.toFixed(2))}` : ids.length ? t("agreeInChat") : (te ? "తేదీ ఎంచుకోండి" : "Select a date")}</Text>
                            </View>
                            {ids.length > 1 && <Text style={styles.repeatWeek}>{te ? "ధర మాట్లాడటానికి ఒక్క తేదీ ఎంచుకోండి" : "Select one date to negotiate"}</Text>}
                          </View>}
                          <View style={styles.rideChoiceActionRow}>
                            <TouchableOpacity
                              style={[styles.rideChoiceSmallButton, styles.rideChoiceFullButton, styles.rideChoiceRequestButton, disabled && { opacity: 0.55 }]}
                              disabled={disabled}
                              onPress={() => {
                                if (expired && !repeats) {
                                  Alert.alert("Ride expired", "This ride date has passed. It remains visible for history, but cannot be requested.");
                                  return;
                                }
                                setSelectedRideChoice(`offer:${offer.id}`);
                                if (repeats && first) void requestPlannedRide({...offer,id:first.id,pickupDate:first.date,isExpired:false}, ids);
                                else void requestPlannedRide(offer);
                              }}
                            >
                              <Text style={styles.rideChoiceRequestButtonText} numberOfLines={2} adjustsFontSizeToFit>{rideBusy ? t("sending") : repeats && available.length ? (te ? "బుక్" : "Book") : bookingLabel || unavailable || t("bookRide")}</Text>
                            </TouchableOpacity>
                            <Pressable
                              style={[styles.rideChoiceSmallButton, styles.rideChoiceFullButton, styles.rideChoiceNegotiateButton, negotiateDisabled && { opacity: 0.55 }]}
                              // The choices screen is a scrolling bottom sheet. Opening on
                              // press-in prevents the sheet's responder from swallowing this
                              // nested action on iOS.
                              disabled={negotiateDisabled}
                              accessibilityState={{ disabled: negotiateDisabled }}
                              onPressIn={() => openRideNegotiation(first && repeats ? {...offer, id:first.id, pickupDate:first.date} : offer)}
                              accessibilityRole="button"
                              accessibilityLabel="Negotiate ride price"
                            >
                              <Text style={styles.rideChoiceNegotiateText}>{t("negotiate")}</Text>
                            </Pressable>
                            <TouchableOpacity style={[styles.rideChoiceSmallButton, styles.rideChoiceFullButton]} onPress={openRideGoogleMaps}>
                              <Text style={styles.rideChoiceSmallButtonText}>{t("viewRoute")}</Text>
                            </TouchableOpacity>
                          </View>
                          {rideBusy && selected ? rideSubmitHint : null}
                          <TouchableOpacity style={styles.rideIssueButton} onPress={() => reportRideIssue()} accessibilityRole="button" accessibilityLabel={t("reportRideProblem")}>
                            <Text style={styles.rideIssueIcon}>!</Text>
                            <View style={styles.rideChoiceCopy}>
                              <Text style={styles.rideIssueTitle}>{t("reportRideProblem")}</Text>
                              <Text style={styles.rideIssueCopy}>{t("reportRideProblemCopy")}</Text>
                            </View>
                            <Text style={styles.rideIssueArrow}>›</Text>
                          </TouchableOpacity>
                        </View> : null}
                      </View>
                    );
                  })
                ) : (
                  <View style={styles.rideNoOffersCard}>
                    <Text style={styles.rideNoOffersTitle}>{t("noMatchingRides")}</Text>
                    <Text style={styles.rideNoOffersCopy}>
                      {savedUnmatchedRideId
                        ? t("rideRequestSaved")
                        : t("saveTripForAlert")}
                    </Text>
                  </View>
                )}
                <View style={styles.ridePaymentRow}>
                  <Text style={styles.ridePaymentIcon}>✓</Text>
                  <View style={styles.rideChoiceCopy}>
                    <Text style={styles.rideChoiceName}>{t("directAgreement")}</Text>
                    <Text style={styles.rideChoiceMeta}>{t("directAgreementCopy")}</Text>
                  </View>
                  <TouchableOpacity style={styles.rideInlineChatButton} onPress={() => selectedDriverOffer ? onRideMessage(selectedDriverOffer) : onOpenMessenger()}>
                    <Image source={appAssets.chittiMascot} style={styles.rideInlineChatIcon} resizeMode="contain" />
                    <Text style={styles.rideInlineChatText}>{selectedDriverOffer && sentRideIds.includes(selectedDriverOffer.id) ? (language === "te" ? "✓ సందేశం పంపారు" : "✓ Message sent") : "Chitthi"}</Text>
                  </TouchableOpacity>
                </View>
                {rideRequestStatus ? (
                  <View style={styles.rideRequestStatus}>
                    <Text style={styles.rideRequestStatusText}>{rideRequestStatus}</Text>
                  </View>
                ) : null}
                {!driverOffers.length && !savedUnmatchedRideId ? (
                  <TouchableOpacity style={styles.rideChoiceButton} onPress={() => data?.user ? void requestPlannedRide() : onRequireLogin?.()} disabled={rideBusy}>
                    <Text style={styles.rideChoiceButtonText}>{rideBusy ? t("savingRide") : data?.user ? t("saveRideRequest") : t("signInToSaveRide")}</Text>
                  </TouchableOpacity>
                ) : null}
                </>}
              </View>
            </ScrollView>
          )}
          {ridePlannerStage === "plan" && ridePlanBusy ? (
            <BlurView
              tint="dark"
              intensity={38}
              experimentalBlurMethod="dimezisBlurView"
              style={styles.rideSearchLoadingOverlay}
            >
              <View style={styles.rideSearchLoadingCard}>
                <ActivityIndicator size="large" color="#f7f7f8" />
                <Text style={styles.rideSearchLoadingTitle}>{editingRideId ? "Saving ride changes" : listingRide ? (rideDestinationPicked ? "Listing your ride" : "Checking route") : "Finding rides"}</Text>
                <Text style={styles.rideSearchLoadingCopy}>{editingRideId ? "Updating your pickup, destination, and schedule…" : listingRide ? `Preparing ${rideForm.origin || "your starting point"} to ${rideForm.destination || "your destination"}…` : `Checking routes and nearby listings for ${rideForm.destination || "your destination"}…`}</Text>
                <Image source={appAssets.rideEarnLoading} style={styles.rideSearchLoadingPromo} resizeMode="contain" />
              </View>
            </BlurView>
          ) : null}
          {rideNegotiationOffer ? (
            <View style={styles.rideNegotiationOverlay} accessibilityViewIsModal>
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => !rideNegotiationSending && setRideNegotiationOffer(null)}
                accessibilityLabel="Close negotiation"
              />
              <KeyboardAvoidingView
                behavior={Platform.OS === "ios" ? "padding" : undefined}
                style={styles.rideNegotiationBackdrop}
              >
                <View style={styles.rideNegotiationCard} accessibilityRole="alert">
                  <View style={styles.rideNegotiationHeader}>
                    <View>
                      <Text style={styles.rideNegotiationEyebrow}>MAKE AN OFFER</Text>
                      <Text style={styles.rideNegotiationTitle}>Negotiate with {rideNegotiationOffer.ownerName?.trim() || "driver"}</Text>
                    </View>
                    <TouchableOpacity style={styles.rideNegotiationClose} disabled={rideNegotiationSending} onPress={() => setRideNegotiationOffer(null)} accessibilityLabel="Close negotiation">
                      <Text style={styles.rideNegotiationCloseText}>×</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.rideNegotiationCopy}>Your offer will appear in the driver’s rider requests with this ride’s route.</Text>
                  <Text style={styles.rideNegotiationLabel}>Your offer</Text>
                  <View style={styles.rideNegotiationAmountRow}>
                    <Text style={styles.rideNegotiationCurrency}>{rideNegotiationOffer.currencySymbol || "₹"}</Text>
                    <TextInput {...rideInputProps} value={rideNegotiationAmount} onChangeText={setRideNegotiationAmount} placeholder="Amount" placeholderTextColor="#77827d" keyboardType="decimal-pad" style={styles.rideNegotiationAmountInput} autoFocus />
                  </View>
                  <Text style={styles.rideNegotiationLabel}>Add a note <Text style={styles.rideNegotiationOptional}>(optional)</Text></Text>
                  <TextInput {...rideInputProps} value={rideNegotiationNote} onChangeText={setRideNegotiationNote} placeholder="For example: I can meet at the pickup point on time." placeholderTextColor="#77827d" multiline maxLength={280} style={styles.rideNegotiationNoteInput} />
                  {rideNegotiationSending ? rideSubmitHint : null}
                  <TouchableOpacity style={[styles.rideNegotiationSend, rideNegotiationSending && styles.rideNegotiationSendDisabled]} disabled={rideNegotiationSending} onPress={() => void sendRideNegotiation()}>
                    {rideNegotiationSending ? <ActivityIndicator color="#06291f" /> : <Text style={styles.rideNegotiationSendText}>Send offer request</Text>}
                  </TouchableOpacity>
                </View>
              </KeyboardAvoidingView>
            </View>
          ) : null}
        </KeyboardAvoidingView>
        {rideRatingDetailsTarget ? <MemberRatingsSheet userId={rideRatingDetailsTarget.id} memberName={rideRatingDetailsTarget.name} visible onClose={() => setRideRatingDetailsTarget(null)} /> : null}
      </Modal>
    );
  }

  function closeRideListingSuccess() {
    setRideListingSuccess(null);
    onBottomTabsHiddenChange?.(false);
    if (rideOwnerPlannerEntryRef.current) {
      rideOwnerPlannerEntryRef.current = false;
      onRideOwnerClosed?.();
    }
  }

  function viewSuccessfulRideListing() {
    setRideListingSuccess(null);
    setRideOwnerRequestsAfterListing(true);
    setRideLoadState("loading");
    setRideOwnerOpen(true);
    onBottomTabsHiddenChange?.(true);
  }

  function renderRideListingSuccess() {
    const ride = rideListingSuccess;
    const te = language === "te";
    return (
      <Modal visible={Boolean(ride)} transparent animationType="fade" onRequestClose={closeRideListingSuccess}>
        <View style={styles.rideListingSuccessBackdrop}>
          <View style={styles.rideListingSuccessCard} accessibilityRole="alert">
            <View style={styles.rideListingSuccessIcon}><Text style={styles.rideListingSuccessCheck}>✓</Text></View>
            <Text style={styles.rideListingSuccessEyebrow}>{te ? "విజయవంతంగా పోస్ట్ చేశారు" : "Successfully listed"}</Text>
            <Text style={styles.rideListingSuccessTitle}>{te ? "మీ కార్‌పూల్ రైడ్ అందుబాటులో ఉంది" : "Your carpool ride is live"}</Text>
            <Text style={styles.rideListingSuccessRoute}>
              {ride ? compactRideRoute(ride.origin, ride.destination) : ""}
            </Text>
            <View style={styles.rideListingSuccessFacts}>
              <Text style={styles.rideListingSuccessFact}>{ride?.pickupDate || (te ? "తేదీ నిర్ణయించలేదు" : "Date open")}</Text>
              <Text style={styles.rideListingSuccessFact}>{ride?.pickupTime || (te ? "సమయం నిర్ణయించలేదు" : "Time open")}</Text>
              <Text style={styles.rideListingSuccessFact}>{t("seats", { count: ride?.seats || 1, suffix: Number(ride?.seats || 1) === 1 ? "" : te ? "లు" : "s" })}</Text>
            </View>
            <Text style={styles.rideListingSuccessCopy}>{te ? "ప్రయాణికుల అభ్యర్థనలను చూడండి. మీ రైడ్‌ను పంచుకోండి లేదా మీరు అంగీకరించిన ప్రయాణికులతో చిట్టిలో మాట్లాడండి." : "Your route is ready. Check matching rider requests, share the listing, or coordinate accepted riders in Chitthi."}</Text>
            {ride ? (
              <TouchableOpacity style={styles.rideListingSuccessShare} onPress={() => void shareCarpoolListing(ride)} accessibilityRole="button" accessibilityLabel={te ? "రైడ్‌ను పంచుకోండి" : "Share carpool listing"}>
                <Text style={styles.rideListingSuccessShareText}>{te ? "↗ రైడ్‌ను పంచుకోండి" : "↗ Share listing"}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={styles.rideListingSuccessPrimary} onPress={viewSuccessfulRideListing}>
              <Text style={styles.rideListingSuccessPrimaryText}>{te ? "ప్రయాణికులను వెతకండి" : "Search matching riders"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.rideListingSuccessSecondary} onPress={closeRideListingSuccess}>
              <Text style={styles.rideListingSuccessSecondaryText}>{te ? "పూర్తయింది" : "Done"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    );
  }

  function renderRideOnly() {
    const activeService = rideServicePosters.find((item) => item.key === selectedRideService && item.available) || rideServicePosters.find((item) => item.key === "carpool") || rideServicePosters[0];
    const rideActiveLocation = currentRideLocation?.label || discoveryLocation || data?.location.city || "";
    const rideActiveCountry = locationCountryCodeFromLabel(rideActiveLocation);
    const rideHomeCities = rideActiveCountry
      ? ridePopularPlaces.filter((place) => {
          const placeCountry = locationCountryCodeFromLabel(`${place.label} ${place.main || ""} ${place.secondary || ""}`);
          return placeCountry === rideActiveCountry;
        })
      : ridePopularPlaces;
    const visibleRideHomeCities = rideHomeCities.length
      ? rideHomeCities
      : rideActiveCountry === "IN" ? indiaRidePopularCities
      : rideActiveCountry === "US" ? usRidePopularCities
      : [];
    const ridePopularCardWidth = Math.max(
      108,
      Math.min(132, (viewportWidth - 28 - 20) / 3)
    );
    const rideHowItWorks = [
      { title: t("searchOrList"), copy: t("searchOrListCopy"), icon: appAssets.carpoolStepMapPin, tint: "#ffdddd" },
      { title: t("matchRoute"), copy: t("matchRouteCopy"), icon: appAssets.carpoolStepPeopleCheck, tint: "#dcecff" },
      { title: t("confirmInChitthi"), copy: t("confirmInChitthiCopy"), icon: appAssets.carpoolStepChat, tint: "#dff7ea" }
    ];
    const renderRideGlyph = (glyph: (typeof rideServicePosters)[number]["glyph"], small = false) => (
      <View style={[styles.rideGlyphWrap, small && styles.rideGlyphWrapSmall]}>
        {glyph === "scheduled" ? (
          <>
            <View style={[styles.rideGlyphCalendar, small && styles.rideGlyphCalendarSmall]}>
              <View style={styles.rideGlyphCalendarTop} />
              <View style={styles.rideGlyphGrid}>
                {[0, 1, 2, 3].map((dot) => (
                  <View key={dot} style={styles.rideGlyphDot} />
                ))}
              </View>
            </View>
            <View style={[styles.rideGlyphClock, small && styles.rideGlyphClockSmall]} />
          </>
        ) : (
          <>
            {glyph === "carpool" ? (
              <View style={styles.rideGlyphPeople}>
                {[0, 1, 2].map((dot) => (
                  <View key={dot} style={[styles.rideGlyphPerson, small && styles.rideGlyphPersonSmall]} />
                ))}
              </View>
            ) : null}
            <View style={[styles.rideGlyphCarTop, small && styles.rideGlyphCarTopSmall]} />
            <View style={[styles.rideGlyphCarBody, small && styles.rideGlyphCarBodySmall]} />
            <View style={styles.rideGlyphWheelRow}>
              <View style={[styles.rideGlyphWheel, small && styles.rideGlyphWheelSmall]} />
              <View style={[styles.rideGlyphWheel, small && styles.rideGlyphWheelSmall]} />
            </View>
          </>
        )}
      </View>
    );
    return (
      <>
        <View style={[styles.rideTopShowcase, isLight && styles.rideTopShowcaseLight, { marginTop: -14, marginHorizontal: -14 }]}>
          <View style={styles.rideTravelHeroFrame}>
            <Image source={appAssets.carpoolWideHero} style={styles.rideTravelHero} resizeMode="cover" accessible={false} />
          </View>
          <View style={[styles.rideDriverCta, isLight && styles.rideDriverCtaLight]}>
          <View style={styles.rideDriverCtaHeader}>
            <View style={styles.rideDriverCtaCopy}>
              <Text style={styles.rideDriverCtaTitle} numberOfLines={1}>{t("findOrOfferRide")}</Text>
              <Text style={styles.rideDriverCtaText} numberOfLines={1}>{t("chooseCarpool")}</Text>
            </View>
            <Image source={appAssets.carpoolHeroRiders} style={styles.rideDriverCtaPeople} resizeMode="contain" />
          </View>
          <View style={styles.ridePrimaryActions}>
            <TouchableOpacity style={[styles.rideFindButton, isLight && styles.rideActionLight, Platform.OS === "android" && styles.rideFindButtonAndroid]} activeOpacity={0.84} onPress={openRidePlanner}>
              <View style={styles.rideActionSymbol}><Text style={styles.rideActionSymbolText}>⌕</Text></View>
              <Text style={styles.rideFindButtonText} numberOfLines={1}>{t("findRide")}</Text>
              <Text style={styles.rideFindArrow}>›</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.rideOfferButton, isLight && styles.rideActionLight, Platform.OS === "android" && styles.rideOfferButtonAndroid]} activeOpacity={0.84} onPress={() => startRideOfferListing()}>
              <View style={styles.rideActionSymbol}><Text style={styles.rideActionSymbolText}>+</Text></View>
              <Text style={styles.rideOfferButtonText} numberOfLines={1}>{t("offerRide")}</Text>
              <Text style={styles.rideOfferArrow}>›</Text>
            </TouchableOpacity>
          </View>
          </View>
        </View>

        <View style={styles.ridePopularSection}>
          <View style={styles.ridePopularHeader}>
            <Text style={styles.ridePopularTitle}>{t("popularDestinations")}</Text>
            <TouchableOpacity onPress={openRidePlanner} activeOpacity={0.75}>
              <Text style={styles.ridePopularViewAll}>{t("viewAll")} ›</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.ridePopularList}>
            {visibleRideHomeCities.map((place, index) => (
              <TouchableOpacity key={place.label} style={[styles.ridePopularCard, isLight && styles.ridePopularCardLight, styles.ridePopularCityTile, { width: ridePopularCardWidth, backgroundColor: ["#123c31", "#1d3048", "#3b2f22", "#2d2945"][index % 4] }]} activeOpacity={0.84} onPress={() => openRidePlannerWithSuggestion(place)}>
                {place.imageUrl && !failedRidePopularImages[place.imageUrl] ? (
                  <Image
                    source={{ uri: absoluteAssetUrl(place.imageUrl) }}
                    style={styles.ridePopularImage}
                    resizeMode="cover"
                    onError={() => setFailedRidePopularImages((current) => ({ ...current, [place.imageUrl || place.label]: true }))}
                  />
                ) : (
                  <Image source={bundledRideCityImage(place)} style={styles.ridePopularImage} resizeMode="cover" />
                )}
                <View style={styles.ridePopularShade} />
                <View style={styles.ridePopularCityRow}>
                  <Image source={appAssets.carpoolDestinationPin} style={styles.ridePopularPin} resizeMode="contain" />
                  <Text style={styles.ridePopularCity} numberOfLines={1}>{place.main}</Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={[styles.rideServiceDetail, isLight && styles.rideServiceDetailLight]}>
          <View style={styles.rideSimpleHeader}>
            <View>
              <Text style={styles.rideServiceDetailLabel}>CARPOOL</Text>
              <Text style={styles.rideServiceDetailTitle}>{t("howItWorks")}</Text>
            </View>
            <View style={styles.rideSimpleTrustPill}>
              <Image source={appAssets.carpoolTrustLeaf} style={styles.rideSimpleTrustIcon} resizeMode="contain" />
              <Text style={styles.rideSimpleTrust}>{t("safeSimpleShared")}</Text>
            </View>
          </View>
          <View style={styles.rideSimpleSteps}>
            {rideHowItWorks.map((step, index) => (
              <View key={step.title} style={[styles.rideSimpleStep, isLight && styles.rideSimpleStepLight]}>
                <View style={[styles.rideServiceStepDot, { backgroundColor: step.tint }]}><Text style={styles.rideServiceStepDotText}>{index + 1}</Text></View>
                <Image source={step.icon} style={styles.rideSimpleStepIcon} resizeMode="contain" />
                <Text style={styles.rideSimpleStepText}>{step.title}</Text>
                <Text style={styles.rideSimpleStepCopy}>{step.copy}</Text>
              </View>
            ))}
          </View>
        </View>

        <TouchableOpacity style={[styles.rideSharingBanner, isLight && styles.rideSharingBannerLight]} activeOpacity={0.86} onPress={openRidePlanner}>
          <Image source={appAssets.carpoolRideSharingBanner} style={styles.rideSharingBannerImage} resizeMode="stretch" />
        </TouchableOpacity>
      </>
    );
  }

  function renderQuickLinks() {
    const localizedLinks = quickLinks.map((link) => ({
      ...link,
      title: link.key === "earn" ? (t("findRide")) : link.key === "cheapRide" ? (language === "te" ? "దగ్గర్లో చౌక రైడ్స్ చూడండి" : link.title) : (language === "te" ? "దూరం వెళ్తున్నారా? కార్ షేర్ ట్రై చేయండి" : link.title),
    }));
    return (
      <View style={[styles.quickHero, isLight && styles.quickHeroLight]}>
        <Text style={styles.quickPill}>{t("quickLinks")}</Text>
        <Text style={[styles.quickHeaderTitle, isLight && styles.quickHeaderTitleLight]}>
          {t("quickLinksCopy")}
        </Text>
        <Text style={styles.quickAnimatedWord} accessibilityLabel={currentQuickLinkWord}>
          {quickLinkAnimatedWord}
          <Text style={styles.quickCursor}>|</Text>
        </Text>
        <View style={styles.quickTextList}>
          {localizedLinks.map((link) => (
            <TouchableOpacity key={link.key} activeOpacity={0.82} style={styles.quickTextLink} onPress={() => openQuickLink(link.key)}>
              <View style={[styles.quickTextDot, { backgroundColor: link.accent }]} />
              <Text style={[styles.quickTextTitle, isLight && styles.quickTextTitleLight]}>{link.title}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    );
  }

  function renderSegmentIcon(kind: "housing" | "ride" | "rental", active: boolean) {
    const color = active ? theme.colors.text : kind === "rental" ? "#f4aa2f" : theme.colors.soft;
    if (kind === "housing") {
      return (
        <View style={styles.segmentHouseIcon}>
          <View style={[styles.segmentHouseRoof, { borderColor: color }]} />
          <View style={[styles.segmentHouseBody, { borderColor: color }]}>
            <View style={[styles.segmentHouseDoor, { backgroundColor: color }]} />
          </View>
        </View>
      );
    }
    return (
      <View style={styles.segmentCarIcon}>
        <View style={[styles.segmentCarCabin, { borderColor: color }]} />
        <View style={[styles.segmentCarBody, { borderColor: color }]} />
        <View style={styles.segmentCarWheels}>
          <View style={[styles.segmentCarWheel, { backgroundColor: color }]} />
          <View style={[styles.segmentCarWheel, { backgroundColor: color }]} />
        </View>
      </View>
    );
  }

  return (
    <>
    <Modal visible={rideEditorLoading} transparent animationType="fade" statusBarTranslucent onRequestClose={() => undefined}>
      <View style={styles.rideEditorLoadingBackdrop} accessibilityRole="progressbar">
        <View style={styles.rideEditorLoadingCard}>
          <ActivityIndicator size="large" color={theme.colors.brand} />
          <Text style={styles.rideEditorLoadingTitle}>Opening your ride…</Text>
          <Text style={styles.rideEditorLoadingCopy}>Loading the latest route and trip details.</Text>
        </View>
      </View>
    </Modal>
    {renderRideListingSuccess()}
    {renderRideOwnerTracker()}

    {renderRentalOwnerModal()}
    <ScrollView
      ref={scrollRef}
      style={[styles.screen, { backgroundColor: topOverscrollBackground }]}
      contentContainerStyle={[
        styles.content,
        { backgroundColor: theme.colors.bg },
        { paddingBottom: layout.navClearance },
        layout.isTablet && { maxWidth: layout.contentMaxWidth, width: "100%", alignSelf: "center" }
      ]}
      stickyHeaderIndices={mode === "cheapCars" ? [0] : []}
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={32}
      onScroll={(event) => updateScrollVisibility(event.nativeEvent.contentOffset.y)}
    >
        {mode === "cheapCars" ? <View style={[styles.stickySearch, isLight && styles.stickySearchLight, searchIsScrolled && styles.stickySearchRaised, isLight && searchIsScrolled && styles.stickySearchRaisedLight]}>
          {Platform.OS === "ios" ? (
            <BlurView
              pointerEvents="none"
              tint={isLight ? "light" : "dark"}
              intensity={searchIsScrolled ? 62 : 18}
              style={styles.stickySearchBlur}
            />
          ) : null}
          {Platform.OS === "ios" && searchIsScrolled ? (
            <BlurView
              pointerEvents="none"
              tint={isLight ? "light" : "dark"}
              intensity={34}
              style={styles.stickySearchUnderBlur}
            />
          ) : null}
          <TouchableOpacity style={[styles.searchBar, isLight && styles.searchBarLight]} onPress={onOpenSearch}>
            <Image source={appAssets.search} style={styles.searchIcon} resizeMode="contain" />
            <Text style={[styles.searchText, isLight && styles.searchTextLight]} numberOfLines={1}>{searchBarText}</Text>
            <View style={[styles.searchAction, isLight && styles.searchActionLight]}>
              <Text style={[styles.searchActionText, isLight && styles.searchActionTextLight]}>Search</Text>
            </View>
          </TouchableOpacity>
        </View> : null}

      {mode === "cheapCars" ? renderRentalCarsOnly() : mode === "ride" ? renderRideOnly() : (
        <>

      <View
        style={styles.housingLanding}
        onLayout={(event) => {
          setWelcomeY(event.nativeEvent.layout.y);
        }}
      >
        <View style={styles.housingHero}>
          <Image source={appAssets.housingWideHero} style={styles.housingHeroImage} resizeMode="cover" />
          <View pointerEvents="none" style={styles.housingHeroImageShade} />
          <TouchableOpacity style={styles.housingHeroSearchHotspot} onPress={onOpenSearch} activeOpacity={0.82} accessibilityRole="button" accessibilityLabel={t("searchHousing")}>
            <View style={styles.housingHeroSearchPin}><Text style={styles.housingHeroSearchPinText}>⌖</Text></View>
            <Text style={styles.housingHeroSearchText} numberOfLines={1}>{t("whereLive")}</Text>
            <View style={styles.housingHeroSearchButton}><Text style={styles.housingHeroSearchButtonText}>⌕ {t("search")}</Text></View>
          </TouchableOpacity>
          <View style={styles.housingHeroReviewPanel} pointerEvents="none">
            <View style={styles.housingHeroReviewIcon}><Text style={styles.housingHeroReviewIconText}>🤝</Text></View>
            <View style={styles.housingHeroReviewCopy}>
              <Text style={styles.housingHeroReviewTitle}>{t("rentersOwners")}</Text>
              <Text style={styles.housingHeroReviewRating}>{t("rateEachOther")}</Text>
              <Text style={styles.housingHeroReviewMeta}>{t("seeRatings")}</Text>
            </View>
            <View style={styles.housingHeroRatingGroup}>
              <Text style={styles.housingHeroRatingLabel}>{t("renterRating")}</Text>
              <Text style={styles.housingHeroRatingValue}>⭐ 4.7</Text>
              <Text style={styles.housingHeroRatingReviews}>(320 reviews)</Text>
            </View>
            <View style={styles.housingHeroRatingGroup}>
              <Text style={styles.housingHeroRatingLabel}>{t("ownerRating")}</Text>
              <Text style={styles.housingHeroRatingValue}>🏠 4.8</Text>
              <Text style={styles.housingHeroRatingReviews}>(440 reviews)</Text>
            </View>
          </View>
        </View>
        <View style={styles.housingIntentHeader}>
          <Text style={styles.housingIntentHeading}>{t("whatWouldYouLike")}</Text>
          <TouchableOpacity style={styles.housingIntentViewAll} onPress={onOpenSearch} accessibilityRole="button" accessibilityLabel={t("viewAllListings")}>
            <Text style={styles.housingIntentViewAllText}>{t("viewAll")}</Text>
            <Text style={styles.housingIntentViewAllArrow}>›</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.housingIntentGrid}>
          {housingIntentCards.map((item) => {
            const active = selectedNeed === item.value;
            const intentCopy = item.value === "need_place"
              ? { title: t("needPlace"), subtitle: t("findRoomsHomes") }
              : item.value === "need_roommates"
                ? { title: t("needRoommates"), subtitle: t("findPeopleShare") }
                : item.value === "have_place"
                  ? { title: t("havePlace"), subtitle: t("listRoomProperty") }
                  : { title: t("needRide"), subtitle: t("findOfferRide") };
            return (
              <TouchableOpacity
                key={item.value}
                style={[styles.housingIntentCard, active && styles.housingIntentCardActive, active && { borderColor: item.accent, backgroundColor: "#192b23" }]}
                activeOpacity={0.82}
                onPress={() => {
                  if (item.value === "ride_need") {
                    onNeedSelect("ride_need");
                    setMode("ride");
                    return;
                  }
                  onNeedSelect(item.value);
                  onPostNeed(item.value);
                }}
                accessibilityRole="button"
                accessibilityLabel={intentCopy.title}
              >
                <Image source={item.icon} style={styles.housingIntentIcon} resizeMode="contain" accessible={false} />
                <View style={styles.housingIntentCopy}>
                  <Text style={styles.housingIntentTitle} numberOfLines={2}>{intentCopy.title}</Text>
                  <Text style={styles.housingIntentSubtitle} numberOfLines={2}>{intentCopy.subtitle}</Text>
                </View>
                <View style={styles.housingIntentArrow}><Text style={styles.housingIntentArrowText}>›</Text></View>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <Modal visible={cityExperienceModalOpen} transparent animationType="fade" onRequestClose={() => setCityExperienceModalOpen(false)}>
        <KeyboardAvoidingView style={styles.cityExperienceModalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setCityExperienceModalOpen(false)} />
          <View style={styles.cityExperienceModalCard}>
            <View style={styles.cityExperienceModalHeader}>
              <View>
                <Text style={styles.cityExperienceEyebrow}>Community experience</Text>
                <Text style={styles.cityExperienceModalTitle}>Rate your search</Text>
              </View>
              <TouchableOpacity style={styles.cityExperienceModalClose} onPress={() => setCityExperienceModalOpen(false)} accessibilityLabel="Close review">
                <Text style={styles.cityExperienceModalCloseText}>×</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.cityExperienceProfileRow}>
              <View style={styles.cityExperienceAvatar}>
                {data?.user?.profilePhotoUrl ? (
                  <UserAvatar photoUrl={data.user.profilePhotoUrl} imageStyle={styles.cityExperienceAvatarImage} fallback={<Text style={styles.cityExperienceAvatarInitials}>{cityExperienceInitials || "FF"}</Text>} />
                ) : <Text style={styles.cityExperienceAvatarInitials}>{cityExperienceInitials || "FF"}</Text>}
              </View>
              <View style={styles.cityExperienceProfileCopy}>
                <Text style={styles.cityExperienceName}>{data?.user?.name || "FairFares member"}</Text>
                <Text style={styles.cityExperienceCity}>📍 {cityExperienceLocation}</Text>
              </View>
            </View>
            <View style={styles.cityExperienceStars}>
              {[1, 2, 3, 4, 5].map((rating) => (
                <TouchableOpacity key={rating} style={styles.cityExperienceStarButton} onPress={() => { setCityExperienceRating(rating); setCityExperienceStatus(""); }} accessibilityLabel={`${rating} stars`}>
                  <Text style={[styles.cityExperienceStar, rating <= cityExperienceRating && styles.cityExperienceStarActive]}>★</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput value={cityExperienceText} onChangeText={(value) => { setCityExperienceText(value.slice(0, 300)); setCityExperienceStatus(""); }} placeholder={`What was searching in ${cityExperienceLocation} like?`} placeholderTextColor="#718096" multiline maxLength={300} style={styles.cityExperienceInput} textAlignVertical="top" />
            {cityExperienceStatus ? <Text style={styles.cityExperienceStatus}>{cityExperienceStatus}</Text> : null}
            <View style={styles.cityExperienceSubmitRow}>
              <Text style={styles.cityExperienceCount}>{cityExperienceText.length}/300</Text>
              <TouchableOpacity style={[styles.cityExperienceSubmit, cityExperienceBusy && styles.cityExperienceSubmitDisabled]} onPress={shareCityExperience} disabled={cityExperienceBusy}>
                <Text style={styles.cityExperienceSubmitText}>{cityExperienceBusy ? "Sharing…" : "Share experience"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {showSearchResults ? <>
      {isSearchRefreshing ? <View style={styles.housingRefreshNotice} accessibilityRole="progressbar" accessibilityLabel="Refreshing listings">
        <ActivityIndicator size="small" color={theme.colors.accent} />
        <Text style={styles.housingRefreshNoticeText}>Refreshing listings…</Text>
      </View> : null}
      <View style={styles.listingSectionHeader} onLayout={(event) => {
        const nextY = event.nativeEvent.layout.y;
        setListingResultsY((current) => Math.abs(current - nextY) > 1 ? nextY : current);
      }}>
        <Text numberOfLines={2} style={styles.listingSectionTitle}>Rooms for rent in {data?.location.city || discoveryLocation || "your current city"}</Text>
        <TouchableOpacity style={styles.filterHeader} onPress={() => setFiltersOpen((value) => !value)}>
          <Text style={styles.filterGlyph}>☷</Text>
          <Text style={styles.filterHeaderTitle}>Filters</Text>
        </TouchableOpacity>
      </View>
      {filtersOpen ? <View style={styles.filterPanel}>
        <Text style={styles.filterHeaderMeta}>
          {selectedCategory ? roomTypes.find((type) => type.category === selectedCategory)?.label : "Room type"} · {selectedGender || "Any"} · {selectedBudget ? `$${selectedBudget}` : "Any budget"}
        </Text>
        {filtersOpen ? (
          <>
            <Text style={styles.filterTitle}>Sort by</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {sortOptions.map((option) => (
                <TouchableOpacity key={option.value} style={[styles.filterChip, selectedSort === option.value && styles.filterChipActive]} onPress={() => onSortSelect(option.value)}>
                  <Text style={[styles.filterChipText, selectedSort === option.value && styles.filterChipTextActive]}>{option.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={styles.filterTitle}>Room type</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              <TouchableOpacity style={[styles.filterChip, !selectedCategory && styles.filterChipActive]} onPress={() => onCategorySelect("")}>
                <Text style={[styles.filterChipText, !selectedCategory && styles.filterChipTextActive]}>Any</Text>
              </TouchableOpacity>
              {roomTypes.map((type) => (
                <TouchableOpacity key={type.category} style={[styles.filterChip, selectedCategory === type.category && styles.filterChipActive]} onPress={() => onCategorySelect(selectedCategory === type.category ? "" : type.category)}>
                  <Text style={[styles.filterChipText, selectedCategory === type.category && styles.filterChipTextActive]}>{type.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={styles.filterTitle}>Preference</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {genderOptions.map((option) => {
                const value = option === "Any" ? "" : option;
                return (
                  <TouchableOpacity key={option} style={[styles.filterChip, selectedGender === value && styles.filterChipActive]} onPress={() => onGenderSelect(value)}>
                    <Text style={[styles.filterChipText, selectedGender === value && styles.filterChipTextActive]}>{option}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <Text style={styles.filterTitle}>Budget</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {[null, ...budgetValues].map((amount) => {
                const option = amount === null ? "Any" : `${housingCurrencySymbol}${amount.toLocaleString()}`;
                const value = amount === null ? "" : String(amount);
                return (
                  <TouchableOpacity key={option} style={[styles.filterChip, selectedBudget === value && styles.filterChipActive]} onPress={() => onBudgetSelect(value)}>
                    <Text style={[styles.filterChipText, selectedBudget === value && styles.filterChipTextActive]}>{option}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </>
        ) : null}
      </View> : null}
      {localHomes.length || !nearbyHomes.length ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.housingCardRow} snapToInterval={housingCardWidth + 10} decelerationRate="fast">
        {localHomes.length ? (
          <>
            {(hasExactLocationSearch ? localHomes : localHomes.slice(0, 3)).map(renderHousingPostCard)}
            {localHomes.length >= 3 && !hasExactLocationSearch ? (
              <TouchableOpacity
                activeOpacity={0.88}
                style={[styles.exactLocationCard, { width: housingPosterWidth, height: housingCardHeight }]}
                onPress={onOpenSearch}
                accessibilityRole="button"
                accessibilityLabel="Search housing listings for an exact location"
              >
                <Image source={appAssets.housingSearchPoster} style={styles.exactLocationPoster} resizeMode="cover" />
              </TouchableOpacity>
            ) : null}
          </>
        ) : (
          <View style={styles.emptyCard}>
            {selectedCategory || selectedGender || selectedBudget || selectedNeed !== "need_place" ? (
              <>
                <Text style={styles.emptyTitle}>{language === "te" ? "ఈ వెతుకులాటకు సరిపోయే పోస్టులు లేవు" : "No matching housing posts"}</Text>
                <Text style={styles.emptyText}>{language === "te" ? "ఫిల్టర్లు మార్చండి లేదా ఇంకో ఏరియాలో చూడండి." : "Try changing your filters or searching another area."}</Text>
              </>
            ) : (
              <>
                <Text style={styles.emptyTitle}>{language === "te" ? "ఇక్కడ ఇంకా ఇళ్ల లిస్టింగ్‌లు లేవు" : "No homes listed here yet"}</Text>
                <Text style={styles.emptyText}>{language === "te" ? "ఇల్లు అద్దెకు ఇస్తున్నారా? మీరే మొదటి పోస్ట్ పెట్టండి." : "Have a room or home to rent? Be the first to list it."}</Text>
              </>
            )}
          </View>
        )}
      </ScrollView>
      ) : <Text style={styles.emptyText}>{language === "te" ? "ఈ ఏరియాలో ఇళ్లు దొరకలేదు." : "No homes found in this area."}</Text>}
      {nearbyHomes.length ? (
        <View>
          <Text style={styles.neighborhoodTitle}>{language === "te" ? "దగ్గర్లో ఉన్న ఇళ్లు" : "Nearby properties"}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.housingCardRow} snapToInterval={housingCardWidth + 10} decelerationRate="fast">
            {nearbyHomes.map(renderHousingPostCard)}
          </ScrollView>
        </View>
      ) : null}
      {neighborhoodBars.length ? (
        <View style={styles.neighborhoodPanel}>
          <View style={styles.neighborhoodHeader}>
            <View style={styles.neighborhoodHeaderCopy}>
              <Text style={styles.neighborhoodTitle}>Average rents in {neighborhoodCityName} neighborhoods</Text>
              <Text style={styles.neighborhoodMeta}>Typical monthly rent · Updated Sep 2026</Text>
            </View>
            <TouchableOpacity style={styles.neighborhoodViewAll} onPress={onOpenSearch} accessibilityRole="button" accessibilityLabel="View all neighborhoods">
              <Text style={styles.neighborhoodViewAllText}>View all</Text>
              <Text style={styles.neighborhoodViewAllArrow}>›</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.neighborhoodGraphRow}>
            {neighborhoodBars.map((locality, index) => (
              <TouchableOpacity key={`${locality.name}-${index}`} style={styles.neighborhoodGraphItem} onPress={() => onAreaSelect(locality.name)} activeOpacity={0.86}>
                <Text style={[styles.neighborhoodRent, { color: locality.color }]}>{locality.rentLabel}</Text>
                <View style={styles.neighborhoodBarWrap}>
                  <View style={[styles.neighborhoodBar, { height: locality.height, backgroundColor: locality.color }]}>
                    <Image source={locality.image} style={styles.neighborhoodBarImage} resizeMode="cover" />
                  </View>
                </View>
                <Text style={styles.neighborhoodName} numberOfLines={2}>{cleanLocalityName(locality.name, neighborhoodCityName) || locality.name}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.neighborhoodFindCard} onPress={onOpenSearch} activeOpacity={0.86}>
              <Text style={styles.neighborhoodFindText}>Find your neighborhood</Text>
              <Text style={styles.neighborhoodFindIcon}>⌕</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      ) : null}
      </> : null}

      <View style={styles.rentalSectionHeader}>
        <View style={styles.rentalSectionCopy}>
          <Text style={styles.rentalSectionEyebrow}>FairFares car rentals</Text>
          <Text style={styles.rentalSectionTitle}>{t("cheapCarRentals")}</Text>
        </View>
        <TouchableOpacity style={styles.rentalSectionAction} onPress={() => { onNeedSelect("rental_cars"); setMode("cheapCars"); }} activeOpacity={0.78} accessibilityRole="button" accessibilityLabel="View rental cars">
          <Text style={styles.rentalSectionActionText}>{t("viewCars")}</Text>
          <Text style={styles.rentalSectionArrow}>→</Text>
        </TouchableOpacity>
      </View>
      <RentalPromoCarousel onPress={() => { onNeedSelect("rental_cars"); setMode("cheapCars"); }} />
      {renderQuickLinks()}
        </>
      )}
      <Modal visible={Boolean(detailPost)} transparent animationType={linkedDetailPresentation ? "none" : "fade"} onRequestClose={closeHousingDetail}>
        <View style={styles.detailBackdrop}>
          <View style={styles.detailCard}>
            <View style={styles.detailHeader}>
              <Text style={styles.detailEyebrow}>Housing details</Text>
              <TouchableOpacity style={styles.detailClose} onPress={closeHousingDetail} accessibilityRole="button" accessibilityLabel="Close housing details">
                <Text style={styles.detailCloseText}>X</Text>
              </TouchableOpacity>
            </View>
            {detailPost ? (
              <ScrollView
                ref={detailScrollRef}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.detailContent}
                scrollEventThrottle={64}
                onContentSizeChange={(_width, height) => setDetailCanScrollMore(height > 560)}
                onScroll={(event) => {
                  const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
                  detailScrollOffsetRef.current = Math.max(0, contentOffset.y);
                  const nextCanScrollMore = contentOffset.y + layoutMeasurement.height < contentSize.height - 36;
                  setDetailCanScrollMore((current) => current === nextCanScrollMore ? current : nextCanScrollMore);
                }}
              >
                <Text style={styles.detailTitle}>{detailPost.title}</Text>
                <Text style={styles.detailMeta}>{detailPost.addressLabel || detailPost.location}</Text>
                <View style={styles.detailDescriptionCard}>
                  <Text style={styles.detailSectionTitle}>Description</Text>
                  <Text style={styles.detailDescription}>{detailPost.description || "No description yet."}</Text>
                </View>
                {detailImages.length ? (
                  <View style={styles.detailCarouselWrap} onLayout={handleDetailCarouselLayout}>
                    <ScrollView
                      ref={detailCarouselRef}
                      horizontal
                      pagingEnabled
                      showsHorizontalScrollIndicator={false}
                      style={styles.detailCarousel}
                      onMomentumScrollEnd={(event) => setDetailImageIndex(Math.round(event.nativeEvent.contentOffset.x / detailImageWidth))}
                    >
                      {detailImages.map((image, index) => {
                        const uri = absoluteAssetUrl(image);
                        const loadError = Boolean(detailImageErrors[uri]);
                        return (
                          <TouchableOpacity key={`${image}-${index}`} activeOpacity={0.92} onPress={() => openDetailPreviewImage(index)} accessibilityRole="imagebutton" accessibilityLabel="Open housing photo full screen">
                            <View style={[styles.detailImageFrame, { width: detailImageWidth }]}>
                              <Image
                                source={{ uri }}
                                style={styles.detailImage}
                                resizeMode="cover"
                                onError={() => markDetailImageError(uri)}
                              />
                              {loadError ? (
                                <View pointerEvents="none" style={styles.detailImageLoading}>
                                  <Text style={styles.detailImageErrorText}>Photo unavailable</Text>
                                </View>
                              ) : null}
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                    {detailImages.length > 1 ? (
                      <>
                        <View style={styles.detailImageDots}>
                          {detailImages.map((image, index) => (
                            <View key={`${image}-dot-${index}`} style={[styles.detailImageDot, index === detailImageIndex && styles.detailImageDotActive]} />
                          ))}
                        </View>
                        <TouchableOpacity
                          style={styles.detailImageNext}
                          onPress={showNextDetailImage}
                          activeOpacity={0.78}
                          accessibilityRole="button"
                          accessibilityLabel="Show next housing photo"
                        >
                          <BlurView intensity={55} tint="dark" style={styles.detailImageNextGlass}>
                            <Text style={styles.detailImageNextText}>›</Text>
                          </BlurView>
                        </TouchableOpacity>
                      </>
                    ) : null}
                  </View>
                ) : (
                  renderDetailImageFallback(detailPost)
                )}
                <TouchableOpacity style={[styles.detailMapCompact, isLight && styles.detailMapCompactLight]} onPress={() => openPostMap(detailPost)} activeOpacity={0.78} accessibilityRole="button" accessibilityLabel="Open housing location map">
                  <View style={[styles.detailMapIcon, isLight && styles.detailMapIconLight]}>
                    <Text style={styles.detailMapIconText}>⌖</Text>
                  </View>
                  <View style={styles.detailMapCopy}>
                    <Text style={[styles.detailMapTitle, isLight && styles.detailMapTitleLight]}>View on map</Text>
                    <Text style={[styles.detailMapText, isLight && styles.detailMapTextLight]} numberOfLines={1}>
                      {detailPost.locationApproximate
                        ? `Open ${detailPost.addressLabel || detailPost.streetAddress || detailPost.location} in maps`
                        : detailPost.distanceMiles !== null
                        ? `${detailPost.country === "IN" ? (detailPost.distanceMiles * 1.609344).toFixed(1) + " km" : detailPost.distanceMiles + " mi"} from ${distanceReference || detailPost.location}`
                        : "Open location in maps"}
                    </Text>
                  </View>
                  <View style={[styles.detailMapArrow, isLight && styles.detailMapArrowLight]}><Text style={[styles.detailMapChevron, isLight && styles.detailMapChevronLight]}>›</Text></View>
                </TouchableOpacity>
                <View style={styles.detailInfoCard}>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Type</Text><Text style={styles.detailInfoValue}>{detailPost.modeLabel}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Category</Text><Text style={styles.detailInfoValue}>{detailPost.categoryLabel}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Rent</Text><Text style={styles.detailInfoValue}>{detailPost.rent || "Open"}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Move-in</Text><Text style={styles.detailInfoValue}>{detailPost.moveIn || "Open"}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Bath</Text><Text style={styles.detailInfoValue}>{detailPost.bathroomType || "Open"}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Lease</Text><Text style={styles.detailInfoValue}>{detailPost.leaseTerm || "Flexible"}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Gender</Text><Text style={styles.detailInfoValue}>{detailPost.genderPreference || "Open"}</Text></View>
                  <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Roommates</Text><Text style={styles.detailInfoValue}>{detailPost.roommateCount || "Open"}</Text></View>
                  {detailPost.accommodates ? <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Accommodates</Text><Text style={styles.detailInfoValue}>{detailPost.accommodates}</Text></View> : null}
                  {detailPost.posterName ? <View style={styles.detailInfoRow}><Text style={styles.detailInfoLabel}>Posted by</Text><Text style={styles.detailInfoValue}>{detailPost.posterName}</Text></View> : null}
                </View>
                {detailPost.amenities?.length ? (
                  <View style={styles.detailAmenities}>
                    <Text style={styles.detailSectionTitle}>Amenities</Text>
                    <View style={styles.detailGrid}>
                      {detailPost.amenities.slice(0, 12).map((amenity) => <Text key={amenity} style={styles.detailFact}>{amenity}</Text>)}
                    </View>
                  </View>
                ) : null}
                <TouchableOpacity style={[styles.detailMessage, sentPostIds.includes(detailPost.id) && styles.detailMessageSent, detailPost.sample && styles.detailMessageDisabled, Number(detailPost.posterUserId) === Number(data?.user?.id || 0) && styles.detailManage]} onPress={() => {
                  const ownPost = Number(detailPost.posterUserId) === Number(data?.user?.id || 0);
                  if (ownPost && detailPost.sourceKind === "ASK_COMMUNITY") {
                    closeHousingDetail();
                    onOpenAskCommunity?.();
                    return;
                  }
                  if (ownPost) onManageHousingListing?.(detailPost);
                  else if (!detailPost.sample) onMessage(detailPost);
                }} disabled={detailPost.sample}>
                  <Text style={[styles.detailMessageText, Number(detailPost.posterUserId) === Number(data?.user?.id || 0) && styles.detailManageText]}>{detailPost.sample ? "Sample preview — no poster yet" : Number(detailPost.posterUserId) === Number(data?.user?.id || 0) ? detailPost.sourceKind === "ASK_COMMUNITY" ? "Manage in Ask" : "Edit listing" : sentPostIds.includes(detailPost.id) ? "✓ Message sent" : "Message"}</Text>
                </TouchableOpacity>
              </ScrollView>
            ) : null}
            {detailPost && detailCanScrollMore ? (
              <TouchableOpacity
                style={styles.detailScrollHint}
                onPress={() => detailScrollRef.current?.scrollTo({ y: detailScrollOffsetRef.current + 280, animated: true })}
                accessibilityRole="button"
                accessibilityLabel="Scroll housing details down"
              >
                <Text style={styles.detailScrollHintText}>⌄</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {detailPreviewImage ? (
        <View style={styles.detailPhotoBackdrop}>
          <TouchableOpacity style={styles.detailPhotoClose} onPress={() => { setDetailPhotoScales({}); setDetailPreviewImage(""); }} accessibilityLabel="Close housing photo">
            <Text style={styles.detailPhotoCloseText}>×</Text>
          </TouchableOpacity>
          {detailPreviewImage ? (
            <>
              <ScrollView
                ref={detailPreviewCarouselRef}
                horizontal
                pagingEnabled
                scrollEnabled={detailPhotoScale === 1}
                style={styles.detailPhotoPager}
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(event) => {
                  const nextIndex = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, viewportWidth));
                  setDetailPreviewImageIndex(nextIndex);
                  if (detailImages[nextIndex]) setDetailPreviewImage(absoluteAssetUrl(detailImages[nextIndex]));
                }}
              >
                {detailImages.map((image, index) => (
                  <View
                    key={`${image}-preview-${index}`}
                    style={[styles.detailPhotoPage, { width: viewportWidth, height: detailPhotoHeight }]}
                  >
                      <Image
                        source={{ uri: absoluteAssetUrl(image) }}
                        style={[styles.detailPhotoFull, { width: viewportWidth, height: detailPhotoHeight, transform: [{ scale: detailPhotoScales[index] || 1 }] }]}
                        resizeMode="contain"
                      />
                  </View>
                ))}
              </ScrollView>
              <View style={styles.detailPhotoZoomControls}>
                <TouchableOpacity
                  style={[styles.detailPhotoZoomButton, detailPhotoScale <= 1 && styles.detailPhotoZoomButtonDisabled]}
                  disabled={detailPhotoScale <= 1}
                  onPress={() => setDetailPhotoScales((values) => ({ ...values, [detailPreviewImageIndex]: Math.max(1, (values[detailPreviewImageIndex] || 1) - 0.5) }))}
                  accessibilityLabel="Zoom housing photo out"
                >
                  <Text style={styles.detailPhotoZoomButtonText}>−</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.detailPhotoZoomValue} onPress={() => setDetailPhotoScales((values) => ({ ...values, [detailPreviewImageIndex]: 1 }))} accessibilityLabel="Reset housing photo zoom">
                  <Text style={styles.detailPhotoZoomValueText}>{Math.round(detailPhotoScale * 100)}%</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.detailPhotoZoomButton, detailPhotoScale >= 3 && styles.detailPhotoZoomButtonDisabled]}
                  disabled={detailPhotoScale >= 3}
                  onPress={() => setDetailPhotoScales((values) => ({ ...values, [detailPreviewImageIndex]: Math.min(3, (values[detailPreviewImageIndex] || 1) + 0.5) }))}
                  accessibilityLabel="Zoom housing photo in"
                >
                  <Text style={styles.detailPhotoZoomButtonText}>+</Text>
                </TouchableOpacity>
              </View>
              {detailImages.length > 1 ? (
                <>
                  <TouchableOpacity style={[styles.detailPhotoNav, styles.detailPhotoNavLeft]} onPress={() => showDetailPreviewImage(detailPreviewImageIndex - 1)} accessibilityLabel="Previous housing photo"><Text style={styles.detailPhotoNavText}>‹</Text></TouchableOpacity>
                  <TouchableOpacity style={[styles.detailPhotoNav, styles.detailPhotoNavRight]} onPress={() => showDetailPreviewImage(detailPreviewImageIndex + 1)} accessibilityLabel="Next housing photo"><Text style={styles.detailPhotoNavText}>›</Text></TouchableOpacity>
                  <View style={styles.detailPhotoDots}>
                    {detailImages.map((image, index) => <View key={`${image}-preview-dot-${index}`} style={[styles.detailPhotoDot, index === detailPreviewImageIndex && styles.detailPhotoDotActive]} />)}
                  </View>
                </>
              ) : null}
            </>
          ) : null}
        </View>
          ) : null}
        </View>
      </Modal>
      {data?.user && !data.hasSubmittedHousingExperience && !cityExperienceSubmitted ? (
        <TouchableOpacity accessibilityRole="button" style={{ alignSelf: "center", padding: 14 }}
          onPress={() => { suppressStoreReview(); setCityExperienceModalOpen(true); }}>
          <Text style={styles.housingIntentSubtitle}>{language === "te" ? "ఇంటి వెతుకులాటపై అభిప్రాయం చెప్పండి" : "Give feedback on housing search"}</Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
    {renderRidePlannerModal()}
    {renderPickerModal()}
    </>
  );
}

const styles = StyleSheet.create({
  rideNegotiationOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 100, elevation: 100 },
  rideNegotiationBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.68)", alignItems: "center", justifyContent: "center", padding: 20 },
  rideNegotiationCard: { width: "100%", maxWidth: 430, borderRadius: 24, backgroundColor: "#17201d", borderWidth: 1, borderColor: "rgba(89,219,165,0.34)", padding: 20, gap: 10 },
  rideNegotiationHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  rideNegotiationEyebrow: { color: "#55d9a4", fontSize: 11, letterSpacing: 1.5, fontWeight: "900" },
  rideNegotiationTitle: { color: "#f6f8f7", fontSize: 21, lineHeight: 27, fontWeight: "900", marginTop: 4, maxWidth: 290 },
  rideNegotiationClose: { width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.09)", alignItems: "center", justifyContent: "center" },
  rideNegotiationCloseText: { color: "#f6f8f7", fontSize: 27, lineHeight: 29, fontWeight: "400", marginTop: -3 },
  rideNegotiationCopy: { color: "#abb9b3", fontSize: 13, lineHeight: 18, fontWeight: "600", marginBottom: 5 },
  rideNegotiationLabel: { color: "#dce7e2", fontSize: 13, fontWeight: "800", marginTop: 3 },
  rideNegotiationOptional: { color: "#8f9d97", fontWeight: "600" },
  rideNegotiationAmountRow: { height: 58, borderRadius: 14, borderWidth: 1, borderColor: "rgba(133,215,179,0.42)", backgroundColor: "#0f1513", flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 8 },
  rideNegotiationCurrency: { color: "#64e0ae", fontSize: 24, fontWeight: "900" },
  rideNegotiationAmountInput: { flex: 1, color: "#f8fbfa", fontSize: 22, fontWeight: "800", padding: 0 },
  rideNegotiationNoteInput: { minHeight: 82, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", backgroundColor: "#0f1513", color: "#f8fbfa", fontSize: 15, lineHeight: 20, padding: 13, textAlignVertical: "top" },
  rideSubmitHint: { color: "#b5c9c4", fontSize: 13, textAlign: "center", marginVertical: 6 },
  rideNegotiationSend: { height: 54, borderRadius: 16, backgroundColor: "#20c590", alignItems: "center", justifyContent: "center", marginTop: 6 },
  rideNegotiationSendDisabled: { opacity: 0.68 },
  rideNegotiationSendText: { color: "#06291f", fontSize: 16, fontWeight: "900" },
  rideEditorLoadingBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.68)", padding: 24 },
  rideEditorLoadingCard: { width: "100%", maxWidth: 360, minHeight: 170, alignItems: "center", justifyContent: "center", gap: 10, padding: 24, borderRadius: 24, borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", backgroundColor: "#111827" },
  rideEditorLoadingTitle: { color: "#f7f7f8", fontSize: 18, fontWeight: "900" },
  rideEditorLoadingCopy: { color: "#b6bac0", fontSize: 13, lineHeight: 18, textAlign: "center" },
  rideSuggestionLoading: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  rideOwnerLoadingCard: { minHeight: 160, alignItems: "center", justifyContent: "center", gap: 9, borderRadius: 18, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", backgroundColor: "rgba(255,255,255,0.06)", padding: 20 },
  rideOwnerLoadingTitle: { color: "#f7f7f8", fontSize: 17, fontWeight: "900" },
  rideOwnerLoadingCopy: { color: "#b6bac0", fontSize: 13, lineHeight: 18, textAlign: "center" },
  screen: { flex: 1, backgroundColor: theme.colors.bg },
  content: { padding: 14, paddingBottom: 112, gap: 20 },
  stickySearch: { backgroundColor: "rgba(10,10,12,0.68)", paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.line, overflow: "visible", zIndex: 20 },
  stickySearchLight: { backgroundColor: "#f3f4f6", borderBottomColor: "transparent" },
  stickySearchRaised: { borderBottomColor: "rgba(255,255,255,0.12)", shadowColor: "#000", shadowOpacity: 0.28, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 9 },
  stickySearchRaisedLight: { borderBottomColor: "rgba(15,23,42,0.06)", shadowOpacity: 0.06, elevation: 2 },
  stickySearchBlur: { ...StyleSheet.absoluteFillObject },
  stickySearchUnderBlur: { position: "absolute", left: 0, right: 0, bottom: -16, height: 18, opacity: 0.72 },
  searchBar: { backgroundColor: "#222522", borderWidth: 1, borderColor: "rgba(239,189,104,0.4)", borderRadius: 26, minHeight: 52, paddingLeft: 15, paddingRight: 6, flexDirection: "row", alignItems: "center", gap: 10, shadowColor: "#efbd68", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  searchBarLight: { backgroundColor: "#ffffff", borderColor: "rgba(15,23,42,0.07)", shadowColor: "#14251f", shadowOpacity: 0.09, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: Platform.OS === "android" ? 0 : 3 },
  searchIcon: { width: 23, height: 23 },
  searchText: { color: "#ffffff", flex: 1, fontSize: 15, fontWeight: "800" },
  searchTextLight: { color: "#344054", fontWeight: "600" },
  searchAction: { minWidth: 88, minHeight: 40, backgroundColor: "rgba(239,189,104,0.18)", borderWidth: 1, borderColor: "rgba(239,189,104,0.3)", borderRadius: 20, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  searchActionLight: { backgroundColor: "#43d3a2", borderColor: "#43d3a2" },
  searchActionText: { color: "#f4dfb7", fontWeight: "800", fontSize: 12 },
  searchActionTextLight: { color: "#063f2f" },
  segmentHouseIcon: { width: 20, height: 20, alignItems: "center", justifyContent: "flex-end" },
  segmentHouseRoof: {
    position: "absolute",
    top: 2,
    width: 13,
    height: 13,
    borderLeftWidth: 2,
    borderTopWidth: 2,
    transform: [{ rotate: "45deg" }]
  },
  segmentHouseBody: {
    width: 15,
    height: 12,
    borderWidth: 2,
    borderTopWidth: 0,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    alignItems: "center",
    justifyContent: "flex-end"
  },
  segmentHouseDoor: { width: 4, height: 6, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  segmentCarIcon: { width: 22, height: 18, alignItems: "center", justifyContent: "flex-end" },
  segmentCarCabin: {
    width: 12,
    height: 7,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4
  },
  segmentCarBody: { width: 19, height: 8, borderWidth: 2, borderRadius: 4, marginTop: -1 },
  segmentCarWheels: { width: 15, flexDirection: "row", justifyContent: "space-between", marginTop: -2 },
  segmentCarWheel: { width: 4, height: 4, borderRadius: 2 },
  quickHero: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(3,8,18,0.96)",
    padding: 14,
    gap: 9,
    overflow: "hidden"
  },
  quickHeroLight: { backgroundColor: "rgba(255,255,255,0.94)", borderColor: "rgba(255,255,255,0.8)", shadowColor: "#1c2735", shadowOpacity: 0.12, shadowRadius: 15, shadowOffset: { width: 0, height: 8 }, elevation: 5 },
  quickPill: {
    alignSelf: "flex-start",
    color: theme.colors.brand,
    backgroundColor: "rgba(24,184,132,0.18)",
    borderRadius: theme.radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    overflow: "hidden",
    fontSize: 11,
    textTransform: "uppercase",
    fontWeight: "800"
  },
  quickHeaderTitle: { color: theme.colors.text, fontSize: 16, lineHeight: 21, fontWeight: "600", maxWidth: 300 },
  quickHeaderTitleLight: { color: "#111827" },
  quickTitleAccent: { color: "#15e1ba" },
  quickTitleAccentLight: { color: "#078a72" },
  quickAnimatedWord: { color: "#ff3d6e", fontSize: 20, lineHeight: 25, fontWeight: "700", letterSpacing: 0 },
  quickCursor: { color: theme.colors.text, fontWeight: "400" },
  quickTextList: { gap: 4, paddingTop: 0 },
  quickTextLink: {
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.22)",
    paddingVertical: 7,
    flexDirection: "row",
    alignItems: "center",
    gap: 9
  },
  quickTextDot: { width: 8, height: 8, borderRadius: 4 },
  quickTextTitle: { color: theme.colors.text, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  quickTextTitleLight: { color: "#1f2937" },
  exportsImportsCard: {
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#071a12"
  },
  exportsImportsCardLight: { backgroundColor: "rgba(255,255,255,0.96)", borderColor: "rgba(255,255,255,0.8)", shadowColor: "#1c2735", shadowOpacity: 0.14, shadowRadius: 16, shadowOffset: { width: 0, height: 9 }, elevation: 6 },
  exportsImportsImageFrame: { width: "100%", aspectRatio: 1936 / 813, backgroundColor: "#06351f" },
  exportsImportsImage: { width: "100%", height: "100%" },
  exportsImportsCopy: { padding: 15, gap: 8 },
  exportsImportsBadge: {
    alignSelf: "flex-start",
    borderRadius: theme.radius.pill,
    backgroundColor: "rgba(255,190,0,0.16)",
    borderWidth: 1,
    borderColor: "rgba(255,190,0,0.46)",
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  exportsImportsBadgeText: { color: "#ffc329", fontSize: 11, lineHeight: 14, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
  exportsImportsTitle: { color: theme.colors.text, fontSize: 19, lineHeight: 24, fontWeight: "700" },
  exportsImportsTitleLight: { color: "#111827" },
  exportsImportsMeta: { color: theme.colors.soft, fontSize: 14, lineHeight: 20 },
  exportsImportsMetaLight: { color: "#5f6672" },
  exportsImportsButton: {
    minHeight: 46,
    marginTop: 3,
    borderRadius: theme.radius.pill,
    backgroundColor: "#f3b900",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18
  },
  exportsImportsButtonSent: { backgroundColor: "#168455" },
  exportsImportsButtonText: { color: "#07150e", fontSize: 15, lineHeight: 19, fontWeight: "800" },
  exportsImportsButtonTextSent: { color: "#ffffff" },
  exportsInfoBackdrop: { flex: 1, backgroundColor: "#020805", padding: 18, alignItems: "center", justifyContent: "center" },
  exportsInfoModal: {
    width: "100%",
    maxWidth: 560,
    height: "88%",
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "#071a12"
  },
  exportsInfoContent: { padding: 18, gap: 13 },
  exportsInfoHeader: { flexDirection: "row", alignItems: "center", gap: 11 },
  exportsInfoIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#168455", alignItems: "center", justifyContent: "center" },
  exportsInfoIconError: { backgroundColor: "#b94343" },
  exportsInfoIconText: { color: "#ffffff", fontSize: 22, fontWeight: "800" },
  exportsInfoHeadingCopy: { flex: 1, minWidth: 0 },
  exportsInfoEyebrow: { color: "#54d58b", fontSize: 11, lineHeight: 14, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.7 },
  exportsInfoEyebrowError: { color: "#ff8d8d" },
  exportsInfoTitle: { color: "#f8fafc", fontSize: 22, lineHeight: 27, fontWeight: "700" },
  exportsInfoClose: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  exportsInfoCloseText: { color: "#f8fafc", fontSize: 28, lineHeight: 30, fontWeight: "400" },
  exportsInfoLead: { color: "#f8fafc", fontSize: 15, lineHeight: 22 },
  exportsInfoSaving: { color: "#ffc329", fontSize: 13, lineHeight: 18, fontWeight: "700" },
  exportsInfoErrorNotice: { borderRadius: 14, padding: 13, gap: 6, backgroundColor: "rgba(185,67,67,0.13)", borderWidth: 1, borderColor: "rgba(255,105,105,0.42)" },
  exportsInfoErrorTitle: { color: "#ff9c9c", fontSize: 14, lineHeight: 18, fontWeight: "700" },
  exportsInfoErrorCopy: { color: "#cbd5e1", fontSize: 12, lineHeight: 17 },
  exportsInfoRetryButton: { alignSelf: "flex-start", borderRadius: theme.radius.pill, backgroundColor: "#ffffff", paddingHorizontal: 14, paddingVertical: 8, marginTop: 2 },
  exportsInfoRetryText: { color: "#161616", fontSize: 13, lineHeight: 16, fontWeight: "800" },
  exportsInfoNotice: { borderRadius: 14, padding: 13, gap: 5, backgroundColor: "rgba(255,190,0,0.10)", borderWidth: 1, borderColor: "rgba(255,190,0,0.38)" },
  exportsInfoNoticeTitle: { color: "#ffc329", fontSize: 15, lineHeight: 19, fontWeight: "700" },
  exportsInfoNoticeCopy: { color: "#cbd5e1", fontSize: 13, lineHeight: 19 },
  exportsInfoSectionTitle: { color: "#f8fafc", fontSize: 15, lineHeight: 19, fontWeight: "700", marginTop: 2 },
  exportsInfoBody: { color: "#cbd5e1", fontSize: 13, lineHeight: 20 },
  exportsInfoFootnote: { color: "#94a3b8", fontSize: 12, lineHeight: 18, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.12)", paddingTop: 12 },
  exportsInfoDoneButton: { minHeight: 46, borderRadius: theme.radius.pill, backgroundColor: "#f3b900", alignItems: "center", justifyContent: "center", paddingHorizontal: 18, marginTop: 2 },
  exportsInfoDoneText: { color: "#07150e", fontSize: 15, lineHeight: 19, fontWeight: "800" },
  cityExperienceEyebrow: { color: "#56d99c", fontSize: 10, lineHeight: 14, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 },
  cityExperienceProfileRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  cityExperienceAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: "#1a8f61", borderWidth: 3, borderColor: "#c9f5df", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  cityExperienceAvatarImage: { width: "100%", height: "100%" },
  cityExperienceAvatarInitials: { color: "#ffffff", fontSize: 16, lineHeight: 20, fontWeight: "900" },
  cityExperienceProfileCopy: { flex: 1, minWidth: 0, gap: 2 },
  cityExperienceName: { color: "#10231c", fontSize: 14, lineHeight: 18, fontWeight: "800" },
  cityExperienceCity: { color: "#52645d", fontSize: 11, lineHeight: 15, fontWeight: "600" },
  cityExperienceStars: { flexDirection: "row", alignItems: "center", gap: 4 },
  cityExperienceStarButton: { width: 36, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17, backgroundColor: "#edf2ef" },
  cityExperienceStar: { color: "#b8c2bd", fontSize: 22, lineHeight: 25 },
  cityExperienceStarActive: { color: "#f4b51e" },
  cityExperienceInput: { minHeight: 78, borderRadius: 14, borderWidth: 1, borderColor: "#d6e2dc", backgroundColor: "#ffffff", color: "#10231c", fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingVertical: 10 },
  cityExperienceSubmitRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  cityExperienceCount: { color: "#718078", fontSize: 10, lineHeight: 14 },
  cityExperienceSubmit: { borderRadius: 999, backgroundColor: "#16885b", paddingHorizontal: 15, paddingVertical: 10 },
  cityExperienceSubmitDisabled: { opacity: 0.55 },
  cityExperienceSubmitText: { color: "#ffffff", fontSize: 12, lineHeight: 15, fontWeight: "800" },
  cityExperienceStatus: { color: "#51645b", fontSize: 11, lineHeight: 16, fontWeight: "600" },
  cityExperienceModalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  cityExperienceModalCard: { width: "100%", maxWidth: 440, borderRadius: 24, backgroundColor: "#f7fbf8", padding: 18, gap: 14, borderWidth: 1, borderColor: "rgba(53,211,147,0.42)" },
  cityExperienceModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  cityExperienceModalTitle: { color: "#10231c", fontSize: 22, lineHeight: 27, fontWeight: "800", marginTop: 2 },
  cityExperienceModalClose: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#e6efea", alignItems: "center", justifyContent: "center" },
  cityExperienceModalCloseText: { color: "#263b33", fontSize: 27, lineHeight: 29, fontWeight: "500", marginTop: -2 },
  housingLanding: { gap: 16 },
  housingHero: { width: "auto", height: 370, marginTop: -14, marginHorizontal: -14, overflow: "hidden", backgroundColor: "#0b100f" },
  housingHeroImage: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%", opacity: .9 },
  // The original illustration remains present, but the shade eases it into
  // the dark Housing surface so it behaves like the Carpool hero rather than
  // reading as a separate bright card.
  housingHeroImageShade: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(7, 17, 14, .56)" },
  housingHeroGlow: { position: "absolute", width: 260, height: 260, borderRadius: 130, right: -95, top: -135, backgroundColor: "rgba(31, 204, 137, .24)" },
  housingHeroReviewPanel: { position: "absolute", left: "11%", right: "11%", top: 294, minHeight: 40, borderRadius: 13, backgroundColor: "rgba(14, 34, 27, .92)", borderWidth: 1, borderColor: "rgba(164, 238, 201, .14)", flexDirection: "row", alignItems: "center", paddingHorizontal: 6, paddingVertical: 3, gap: 5 },
  housingHeroReviewIcon: { width: 27, height: 27, borderRadius: 14, backgroundColor: "rgba(49, 218, 151, .16)", alignItems: "center", justifyContent: "center" },
  housingHeroReviewIconText: { fontSize: 14 },
  housingHeroReviewCopy: { flex: 1.1, minWidth: 0 },
  housingHeroReviewTitle: { color: "#dff5ea", fontSize: 8, lineHeight: 10, fontWeight: "900" },
  housingHeroReviewRating: { color: "#dff5ea", fontSize: 9, lineHeight: 11, fontWeight: "900" },
  housingHeroReviewMeta: { color: "#93aea2", fontSize: 6, lineHeight: 8, fontWeight: "700" },
  housingHeroRatingGroup: { flex: 0.88, minWidth: 0, alignItems: "center" },
  housingHeroRatingLabel: { color: "#8da89d", fontSize: 6, lineHeight: 8, fontWeight: "800" },
  housingHeroRatingValue: { color: "#dff5ea", fontSize: 10, lineHeight: 12, fontWeight: "900" },
  housingHeroRatingReviews: { color: "#8da89d", fontSize: 6, lineHeight: 8, fontWeight: "700" },
  housingHeroSearchHotspot: { position: "absolute", left: "11%", top: 178, width: "78%", height: 52, borderRadius: 999, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "rgba(255,255,255,.97)", paddingLeft: 13, paddingRight: 5, shadowColor: "#07153f", shadowOpacity: .16, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  housingHeroSearchPin: { width: 27, height: 27, borderRadius: 14, backgroundColor: "#d8f8e8", alignItems: "center", justifyContent: "center", marginRight: 6 },
  housingHeroSearchPinText: { color: "#09885d", fontSize: 19, lineHeight: 21, fontWeight: "900" },
  housingHeroSearchText: { flex: 1, color: "#496159", fontSize: 12, lineHeight: 15, fontWeight: "800" },
  housingHeroSearchButton: { height: 42, minWidth: 104, paddingHorizontal: 13, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: "#00a86b" },
  housingHeroSearchButtonText: { color: "#ffffff", fontSize: 14, lineHeight: 17, fontWeight: "900" },
  housingHeroCopy: { zIndex: 1, maxWidth: "82%" },
  housingHeroEyebrow: { color: "#66e2ac", fontSize: 10, lineHeight: 13, letterSpacing: 1.5, fontWeight: "900" },
  housingHeroTitle: { color: "#f0faf4", fontSize: 30, lineHeight: 36, fontWeight: "700", letterSpacing: -0.55, marginTop: 4 },
  housingHeroSubtitle: { color: "#a9c1b5", fontSize: 13, lineHeight: 18, fontWeight: "400", marginTop: 5 },
  housingHeroBadge: { position: "absolute", top: 18, right: 18, zIndex: 1, transform: [{ rotate: "-6deg" }], alignItems: "flex-end" },
  housingHeroBadgeText: { color: "#07153f", fontSize: 18, lineHeight: 21, fontWeight: "900", fontFamily: Platform.select({ ios: "Marker Felt", android: "sans-serif-condensed", default: undefined }) },
  housingHeroScribble: { width: 86, height: 5, borderRadius: 999, backgroundColor: "#14c9c8", marginTop: 5, transform: [{ rotate: "-3deg" }] },
  housingHeroTestimonialsViewport: { position: "absolute", left: 18, right: 18, bottom: 18, height: 74, zIndex: 2, overflow: "hidden" },
  housingHeroTestimonialsScroll: { flex: 1 },
  housingHeroTestimonialCard: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 6 },
  housingHeroTestimonialAvatar: { width: 42, height: 42, borderRadius: 21, overflow: "hidden", backgroundColor: "#12355b", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.78)" },
  housingHeroTestimonialInitials: { color: "#fff", fontSize: 10, lineHeight: 12, fontWeight: "900" },
  housingHeroTestimonialEmoji: { fontSize: 18, lineHeight: 22 },
  housingHeroTestimonialCopy: { flex: 1, minWidth: 0, gap: 1 },
  housingHeroTestimonialTopline: { flexDirection: "row", alignItems: "center", gap: 6 },
  housingHeroTestimonialName: { flex: 1, minWidth: 0, color: "#07153f", fontSize: 12, lineHeight: 15, fontWeight: "900" },
  housingHeroTestimonialCity: { maxWidth: 105, color: "#4f5f77", fontSize: 10, lineHeight: 13, fontWeight: "800" },
  housingHeroTestimonialStars: { flexDirection: "row", alignItems: "center", gap: 1, marginTop: 1 },
  housingHeroTestimonialStar: { color: "rgba(79,95,119,0.26)", fontSize: 11, lineHeight: 13, fontWeight: "900" },
  housingHeroTestimonialStarActive: { color: "#f59e0b" },
  housingHeroTestimonialText: { color: "#3e4a63", fontSize: 11, lineHeight: 14, fontWeight: "800" },
  housingHeroReviewDots: { position: "absolute", left: 52, bottom: 0, flexDirection: "row", alignItems: "center", gap: 4 },
  housingHeroReviewDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: "rgba(7,21,63,0.20)" },
  housingHeroReviewDotActive: { width: 13, backgroundColor: "#14c9c8" },
  housingIntentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  housingIntentHeading: { flex: 1, color: theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.2 },
  housingIntentViewAll: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, borderRadius: 999, backgroundColor: "#19352c" },
  housingIntentViewAllText: { color: "#bdeed7", fontSize: 13, fontWeight: "800" },
  housingIntentViewAllArrow: { color: "#75dfad", fontSize: 24, lineHeight: 25, fontWeight: "600", marginTop: -2 },
  housingIntentGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  housingIntentCard: { width: "48.3%", minHeight: 118, borderRadius: 18, borderWidth: 1, borderColor: "rgba(136, 213, 174, .18)", padding: 12, overflow: "hidden", backgroundColor: "#14211b" },
  housingIntentCardActive: { transform: [{ scale: 0.985 }] },
  housingIntentIcon: { width: 34, height: 34, marginBottom: 3 },
  housingIntentCopy: { marginTop: "auto", paddingRight: 24 },
  housingIntentTitle: { color: "#f4fbf7", fontSize: 14, lineHeight: 18, fontWeight: "800", letterSpacing: -0.15, flexShrink: 1 },
  housingIntentSubtitle: { color: "#9bb5a8", fontSize: 10, lineHeight: 13, marginTop: 2, fontWeight: "600", flexShrink: 1 },
  housingIntentArrow: { position: "absolute", right: 10, bottom: 10, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(236, 255, 246, .08)" },
  housingIntentArrowText: { color: "#7be1b1", fontSize: 22, lineHeight: 24, fontWeight: "700", marginTop: -3 },
  listingSectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  housingRefreshNotice: { alignItems: "center", backgroundColor: theme.colors.panel, borderColor: theme.colors.line, borderRadius: theme.radius.pill, borderWidth: 1, flexDirection: "row", gap: 8, justifyContent: "center", marginBottom: 10, paddingHorizontal: 12, paddingVertical: 8 },
  housingRefreshNoticeText: { color: theme.colors.muted, fontSize: 12, fontWeight: "700" },
  listingSectionTitle: { flex: 1, minWidth: 0, color: theme.colors.text, ...theme.typography.sectionTitle },
  housingCardRow: { gap: 12, paddingLeft: 10, paddingRight: 20, paddingTop: 4, paddingBottom: 22, alignItems: "flex-start" },
  exactLocationCard: { borderRadius: theme.radius.lg, backgroundColor: "#0b241d", overflow: "hidden" },
  exactLocationPoster: { width: "100%", height: "100%" },
  emptyCard: { width: 286, minHeight: 170, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.colors.line, padding: theme.spacing.md, justifyContent: "center" },
  emptyTitle: { color: theme.colors.text, fontSize: 17, fontWeight: "700" },
  emptyText: { color: theme.colors.muted, marginTop: 8 },
  filterPanel: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.colors.line, padding: 10, gap: 7 },
  filterHeader: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: theme.colors.panel },
  filterGlyph: { color: "#8b5cff", fontSize: 17, lineHeight: 18, fontWeight: "800" },
  filterHeaderTitle: { color: theme.colors.text, fontSize: 13, fontWeight: "600" },
  filterHeaderMeta: { color: theme.colors.muted, fontSize: 11, fontWeight: "500" },
  filterTitle: { color: theme.colors.muted, fontSize: 10, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.8 },
  filterRow: { gap: 6, paddingRight: theme.spacing.md },
  filterChip: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.colors.bg },
  filterChipActive: { backgroundColor: theme.colors.text, borderColor: theme.colors.text },
  filterChipText: { color: theme.colors.soft, fontSize: 12, fontWeight: "600" },
  filterChipTextActive: { color: theme.colors.bg },
  housingRentalPromo: {
    width: "100%",
    aspectRatio: 1522 / 440,
    borderRadius: 8,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "#fff7ee"
  },
  housingRentalPromoImage: {
    width: "100%",
    height: "100%"
  },
  rentalSectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: theme.spacing.sm,
    gap: 12
  },
  rentalSectionCopy: { flex: 1, minWidth: 0 },
  rentalSectionEyebrow: { color: theme.colors.accent, fontSize: 11, lineHeight: 14, fontWeight: "700", letterSpacing: 1.5, textTransform: "uppercase" },
  rentalSectionTitle: { color: theme.colors.text, fontSize: 20, lineHeight: 25, fontWeight: "700", flexShrink: 1 },
  rentalSectionAction: { alignItems: "center", justifyContent: "center", backgroundColor: "#117a58", borderColor: "#0d684b", borderRadius: theme.radius.pill, borderWidth: 1, flexDirection: "row", gap: 5, minHeight: 44, minWidth: 104, paddingHorizontal: 15, shadowColor: "#0b5b42", shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  rentalSectionActionText: { color: "#ffffff", fontSize: 12, fontWeight: "900" },
  rentalSectionArrow: { color: "#ffffff", fontSize: 18, lineHeight: 20, fontWeight: "700" },
  rentalCarouselShell: {
    width: "100%",
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#07090d",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    shadowColor: "#000000",
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6
  },
  rentalCarouselSlide: {
    aspectRatio: 2.8,
    overflow: "hidden",
    backgroundColor: "#07090d"
  },
  rentalCarouselImage: { width: "100%", height: "100%" },
  rentalCarouselDots: {
    alignItems: "center",
    alignSelf: "center",
    backgroundColor: "rgba(7,29,73,0.82)",
    borderRadius: 999,
    bottom: 8,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 6,
    position: "absolute"
  },
  rentalCarouselDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.45)" },
  rentalCarouselDotActive: { width: 18, backgroundColor: "#ffffff" },
  rentalPromoPoster: {
    width: "100%",
    aspectRatio: 1522 / 440,
    borderRadius: 8,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "#fff7ee"
  },
  rentalPromoImage: {
    width: "100%",
    height: "100%"
  },
  carOverview: { minHeight: 360, borderRadius: theme.radius.lg, overflow: "hidden", borderWidth: 1, borderColor: theme.colors.line },
  carOverviewImage: { borderRadius: theme.radius.lg },
  carShade: { flex: 1, padding: theme.spacing.lg, justifyContent: "space-between", backgroundColor: "rgba(0,0,0,0.48)", gap: theme.spacing.md },
  carTitle: { color: theme.colors.text, fontSize: 29, lineHeight: 33, fontWeight: "900", maxWidth: 250 },
  carMeta: { color: theme.colors.soft, fontWeight: "900", lineHeight: 20, maxWidth: 280 },
  carPhone: { color: theme.colors.green, fontWeight: "900", fontSize: 16 },
  carFeatureRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  carFeature: { color: theme.colors.text, backgroundColor: "rgba(0,0,0,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 7, overflow: "hidden", fontWeight: "900", fontSize: 12 },
  carBottomRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", gap: theme.spacing.md },
  bookNow: { backgroundColor: theme.colors.accent, borderRadius: theme.radius.md, paddingHorizontal: 20, paddingVertical: 13 },
  bookNowText: { color: theme.colors.text, fontWeight: "900", textTransform: "uppercase" },
  carSearchPanel: {
    backgroundColor: "rgba(24,24,27,0.72)",
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    padding: theme.spacing.md,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.36,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 }
  },
  carSearchPanelLight: { backgroundColor: "rgba(255,255,255,0.92)", borderColor: "rgba(255,255,255,0.72)", shadowColor: "#101828", shadowOpacity: 0.14, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  carSearchTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900" },
  carFieldLabel: { color: theme.colors.muted, fontSize: 12, fontWeight: "900", textTransform: "uppercase" },
  carSearchInput: { backgroundColor: "rgba(255,255,255,0.1)", color: theme.colors.text, borderRadius: theme.radius.md, borderWidth: 1, borderColor: "rgba(239,189,104,0.34)", minHeight: 50, paddingHorizontal: 13, fontSize: 14, fontWeight: "800" },
  carSearchInputLight: { backgroundColor: "rgba(248,250,252,0.94)", borderColor: "rgba(15,23,42,0.12)" },
  carSelectInput: { backgroundColor: "rgba(255,255,255,0.08)", borderRadius: theme.radius.md, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, justifyContent: "center" },
  carInputLight: { backgroundColor: "rgba(240,242,245,0.82)", borderColor: "rgba(255,255,255,0.58)" },
  carSelectValue: { color: theme.colors.text, fontSize: 15, fontWeight: "900" },
  carSelectMeta: { color: theme.colors.muted, fontSize: 11, fontWeight: "800", marginTop: 2 },
  carTwoCol: { flexDirection: "row", gap: 10 },
  carTwoColField: { flex: 1 },
  carEstimateBox: { backgroundColor: "rgba(255,255,255,0.08)", borderRadius: theme.radius.md, minHeight: 56, paddingHorizontal: 13, paddingVertical: 9, justifyContent: "center" },
  carEstimateValue: { color: theme.colors.text, fontWeight: "900", fontSize: 14 },
  carEstimateMeta: { color: theme.colors.green, fontWeight: "900", fontSize: 12, marginTop: 2 },
  carRateNote: { borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", backgroundColor: "rgba(40,82,255,0.10)", borderRadius: theme.radius.md, padding: 12, gap: 3 },
  carRateNoteLight: { backgroundColor: "rgba(232,240,255,0.88)", borderColor: "rgba(37,99,235,0.18)" },
  carRateNoteTitle: { color: theme.colors.text, fontWeight: "900" },
  carRateNoteText: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: "800" },
  carSearchButton: { backgroundColor: "rgba(79,124,255,0.68)", borderWidth: 1, borderColor: "rgba(143,174,255,0.34)", borderRadius: theme.radius.pill, minHeight: 48, alignItems: "center", justifyContent: "center" },
  carSearchButtonText: { color: "#ffffff", fontWeight: "900", fontSize: 15 },
  carList: { gap: theme.spacing.md },
  carMiniCard: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.colors.line, overflow: "hidden" },
  carMiniCardLight: {
    backgroundColor: "rgba(255,255,255,0.96)",
    borderColor: "rgba(255,255,255,0.92)",
    shadowColor: "#172033",
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 9 },
    elevation: 7
  },
  carMiniCardLowest: { borderColor: "#d99a18", borderWidth: 1.5 },
  carMiniCardActive: { borderColor: theme.colors.blue },
  carMiniImage: { width: "100%", height: 150 },
  carMiniBody: { padding: theme.spacing.md, gap: 6 },
  carMiniLowestLabel: { color: "#e8a617", fontSize: 11, lineHeight: 14, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase" },
  carMiniTitle: { color: theme.colors.text, fontSize: 17, fontWeight: "900" },
  carMiniMeta: { color: theme.colors.muted, fontSize: 14, fontWeight: "800" },
  carMiniRateLead: { alignSelf: "flex-start", backgroundColor: "rgba(76, 207, 128, 0.14)", borderColor: "rgba(76, 207, 128, 0.5)", borderRadius: 12, borderWidth: 1, gap: 1, paddingHorizontal: 9, paddingVertical: 6 },
  carMiniRateTier: { color: theme.colors.green, fontSize: 10, fontWeight: "900", letterSpacing: 0.8, textTransform: "uppercase" },
  carMiniPrice: { color: theme.colors.green, fontSize: 21, fontWeight: "900" },
  carMiniBasePrice: { color: theme.colors.muted, fontSize: 12, fontWeight: "700", marginTop: -3 },
  carMiniStruckPrice: { textDecorationLine: "line-through" },
  carMiniSavings: { color: theme.colors.soft, fontSize: 12, fontWeight: "800" },
  carMiniAction: { color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.blue, borderRadius: theme.radius.pill, paddingHorizontal: 14, paddingVertical: 8, overflow: "hidden", fontWeight: "900", alignSelf: "flex-start", marginTop: 4 },
  checkoutScreen: { flex: 1, backgroundColor: theme.colors.bg },
  checkoutScreenLight: { backgroundColor: "#f4f6f8" },
  checkoutContent: { padding: theme.spacing.md, paddingTop: 54, paddingBottom: 120, gap: theme.spacing.md },
  checkoutHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  checkoutClose: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: theme.colors.line, alignItems: "center", justifyContent: "center" },
  checkoutCloseLight: { backgroundColor: "#ffffff", borderColor: "#d9dee5" },
  checkoutCloseText: { color: theme.colors.text, fontWeight: "900", fontSize: 18 },
  rentalReviewPanel: { backgroundColor: "rgba(17,24,39,0.88)", borderRadius: theme.radius.lg, borderWidth: 1, borderColor: "rgba(80,124,255,0.72)", padding: theme.spacing.md, gap: 10 },
  rentalReviewPanelLight: { backgroundColor: "#ffffff", borderColor: "#d9e1ed", shadowColor: "#172033", shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  reviewEyebrow: { color: theme.colors.accent, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
  reviewTitle: { color: theme.colors.text, fontSize: 24, fontWeight: "900" },
  reviewCarTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900" },
  reviewMeta: { color: theme.colors.muted, fontSize: 13, fontWeight: "800", lineHeight: 18 },
  reviewMetaLight: { color: "#667085" },
  reviewGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  reviewItem: { width: "48%", color: theme.colors.soft, backgroundColor: "rgba(255,255,255,0.06)", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontWeight: "800" },
  reviewItemLight: { color: "#344054", backgroundColor: "#f2f4f7", borderWidth: 1, borderColor: "#e4e7ec" },
  reviewTotal: { color: theme.colors.green, fontSize: 19, fontWeight: "900" },
  reviewSavings: { color: theme.colors.green, backgroundColor: "rgba(34,197,94,0.12)", borderRadius: theme.radius.md, paddingHorizontal: 12, paddingVertical: 10, fontWeight: "900" },
  reviewInfoCard: { backgroundColor: "rgba(255,255,255,0.06)", borderRadius: theme.radius.md, borderWidth: 1, borderColor: "rgba(255,255,255,0.10)", padding: 12, gap: 8 },
  reviewInfoCardLight: { backgroundColor: "#f8fafb", borderColor: "#dfe4ea" },
  reviewInfoTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "900" },
  reviewInput: { backgroundColor: "rgba(255,255,255,0.08)", color: theme.colors.text, borderRadius: theme.radius.md, minHeight: 48, paddingHorizontal: 13, fontWeight: "800" },
  reviewInputLight: { backgroundColor: "#ffffff", borderWidth: 1, borderColor: "#d9dee5", color: "#101828" },
  reviewActions: { flexDirection: "row", gap: 10 },
  reviewHoldButton: { flex: 1, backgroundColor: theme.colors.accent, borderRadius: theme.radius.md, paddingVertical: 13, alignItems: "center" },
  reviewHoldText: { color: "#ffffff", fontWeight: "900", textTransform: "uppercase" },
  reviewHoldMeta: { color: "#ffffff", fontSize: 11, fontWeight: "800", marginTop: 2 },
  reviewFullButton: { flex: 1, backgroundColor: theme.colors.text, borderRadius: theme.radius.md, paddingVertical: 13, alignItems: "center" },
  reviewFullText: { color: theme.colors.bg, fontWeight: "900", textTransform: "uppercase" },
  reviewFullMeta: { color: "#555", fontSize: 11, fontWeight: "900", marginTop: 2 },
  reviewPolicy: { color: theme.colors.soft, fontSize: 13, lineHeight: 18, fontWeight: "700" },
  reviewPolicyLight: { color: "#667085" },
  pickerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.48)", padding: theme.spacing.md, justifyContent: "center" },
  pickerCard: { maxHeight: "78%", backgroundColor: "#202329", borderRadius: 24, borderWidth: 1, borderColor: "#414750", padding: theme.spacing.md, gap: theme.spacing.md },
  pickerCardLight: { backgroundColor: "#ffffff", borderColor: "#e1e6ea" },
  pickerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pickerTitle: { color: "#f7f9fa", fontSize: 20, fontWeight: "800" },
  pickerTitleLight: { color: "#14202a" },
  pickerClose: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#343a43", alignItems: "center", justifyContent: "center" },
  pickerCloseLight: { backgroundColor: "#eff2f4" },
  pickerCloseText: { color: "#f7f9fa", fontSize: 24, lineHeight: 28, fontWeight: "600" },
  pickerCloseTextLight: { color: "#344454" },
  pickerList: { gap: 8 },
  pickerOption: { minHeight: 48, borderRadius: theme.radius.md, borderWidth: 1, borderColor: "#4a515b", backgroundColor: "#2b3038", paddingHorizontal: 14, paddingVertical: 10, justifyContent: "center" },
  pickerOptionLight: { borderColor: "#dfe6e9", backgroundColor: "#f7f9fa" },
  pickerOptionActive: { backgroundColor: "#0b9c74", borderColor: "#0b9c74" },
  pickerOptionDisabled: { opacity: 0.35 },
  pickerOptionText: { color: "#f7f9fa", fontSize: 15, lineHeight: 20, fontWeight: "700" },
  pickerOptionTextLight: { color: "#20303c" },
  pickerOptionTextActive: { color: "#ffffff" },
  pickerOptionTextDisabled: { color: theme.colors.muted },
  calendarGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  calendarCell: { width: "31%", minHeight: 66, borderRadius: theme.radius.md, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(255,255,255,0.06)", padding: 8, justifyContent: "center" },
  calendarCellLight: { borderColor: "#dfe6e9", backgroundColor: "#f7f9fa" },
  calendarDateText: { color: theme.colors.muted, fontSize: 11, marginTop: 3, fontWeight: "800" },
  roomTypeRow: { flexDirection: "row", justifyContent: "space-between" },
  roomType: { alignItems: "center", gap: 10, flex: 1 },
  roomCircle: { width: 76, height: 76, borderRadius: 38, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  roomCircleActive: { borderWidth: 2, borderColor: theme.colors.brand },
  roomIcon: { width: 50, height: 50 },
  roomLabel: { color: theme.colors.soft, fontWeight: "700", fontSize: 14 },
  neighborhoodPanel: { borderRadius: 20, backgroundColor: "#ffffff", borderWidth: 1, borderColor: "#e7ecf3", paddingTop: 12, paddingBottom: 14, shadowColor: "#0f172a", shadowOpacity: 0.10, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 4, overflow: "hidden" },
  neighborhoodHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 14, marginBottom: 8 },
  neighborhoodHeaderCopy: { flex: 1, minWidth: 0 },
  neighborhoodTitle: { color: "#07153f", fontSize: 16, lineHeight: 19, fontWeight: "900", letterSpacing: -0.2 },
  neighborhoodMeta: { color: "#667085", fontSize: 10, lineHeight: 13, fontWeight: "800", marginTop: 1 },
  neighborhoodViewAll: { minHeight: 34, flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, backgroundColor: "#ffffff", borderWidth: 1, borderColor: "#d9e1ed", paddingHorizontal: 12 },
  neighborhoodViewAllText: { color: "#07153f", fontSize: 12, lineHeight: 14, fontWeight: "900" },
  neighborhoodViewAllArrow: { color: "#07153f", fontSize: 22, lineHeight: 24, fontWeight: "700", marginTop: -2 },
  neighborhoodGraphRow: { alignItems: "flex-end", gap: 9, paddingLeft: 12, paddingRight: 14, paddingTop: 2 },
  neighborhoodGraphItem: { width: 64, alignItems: "center", justifyContent: "flex-end" },
  neighborhoodRent: { fontSize: 12, lineHeight: 15, fontWeight: "900", marginBottom: 5 },
  neighborhoodBarWrap: { height: 96, justifyContent: "flex-end", alignItems: "center" },
  neighborhoodBar: { width: 48, borderTopLeftRadius: 12, borderTopRightRadius: 12, overflow: "hidden", justifyContent: "flex-end", shadowColor: "#07153f", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  neighborhoodBarImage: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%", opacity: 0.70 },
  neighborhoodName: { color: "#07153f", fontSize: 9, lineHeight: 10.5, fontWeight: "900", textAlign: "center", marginTop: 4, minHeight: 22 },
  neighborhoodFindCard: { width: 66, height: 128, borderRadius: 16, borderWidth: 1, borderColor: "#e5eaf2", backgroundColor: "#f7fbff", alignItems: "center", justifyContent: "center", paddingHorizontal: 7, gap: 5, marginLeft: 2 },
  neighborhoodFindText: { color: "#07153f", fontSize: 9, lineHeight: 11, fontWeight: "900", textAlign: "center", transform: [{ rotate: "-8deg" }] },
  neighborhoodFindIcon: { color: "#16a37a", fontSize: 26, lineHeight: 28, fontWeight: "900" },
  detailBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.74)", paddingHorizontal: theme.spacing.sm, paddingTop: Platform.OS === "ios" ? 54 : theme.spacing.md, paddingBottom: theme.spacing.md, justifyContent: "center" },
  detailCard: { maxHeight: "94%", backgroundColor: theme.colors.panel, borderRadius: 28, borderWidth: 1, borderColor: theme.colors.line, overflow: "hidden" },
  detailHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: theme.spacing.md, borderBottomWidth: 1, borderBottomColor: theme.colors.line },
  detailEyebrow: { color: theme.colors.accent, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
  detailClose: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  detailCloseText: { color: theme.colors.text, fontWeight: "900" },
  detailContent: { padding: theme.spacing.md, paddingBottom: 48, gap: theme.spacing.md },
  detailCarouselWrap: { width: "100%", borderRadius: theme.radius.md, overflow: "hidden", backgroundColor: "#202a25" },
  detailCarousel: { width: "100%" },
  detailImageFrame: { height: 210, borderRadius: theme.radius.md, overflow: "hidden", backgroundColor: "#202a25" },
  detailImage: { width: "100%", height: "100%" },
  detailImageLoading: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(12,18,17,0.48)" },
  detailImageErrorText: { color: theme.colors.soft, fontSize: 13, fontWeight: "800" },
  detailImageDots: { position: "absolute", bottom: 12, alignSelf: "center", flexDirection: "row", gap: 6, backgroundColor: "rgba(0,0,0,0.48)", borderRadius: theme.radius.pill, paddingHorizontal: 9, paddingVertical: 7 },
  detailImageDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.48)" },
  detailImageDotActive: { width: 16, backgroundColor: "#ffffff" },
  detailImageNext: { position: "absolute", right: 12, top: "50%", width: 44, height: 44, marginTop: -22, borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.58)", backgroundColor: "rgba(10,18,15,0.34)" },
  detailImageNextGlass: { flex: 1, alignItems: "center", justifyContent: "center" },
  detailImageNextText: { color: "#ffffff", fontSize: 36, lineHeight: 38, fontWeight: "500", marginTop: -3 },
  detailImageFallback: { width: "100%", minHeight: 190, borderRadius: theme.radius.md, backgroundColor: "#202a25", alignItems: "center", justifyContent: "center", padding: 22, gap: 8 },
  detailImageFallbackIcon: { fontSize: 38, lineHeight: 42 },
  detailImageFallbackTitle: { color: "#ffffff", fontSize: 22, lineHeight: 27, fontWeight: "900", textAlign: "center" },
  detailImageFallbackCopy: { color: "#c7d0cb", fontSize: 14, lineHeight: 20, fontWeight: "700", textAlign: "center", maxWidth: 420 },
  detailTitle: { color: theme.colors.text, fontSize: 21, lineHeight: 25, fontWeight: "700" },
  detailMeta: { color: theme.colors.muted, fontSize: 14, fontWeight: "600" },
  detailDescriptionCard: { backgroundColor: "rgba(255,255,255,0.045)", borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.lg, padding: theme.spacing.md, gap: 8 },
  detailMapCompact: { minHeight: 70, backgroundColor: "rgba(13,31,26,0.82)", borderWidth: 1, borderColor: "rgba(64,201,148,0.28)", borderRadius: 18, paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 11, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  detailMapCompactLight: { backgroundColor: "rgba(255,255,255,0.96)", borderColor: "#dce7e2", shadowColor: "#173c30", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  detailMapIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(31,201,139,0.15)" },
  detailMapIconLight: { backgroundColor: "#e1f8ee" },
  detailMapIconText: { color: theme.colors.green, fontSize: 27, lineHeight: 30, fontWeight: "800" },
  detailMapCopy: { flex: 1, minWidth: 0 },
  detailMapTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "800" },
  detailMapTitleLight: { color: "#17231f" },
  detailMapText: { color: theme.colors.green, fontSize: 12.5, fontWeight: "700", marginTop: 3 },
  detailMapTextLight: { color: "#16865f" },
  detailMapArrow: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.07)" },
  detailMapArrowLight: { backgroundColor: "#f0f4f2" },
  detailMapChevron: { color: theme.colors.text, fontSize: 25, lineHeight: 27, fontWeight: "500", marginTop: -2 },
  detailMapChevronLight: { color: "#356052" },
  detailDescription: { color: theme.colors.soft, fontSize: 15, lineHeight: 22, fontWeight: "500" },
  detailInfoCard: { backgroundColor: "rgba(255,255,255,0.055)", borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.lg, overflow: "hidden" },
  detailInfoRow: { minHeight: 43, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.08)" },
  detailInfoLabel: { flexShrink: 0, color: theme.colors.muted, fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.4 },
  detailInfoValue: { flex: 1, color: theme.colors.soft, fontSize: 14, fontWeight: "700", textAlign: "right" },
  detailGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  detailFact: { color: theme.colors.soft, backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 7, fontWeight: "600" },
  detailAmenities: { gap: 8 },
  detailSectionTitle: { color: theme.colors.text, fontSize: 16, fontWeight: "900" },
  detailMessage: { backgroundColor: theme.colors.accent, borderRadius: theme.radius.pill, alignItems: "center", paddingVertical: 13 },
  detailMessageSent: { backgroundColor: theme.colors.green },
  detailMessageDisabled: { backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  detailManage: { backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.brand },
  detailManageText: { color: theme.colors.text },
  detailMessageText: { color: "#ffffff", fontSize: 16, fontWeight: "700" },
  detailScrollHint: { position: "absolute", bottom: 10, alignSelf: "center", width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(9,13,18,0.88)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.28, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 12 },
  detailScrollHintText: { color: "#fff", fontSize: 30, lineHeight: 32, fontWeight: "900", marginTop: -7 },
  detailPhotoBackdrop: { ...StyleSheet.absoluteFillObject, zIndex: 50, elevation: 50, backgroundColor: "rgba(0,0,0,0.96)", paddingTop: Platform.OS === "ios" ? 54 : 24, paddingBottom: Platform.OS === "ios" ? 34 : 18, paddingHorizontal: 10 },
  detailPhotoClose: { position: "absolute", top: Platform.OS === "ios" ? 54 : 24, right: 14, width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center", zIndex: 3 },
  detailPhotoCloseText: { color: "#fff", fontSize: 30, lineHeight: 32, marginTop: -2 },
  detailPhotoPager: { flex: 1, marginHorizontal: -10 },
  detailPhotoPage: { alignItems: "center", justifyContent: "center" },
  detailPhotoFull: { maxWidth: "100%" },
  detailPhotoZoomControls: { position: "absolute", top: Platform.OS === "ios" ? 58 : 28, alignSelf: "center", zIndex: 4, flexDirection: "row", alignItems: "center", gap: 6, padding: 5, borderRadius: theme.radius.pill, backgroundColor: "rgba(20,24,23,0.76)", borderWidth: 1, borderColor: "rgba(255,255,255,0.2)" },
  detailPhotoZoomButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" },
  detailPhotoZoomButtonDisabled: { opacity: 0.34 },
  detailPhotoZoomButtonText: { color: "#fff", fontSize: 24, lineHeight: 27, fontWeight: "700" },
  detailPhotoZoomValue: { minWidth: 54, height: 38, alignItems: "center", justifyContent: "center", paddingHorizontal: 7 },
  detailPhotoZoomValueText: { color: "#fff", fontSize: 12, lineHeight: 16, fontWeight: "900" },
  detailPhotoNav: { position: "absolute", top: "50%", width: 48, height: 48, marginTop: -24, borderRadius: 24, backgroundColor: "rgba(22,22,24,0.72)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center", zIndex: 2 },
  detailPhotoNavLeft: { left: 14 },
  detailPhotoNavRight: { right: 14 },
  detailPhotoNavText: { color: "#fff", fontSize: 42, lineHeight: 44, fontWeight: "300", marginTop: -4 },
  detailPhotoDots: { position: "absolute", bottom: Platform.OS === "ios" ? 44 : 26, alignSelf: "center", flexDirection: "row", gap: 6, backgroundColor: "rgba(0,0,0,0.46)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 7 },
  detailPhotoDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.48)" },
  detailPhotoDotActive: { width: 18, backgroundColor: "#fff" },
  rideTopShowcase: { borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: "hidden", backgroundColor: "#0b100f", shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  rideTopShowcaseLight: { backgroundColor: "#ffffff", shadowColor: "#172033", shadowOpacity: 0.13 },
  // Keep the car and mountains centered. The artwork has lettering at both outer edges.
  rideTravelHeroFrame: { width: "100%", aspectRatio: 1.6, alignItems: "center", overflow: "hidden" },
  rideTravelHero: { width: "170%", height: "100%" },
  rideDriverCta: { marginTop: -26, marginHorizontal: 14, marginBottom: 14, minHeight: 124, borderRadius: 26, paddingHorizontal: 14, paddingTop: 15, paddingBottom: 14, gap: 12, backgroundColor: "rgba(18,24,22,0.96)" },
  rideDriverCtaLight: { backgroundColor: "#ffffff" },
  rideDriverCtaHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  rideDriverCtaIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  rideDriverCtaEmoji: { fontSize: 25, lineHeight: 30 },
  rideDriverCtaCopy: { flex: 1, minWidth: 0, gap: 2 },
  rideDriverCtaPeople: { width: 128, height: 42, borderRadius: 15 },
  rideDriverCtaTitle: { color: theme.colors.text, fontSize: 18, lineHeight: 22, fontWeight: "900" },
  rideDriverCtaText: { color: theme.colors.muted, fontSize: 13, lineHeight: 17, fontWeight: "700" },
  rideDriverCtaButton: { borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "rgba(55,213,154,0.16)", borderWidth: 1, borderColor: "rgba(94,224,166,0.38)" },
  rideDriverCtaButtonText: { color: "#8ff0c2", fontSize: 12, lineHeight: 15, fontWeight: "900" },
  ridePopularSection: { gap: 12 },
  ridePopularHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2 },
  ridePopularTitle: { color: theme.colors.text, fontSize: 22, lineHeight: 27, fontWeight: "900" },
  ridePopularViewAll: { color: theme.colors.green, fontSize: 15, fontWeight: "900" },
  ridePopularList: { gap: 10, paddingRight: 8 },
  ridePopularCard: {
    width: 118,
    height: 90,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: theme.colors.panel2
  },
  ridePopularCardLight: {
    borderColor: "rgba(255,255,255,0.9)",
    shadowColor: "#172033",
    shadowOpacity: 0.15,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 7 },
    elevation: 5
  },
  ridePopularCityTile: { justifyContent: "center", alignItems: "center" },
  ridePopularImage: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  ridePopularCityIcon: { fontSize: 38, lineHeight: 46, marginBottom: 8 },
  ridePopularShade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 34, backgroundColor: "rgba(0,0,0,0.58)" },
  ridePopularCityRow: { position: "absolute", left: 8, right: 7, bottom: 8, flexDirection: "row", alignItems: "center", gap: 4 },
  ridePopularPin: { width: 14, height: 14 },
  ridePopularCity: { flex: 1, color: "#fff", fontSize: 13, lineHeight: 16, fontWeight: "900" },
  rideHero: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#090d12",
    padding: 7,
    gap: 6,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 }
  },
  rideBrandRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  rideBrandLogo: { width: 96, height: 34 },
  rideOptionPill: { backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 7 },
  rideOptionPillText: { color: theme.colors.text, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 },
  rideHeroTop: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md },
  rideHeroCopy: { flex: 1, minWidth: 0 },
  rideEyebrow: { color: theme.colors.accent, fontSize: 11, fontWeight: "900", letterSpacing: 1.2, textTransform: "uppercase" },
  rideTitle: { color: theme.colors.text, fontSize: 25, lineHeight: 28, fontWeight: "800", marginTop: 2, textTransform: "uppercase" },
  rideTitleAccent: { color: theme.colors.accent },
  rideMeta: { color: theme.colors.muted, fontSize: 13, lineHeight: 17, fontWeight: "800", marginTop: 3 },
  rideFeatureRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rideFeatureBadge: { color: theme.colors.soft, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", borderRadius: theme.radius.pill, paddingHorizontal: 9, paddingVertical: 5, overflow: "hidden", fontSize: 12, fontWeight: "900" },
  rideShareStrip: {
    width: "100%",
    height: 25,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    overflow: "hidden",
    backgroundColor: "rgba(15,23,42,0.72)"
  },
  ridePosterSection: { gap: 12 },
  ridePosterHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", gap: 12 },
  ridePosterHint: { color: theme.colors.muted, fontSize: 12, fontWeight: "900" },
  rideComingSoonTitle: { color: theme.colors.text, fontSize: 17, lineHeight: 22, fontWeight: "700", marginTop: 3 },
  ridePosterCarousel: { gap: 12, paddingRight: 18 },
  ridePosterImageCard: {
    width: 330,
    height: 172,
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "#f8f0e2",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 }
  },
  ridePosterImage: { flex: 1 },
  ridePosterImageRadius: { borderRadius: 20 },
  ridePosterCard: {
    width: 270,
    minHeight: 126,
    borderRadius: 19,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.colors.line,
    backgroundColor: theme.colors.panel,
    flexDirection: "row",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 }
  },
  ridePosterAccent: { width: 5 },
  ridePosterCardActive: { borderColor: theme.colors.text, shadowOpacity: 0.42 },
  ridePosterCopy: { flex: 1, padding: 14, justifyContent: "space-between", gap: 8 },
  ridePosterTitle: { color: theme.colors.text, fontSize: 18, lineHeight: 23, fontWeight: "700" },
  ridePosterSubtitle: { color: theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: "600" },
  ridePosterButton: { alignSelf: "flex-start", color: theme.colors.text, backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 6, fontSize: 11, fontWeight: "900" },
  ridePosterArt: { width: 94, alignItems: "center", justifyContent: "center", transform: [{ scale: 0.9 }] },
  rideGlyphWrap: { width: 78, height: 78, alignItems: "center", justifyContent: "center" },
  rideGlyphWrapSmall: { width: 42, height: 42 },
  rideGlyphCalendar: { width: 48, height: 46, borderRadius: 8, borderWidth: 3, borderColor: theme.colors.text, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.04)" },
  rideGlyphCalendarSmall: { width: 30, height: 28, borderRadius: 6, borderWidth: 2 },
  rideGlyphCalendarTop: { height: 10, backgroundColor: theme.colors.accent },
  rideGlyphGrid: { flexDirection: "row", flexWrap: "wrap", gap: 5, padding: 7 },
  rideGlyphDot: { width: 6, height: 6, borderRadius: 2, backgroundColor: theme.colors.text },
  rideGlyphClock: { position: "absolute", right: 8, bottom: 9, width: 23, height: 23, borderRadius: 12, borderWidth: 3, borderColor: theme.colors.text, backgroundColor: "#111827" },
  rideGlyphClockSmall: { right: 4, bottom: 4, width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
  rideGlyphPeople: { position: "absolute", top: 5, flexDirection: "row", gap: 5 },
  rideGlyphPerson: { width: 12, height: 12, borderRadius: 6, backgroundColor: theme.colors.text },
  rideGlyphPersonSmall: { width: 7, height: 7, borderRadius: 4 },
  rideGlyphCarTop: { width: 44, height: 20, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderWidth: 3, borderBottomWidth: 0, borderColor: theme.colors.text, marginTop: 12 },
  rideGlyphCarTopSmall: { width: 28, height: 12, borderTopLeftRadius: 8, borderTopRightRadius: 8, borderWidth: 2, borderBottomWidth: 0, marginTop: 8 },
  rideGlyphCarBody: { width: 64, height: 24, borderRadius: 10, backgroundColor: theme.colors.text, marginTop: -1 },
  rideGlyphCarBodySmall: { width: 38, height: 15, borderRadius: 7 },
  rideGlyphWheelRow: { width: 54, flexDirection: "row", justifyContent: "space-between", marginTop: -5 },
  rideGlyphWheel: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#05070a", borderWidth: 2, borderColor: theme.colors.text },
  rideGlyphWheelSmall: { width: 8, height: 8, borderRadius: 4, borderWidth: 1 },
  rideInsightCard: {
    borderRadius: theme.radius.lg,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.06)"
  },
  rideInsightImageWrap: { height: 112, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  rideInsightImage: { width: 116, height: 78 },
  rideInsightCopy: { padding: theme.spacing.md, gap: 5 },
  rideInsightTitle: { color: theme.colors.text, fontSize: 21, lineHeight: 25, fontWeight: "900" },
  rideInsightMeta: { color: theme.colors.soft, fontSize: 14, lineHeight: 19, fontWeight: "800" },
  rideServiceDetail: {
    ...theme.depth.card,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10
  },
  rideServiceDetailLight: {
    backgroundColor: "rgba(255,255,255,0.94)",
    borderColor: "rgba(255,255,255,0.9)",
    shadowColor: "#172033",
    shadowOpacity: 0.13,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5
  },
  rideServiceDetailHeader: { flexDirection: "row", alignItems: "center", gap: 9 },
  rideServiceDetailIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  rideServiceDetailCopy: { flex: 1, minWidth: 0 },
  rideServiceDetailTitle: { color: theme.colors.text, fontSize: 16, lineHeight: 20, fontWeight: "800" },
  rideServiceDetailLabel: { color: theme.colors.accent, fontSize: 9, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.8 },
  rideSimpleHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  rideSimpleTrustPill: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "rgba(55,213,154,0.12)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 5 },
  rideSimpleTrustIcon: { width: 15, height: 15 },
  rideSimpleTrust: { color: theme.colors.green, fontSize: 11, fontWeight: "900" },
  rideSimpleSteps: { flexDirection: "row", gap: 8, marginTop: 1 },
  rideSimpleStep: { flex: 1, minHeight: 124, borderRadius: 16, backgroundColor: "transparent", borderWidth: 0, paddingHorizontal: 3, paddingVertical: 3, alignItems: "center", justifyContent: "flex-start", gap: 4 },
  rideSimpleStepLight: { backgroundColor: "rgba(244,247,251,0.9)", borderColor: "rgba(15,23,42,0.08)" },
  rideSimpleStepIcon: { width: 58, height: 45, marginTop: -2 },
  rideSimpleStepText: { color: theme.colors.text, fontSize: 12, lineHeight: 15, fontWeight: "900", textAlign: "center" },
  rideSimpleStepCopy: { color: theme.colors.muted, fontSize: 10, lineHeight: 13, fontWeight: "700", textAlign: "center" },
  ridePrimaryActions: { flexDirection: "row", gap: 10, marginTop: 1 },
  rideFindButton: { flex: 1, minHeight: 54, borderRadius: 16, backgroundColor: "#17372b", borderWidth: 1, borderColor: "rgba(70,218,160,.36)", flexDirection: "row", alignItems: "center", paddingLeft: 9, paddingRight: 28, gap: 8, position: "relative" },
  rideFindButtonAndroid: { backgroundColor: "#17372b", borderColor: "rgba(70,218,160,.36)" },
  rideFindButtonText: { flex: 1, color: "#dff8ed", fontSize: 13, lineHeight: 16, fontWeight: "800", backgroundColor: "transparent", includeFontPadding: false },
  rideOfferButton: { flex: 1, minHeight: 54, borderRadius: 16, backgroundColor: "#17231f", borderWidth: 1, borderColor: "rgba(142,186,167,.27)", flexDirection: "row", alignItems: "center", paddingLeft: 9, paddingRight: 27, gap: 8, position: "relative" },
  rideOfferButtonAndroid: { backgroundColor: "#17231f", borderColor: "rgba(142,186,167,.27)" },
  rideActionLight: { shadowColor: "#101828", shadowOpacity: 0.07, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  rideActionIcon: { width: 25, height: 25 },
  rideActionSymbol: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(90,230,170,.14)" },
  rideActionSymbolText: { color: "#7de3b5", fontSize: 22, lineHeight: 25, fontWeight: "700", textAlign: "center" },
  rideActionEmojiAndroid: { width: 28, fontSize: 20, lineHeight: 24, textAlign: "center", includeFontPadding: false, backgroundColor: "transparent" },
  rideActionCopy: { flex: 1, minWidth: 0, backgroundColor: "transparent" },
  rideActionCopyAndroid: { justifyContent: "center", backgroundColor: "transparent" },
  rideFindActionCopyAndroid: { backgroundColor: "#C4E6DE" },
  rideOfferActionCopyAndroid: { backgroundColor: "#F0DCC4" },
  rideActionSubtext: { color: "#6b7a90", fontSize: 10, lineHeight: 13, fontWeight: "700", backgroundColor: "transparent", includeFontPadding: false },
  rideOfferSubtext: { color: "#d04400" },
  rideFindArrow: { position: "absolute", right: 9, color: "#7de3b5", fontSize: 24, lineHeight: 26, fontWeight: "600", marginTop: -2 },
  rideOfferArrow: { position: "absolute", right: 9, color: "#a7c6b7", fontSize: 24, lineHeight: 26, fontWeight: "600", marginTop: -2 },
  rideOfferButtonText: { flex: 1, color: "#dfece6", fontSize: 13, lineHeight: 16, fontWeight: "800", backgroundColor: "transparent", includeFontPadding: false },
  rideServiceDetailText: { color: theme.colors.soft, fontSize: 14, lineHeight: 20, fontWeight: "800" },
  rideExampleBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 9,
    gap: 3
  },
  rideExampleLabel: { color: theme.colors.accent, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
  rideExampleText: { color: theme.colors.text, fontSize: 12, lineHeight: 16, fontWeight: "700" },
  rideServiceStep: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  rideServiceStepDot: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", marginTop: -2 },
  rideServiceStepDotText: { color: "#08224a", fontSize: 18, fontWeight: "900" },
  rideServiceStepText: { flex: 1, color: theme.colors.soft, fontSize: 12, lineHeight: 16, fontWeight: "700" },
  rideLifecycleCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 9,
    gap: 6
  },
  rideLifecycleWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  rideLifecyclePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 9,
    paddingVertical: 7
  },
  rideLifecycleNumber: {
    width: 18,
    height: 18,
    borderRadius: 9,
    overflow: "hidden",
    color: theme.colors.text,
    backgroundColor: theme.colors.accent,
    textAlign: "center",
    fontSize: 10,
    lineHeight: 18,
    fontWeight: "900"
  },
  rideLifecycleText: { color: theme.colors.soft, fontSize: 12, fontWeight: "900" },
  rideSafetyCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.22)",
    backgroundColor: "rgba(59,130,246,0.08)",
    padding: 12,
    gap: 9
  },
  rideSafetyRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  rideSafetyRowIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.12)",
    color: theme.colors.text,
    textAlign: "center",
    lineHeight: 28,
    fontWeight: "900"
  },
  rideSafetyRowCopy: { flex: 1, minWidth: 0 },
  rideSafetyRowTitle: { color: theme.colors.text, fontSize: 13, fontWeight: "900" },
  rideSafetyRowBody: { color: theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: 2 },
  rideServiceActionRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  rideServicePlanButton: { flex: 1, marginTop: 2, minHeight: 48, borderRadius: theme.radius.pill, backgroundColor: theme.colors.blue, alignItems: "center", justifyContent: "center" },
  rideServicePlanButtonText: { color: "#ffffff", fontSize: 15, fontWeight: "900" },
  rideServiceChatButton: { minWidth: 94, minHeight: 48, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.06)", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 10 },
  rideServiceChatIcon: { width: 24, height: 24 },
  rideServiceChatText: { color: theme.colors.text, fontSize: 13, fontWeight: "900" },
  rideModeSection: { gap: theme.spacing.md },
  rideSectionEyebrow: { color: theme.colors.accent, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
  rideModeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  rideModeCard: {
    width: "48%",
    minHeight: 118,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
    justifyContent: "space-between",
    gap: 8
  },
  rideModeCardActive: { borderColor: theme.colors.accent, backgroundColor: "rgba(255,59,48,0.18)" },
  rideModeIconWrap: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.08)", alignItems: "center", justifyContent: "center" },
  rideModeIcon: { width: 30, height: 30 },
  rideModeCopyBlock: { gap: 4 },
  rideModeTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 19, fontWeight: "900" },
  rideModeTitleActive: { color: theme.colors.text },
  rideModeCopy: { color: theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: 7 },
  rideModeCopyActive: { color: theme.colors.soft },
  rideFlowStrip: { flexDirection: "row", flexWrap: "wrap", gap: 8, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", padding: 10, backgroundColor: "rgba(255,255,255,0.04)" },
  rideFlowStep: { width: "48%", flexDirection: "row", alignItems: "center", gap: 8 },
  rideFlowDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: theme.colors.accent, alignItems: "center", justifyContent: "center" },
  rideFlowDotText: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  rideFlowText: { color: theme.colors.soft, flex: 1, fontSize: 12, fontWeight: "800" },
  rideActiveSummary: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(255,255,255,0.05)", padding: theme.spacing.md },
  rideSummaryTitle: { color: theme.colors.text, fontSize: 17, fontWeight: "900" },
  rideSummaryCopy: { color: theme.colors.muted, maxWidth: 220, marginTop: 4, fontSize: 13, lineHeight: 18, fontWeight: "800" },
  rideSummaryStatus: { color: theme.colors.green, backgroundColor: "rgba(34,197,94,0.12)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 7, overflow: "hidden", fontSize: 12, fontWeight: "900" },
  rideForm: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(24,24,27,0.78)",
    padding: theme.spacing.md,
    gap: 10
  },
  rideFormTitle: { color: theme.colors.text, fontSize: 19, fontWeight: "900" },
  rideInputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden"
  },
  rideInputIconWrap: { width: 50, alignItems: "center", justifyContent: "center" },
  rideInputIcon: { width: 27, height: 27 },
  rideInput: {
    minHeight: 52,
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(255,255,255,0.08)",
    color: theme.colors.text,
    paddingHorizontal: 14,
    fontSize: 15,
    fontWeight: "800"
  },
  rideInlineInput: { flex: 1, backgroundColor: "transparent", borderRadius: 0 },
  rideHalfInput: { flex: 1 },
  rideChipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rideChip: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: theme.radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  rideChipActive: { backgroundColor: theme.colors.text, borderColor: theme.colors.text },
  rideChipText: { color: theme.colors.soft, fontWeight: "900" },
  rideChipTextActive: { color: theme.colors.bg },
  rideNotes: { minHeight: 86, paddingTop: 12, textAlignVertical: "top" },
  rideActions: { flexDirection: "row", gap: 10 },
  rideSecondaryButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.blue,
    alignItems: "center",
    justifyContent: "center"
  },
  rideSecondaryText: { color: theme.colors.text, fontWeight: "900", fontSize: 15 },
  ridePrimaryButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center"
  },
  ridePrimaryText: { color: theme.colors.text, fontWeight: "900", fontSize: 15 },
  rideResults: { gap: theme.spacing.md },
  rideResultCard: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(17,24,39,0.78)",
    padding: theme.spacing.md,
    gap: 9
  },
  rideMapPreview: { height: 132, borderRadius: theme.radius.md, overflow: "hidden", backgroundColor: "#18202a", borderWidth: 1, borderColor: "rgba(255,255,255,0.10)", marginBottom: 4 },
  rideMapGridA: { position: "absolute", left: -20, right: -20, top: 42, height: 1, backgroundColor: "rgba(255,255,255,0.13)", transform: [{ rotate: "-8deg" }] },
  rideMapGridB: { position: "absolute", left: -20, right: -20, top: 88, height: 1, backgroundColor: "rgba(255,255,255,0.10)", transform: [{ rotate: "12deg" }] },
  rideRouteLine: { position: "absolute", left: 50, right: 50, top: 62, height: 5, borderRadius: 5, backgroundColor: theme.colors.blue, transform: [{ rotate: "-10deg" }] },
  rideMapPin: { position: "absolute", width: 18, height: 18, borderRadius: 9, borderWidth: 3, borderColor: theme.colors.text },
  rideMapPinStart: { left: 44, top: 64, backgroundColor: theme.colors.green },
  rideMapPinEnd: { right: 44, top: 42, backgroundColor: theme.colors.accent },
  rideMapDistance: { position: "absolute", right: 10, bottom: 10, color: theme.colors.text, backgroundColor: "rgba(0,0,0,0.58)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, overflow: "hidden", fontSize: 12, fontWeight: "900" },
  rideResultTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  rideResultType: { color: theme.colors.accent, fontSize: 11, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase" },
  rideScore: { color: theme.colors.bg, backgroundColor: theme.colors.text, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 5, overflow: "hidden", fontWeight: "900" },
  rideResultTitle: { color: theme.colors.text, fontSize: 20, lineHeight: 24, fontWeight: "900" },
  rideRoute: { color: theme.colors.soft, fontSize: 15, lineHeight: 20, fontWeight: "800" },
  rideFactRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  rideFact: { color: theme.colors.soft, backgroundColor: "rgba(255,255,255,0.07)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, overflow: "hidden", fontSize: 12, fontWeight: "900" },
  rideFactGreen: { color: theme.colors.green, backgroundColor: "rgba(34,197,94,0.12)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, overflow: "hidden", fontSize: 12, fontWeight: "900" },
  rideSmall: { color: theme.colors.muted, fontSize: 13, lineHeight: 18, fontWeight: "800" },
  rideRequestButton: { backgroundColor: theme.colors.accent, borderRadius: theme.radius.pill, minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 4 },
  rideRequestButtonText: { color: "#ffffff", fontSize: 15, fontWeight: "900" },
  rideHeroActionRow: { flexDirection: "row", gap: 10 },
  rideHeroOwnerButton: {
    flex: 1,
    minHeight: 74,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.52)",
    backgroundColor: "rgba(59,130,246,0.16)",
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  rideHeroOwnerCopy: { flex: 1, minWidth: 0 },
  rideHeroOwnerTitle: { color: theme.colors.text, fontSize: 18, lineHeight: 22, fontWeight: "900" },
  rideHeroOwnerMeta: { color: theme.colors.soft, fontSize: 12, lineHeight: 16, fontWeight: "800", marginTop: 2 },
  rideHeroOwnerArrow: { color: theme.colors.text, fontSize: 24, fontWeight: "600" },
  rideMediaCard: {
    height: 184,
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "#000",
    flexDirection: "row"
  },
  rideMediaCardLight: {
    borderColor: "rgba(255,255,255,0.9)",
    shadowColor: "#172033",
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6
  },
  rideVideoHalf: { flex: 1, backgroundColor: "#000", overflow: "hidden" },
  rideVideoNativeLink: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  rideVideoThumbnail: { width: "100%", height: "100%" },
  rideVideoPlay: { position: "absolute", width: 52, height: 38, borderRadius: 11, backgroundColor: "rgba(220,0,0,0.94)", alignItems: "center", justifyContent: "center" },
  rideVideoPlayText: { color: "#fff", fontSize: 19, marginLeft: 3 },
  rideVideoCaptionShade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 42, backgroundColor: "rgba(0,0,0,0.52)" },
  rideVideoCaption: { position: "absolute", left: 14, right: 10, bottom: 11, color: "#fff", fontSize: 14, fontWeight: "800" },
  rideSharingBanner: { height: 108, borderRadius: 20, overflow: "hidden", backgroundColor: "#dff3ff", shadowColor: "#172033", shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  rideSharingBannerLight: { borderWidth: 1, borderColor: "rgba(255,255,255,0.9)" },
  rideSharingBannerImage: { width: "100%", height: "100%" },
  rideListBannerButton: { flex: 1, backgroundColor: "#000", overflow: "hidden" },
  rideListBanner: { width: "100%", height: "100%" },
  rideOwnerOfferGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  rideOwnerOfferCard: {
    width: "100%",
    minHeight: 76,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 11,
    flexDirection: "row",
    alignItems: "center"
  },
  rideOwnerOfferCardActive: { borderColor: theme.colors.blue, backgroundColor: "rgba(59,130,246,0.18)" },
  rideOwnerOfferCardDisabled: { opacity: 0.55 },
  rideOwnerOfferIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: "rgba(255,255,255,0.08)", alignItems: "center", justifyContent: "center" },
  rideOwnerOfferIconActive: { backgroundColor: theme.colors.blue },
  rideOwnerOfferImage: { width: 31, height: 31 },
  rideOwnerOfferCopy: { flex: 1, minWidth: 0 },
  rideOwnerOfferIconText: { color: theme.colors.text, fontSize: 13, fontWeight: "700" },
  rideOwnerOfferTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 18, fontWeight: "700" },
  rideOwnerOfferSubtitle: { color: theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: "500", marginTop: 2 },
  rideOwnerScreen: { flex: 1, backgroundColor: "#101010" },
  rideOwnerContent: { width: "100%", maxWidth: 920, alignSelf: "center", paddingHorizontal: 14, paddingBottom: 40, gap: 11 },
  rideOwnerHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  rideOwnerHeaderCopy: { flex: 1, minWidth: 0 },
  rideOwnerEyebrow: { color: "#fb7185", fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 },
  rideOwnerTitle: { color: "#f7f7f8", fontSize: 24, lineHeight: 28, fontWeight: "800" },
  carpoolIconCanvas: { width: 32, height: 26, position: "relative" },
  carpoolIconCanvasCompact: { width: 23, height: 19 },
  carpoolIconRoof: { position: "absolute", left: 7, top: 1, width: 20, height: 12, borderWidth: 2, borderColor: "#60a5fa", borderBottomWidth: 0, borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  carpoolIconRoofCompact: { left: 5, width: 15, height: 9, borderWidth: 1.5 },
  carpoolIconBody: { position: "absolute", left: 1, top: 10, width: 31, height: 12, borderWidth: 2, borderColor: "#60a5fa", borderRadius: 5 },
  carpoolIconBodyCompact: { top: 7, width: 23, height: 9, borderWidth: 1.5, borderRadius: 4 },
  carpoolIconWheel: { position: "absolute", top: 20, width: 6, height: 6, borderRadius: 3, backgroundColor: "#60a5fa" },
  carpoolIconWheelCompact: { top: 14, width: 5, height: 5, borderRadius: 3 },
  carpoolIconWheelLeft: { left: 6 },
  carpoolIconWheelRight: { right: 1 },
  rideOwnerHeroCopy: { flex: 1, minWidth: 0 },
  rideOwnerHeroTitle: { color: "#f7f7f8", fontSize: 18, lineHeight: 22, fontWeight: "700" },
  rideOwnerHeroText: { color: "#b6bac0", fontSize: 12, lineHeight: 17, fontWeight: "500", marginTop: 3 },
  rideOwnerCard: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    gap: 9
  },
  rideOwnerSectionHeading: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
  rideOwnerSectionIcon: { width: 22, height: 22, tintColor: "#c7c9cc" },
  rideOwnerSectionTitle: { color: "#f7f7f8", fontSize: 17, fontWeight: "700" },
  rideOwnerInputRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rideOwnerInput: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.09)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    color: "#f7f7f8",
    paddingHorizontal: 12,
    fontSize: 13,
    fontWeight: "500"
  },
  rideOwnerHalfInput: { flex: 1, minWidth: 145 },
  rideOwnerFieldLabel: { color: "#c7c9cc", fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  rideOwnerStatusPillActive: { borderColor: "rgba(59,130,246,0.9)", backgroundColor: "rgba(59,130,246,0.20)" },
  rideOwnerStatusPillText: { color: "#e8eaed", fontSize: 11, fontWeight: "700" },
  rideOwnerStatusWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  rideOwnerStatusPill: {
    color: "#c7c9cc",
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(0,0,0,0.20)",
    paddingHorizontal: 9,
    paddingVertical: 6,
    overflow: "hidden",
    fontSize: 12,
    fontWeight: "600"
  },
  rideOwnerRequestCard: { borderRadius: 14, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", padding: 11, gap: 7 },
  rideOwnerRequestTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  rideOwnerRequestTitle: { flex: 1, color: "#f7f7f8", fontSize: 15, lineHeight: 19, fontWeight: "700" },
  rideOwnerRequestBadge: { color: theme.colors.green, backgroundColor: "rgba(34,197,94,0.13)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 4, overflow: "hidden", fontSize: 10, fontWeight: "700" },
  rideOwnerRequestBadgeExpired: { color: "#fecaca", backgroundColor: "rgba(239,68,68,0.18)" },
  rideOwnerRequestRoute: { color: "#c7c9cc", fontSize: 12, lineHeight: 17, fontWeight: "500" },
  rideOwnerRequestFacts: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  rideOwnerRequestFact: { color: "#f7f7f8", backgroundColor: "rgba(255,255,255,0.08)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 4, overflow: "hidden", fontSize: 10, fontWeight: "600" },
  rideOwnerNegotiation: { gap: 2, borderRadius: 10, borderWidth: 1, borderColor: "rgba(249, 195, 64, 0.45)", backgroundColor: "rgba(249, 195, 64, 0.12)", paddingHorizontal: 10, paddingVertical: 8 },
  rideOwnerNegotiationTitle: { color: "#ffe39b", fontSize: 12, fontWeight: "800" },
  rideOwnerNegotiationNote: { color: "#f0ead8", fontSize: 11, lineHeight: 15, fontWeight: "500" },
  rideOwnerLiveLocation: { gap: 2, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: "rgba(0,201,151,0.14)", borderWidth: 1, borderColor: "rgba(0,201,151,0.32)" },
  rideOwnerLiveLocationTitle: { color: "#63e3b0", fontSize: 11, fontWeight: "800" },
  rideOwnerLiveLocationCopy: { color: "#e1f8ed", fontSize: 11, lineHeight: 16, fontWeight: "600" },
  rideOwnerPickupLabel: { color: "#d8e6e0", fontSize: 11, lineHeight: 16, fontWeight: "600" },
  rideOwnerRequestMeta: { color: "#aeb2b8", fontSize: 11, lineHeight: 16, fontWeight: "500" },
  rideOwnerPinBox: { alignSelf: "flex-start", borderRadius: 14, borderWidth: 1, borderColor: "rgba(34,197,94,0.38)", backgroundColor: "rgba(34,197,94,0.12)", paddingHorizontal: 12, paddingVertical: 8 },
  rideOwnerPinLabel: { color: theme.colors.green, fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 1 },
  rideOwnerPinValue: { color: "#f7f7f8", fontSize: 22, fontWeight: "700", letterSpacing: 3 },
  rideOwnerRequestActionRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  rideOwnerAcceptButton: { minHeight: 38, borderRadius: theme.radius.pill, backgroundColor: theme.colors.blue, justifyContent: "center", paddingHorizontal: 14 },
  rideOwnerDeclineButton: { minHeight: 38, borderRadius: theme.radius.pill, backgroundColor: "rgba(239,68,68,0.88)", justifyContent: "center", paddingHorizontal: 14 },
  rideOwnerActionText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  rideOwnerChatButton: { alignSelf: "flex-start", minHeight: 38, borderRadius: theme.radius.pill, backgroundColor: "rgba(59,130,246,0.18)", borderWidth: 1, borderColor: "rgba(59,130,246,0.42)", flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 11 },
  rideOwnerChatIcon: { width: 22, height: 22 },
  rideOwnerChatText: { color: "#f7f7f8", fontSize: 12, fontWeight: "600" },
  rideOwnerEmpty: { borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(0,0,0,0.16)", padding: 12, gap: 4 },
  rideOwnerEmptyTitle: { color: "#f7f7f8", fontSize: 15, fontWeight: "700" },
  rideOwnerEmptyText: { color: "#aeb2b8", fontSize: 12, lineHeight: 17, fontWeight: "500" },
  rentalOwnerScreen: { flex: 1, backgroundColor: "#101010" },
  rentalOwnerContent: { paddingTop: 28, paddingHorizontal: 20, paddingBottom: 72, gap: 16 },
  rentalOwnerHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  rentalOwnerHeaderCopy: { flex: 1, minWidth: 0 },
  rentalOwnerHero: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(15,23,42,0.78)",
    padding: 16,
    flexDirection: "row",
    gap: 14,
    alignItems: "center"
  },
  rentalOwnerHeroIcon: { width: 62, height: 46 },
  rentalOwnerCard: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 14,
    gap: 12
  },
  rentalOwnerSavedCar: { borderRadius: 16, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", padding: 12, gap: 3 },
  rentalOwnerSavedTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "900" },
  rentalOwnerSavedMeta: { color: theme.colors.muted, fontSize: 12, fontWeight: "800" },
  rentalOwnerNotes: { minHeight: 96, paddingTop: 12, textAlignVertical: "top" },
  rentalOwnerSubmit: { minHeight: 52, borderRadius: theme.radius.pill, backgroundColor: theme.colors.accent, alignItems: "center", justifyContent: "center" },
  rentalOwnerSubmitText: { color: theme.colors.text, fontSize: 15, fontWeight: "900" },
  rideListingSuccessBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.78)", alignItems: "center", justifyContent: "center", paddingHorizontal: 22 },
  rideListingSuccessCard: { width: "100%", maxWidth: 420, borderRadius: 28, borderWidth: 1, borderColor: "rgba(34,197,94,0.48)", backgroundColor: "#1b221f", paddingHorizontal: 22, paddingTop: 26, paddingBottom: 30, alignItems: "center", gap: 13 },
  rideListingSuccessIcon: { width: 70, height: 70, borderRadius: 35, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(34,197,94,0.18)", borderWidth: 2, borderColor: theme.colors.green },
  rideListingSuccessCheck: { color: theme.colors.green, fontSize: 38, lineHeight: 43, fontWeight: "900" },
  rideListingSuccessEyebrow: { color: theme.colors.green, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.4, marginTop: 2 },
  rideListingSuccessTitle: { color: "#f7f7f8", fontSize: 25, lineHeight: 31, fontWeight: "900", textAlign: "center" },
  rideListingSuccessRoute: { color: "#d5ddd8", fontSize: 16, lineHeight: 22, fontWeight: "800", textAlign: "center" },
  rideListingSuccessFacts: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 7 },
  rideListingSuccessFact: { color: "#f7f7f8", fontSize: 12, fontWeight: "900", overflow: "hidden", borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 10, paddingVertical: 6 },
  rideListingSuccessCopy: { color: "#c2cec8", fontSize: 13, lineHeight: 19, fontWeight: "700", textAlign: "center", marginTop: 1, marginBottom: 7 },
  rideListingSuccessShare: { width: "100%", minHeight: 50, borderRadius: theme.radius.pill, borderWidth: 1.4, borderColor: "rgba(65,141,255,0.82)", alignItems: "center", justifyContent: "center", marginTop: 1, backgroundColor: "rgba(65,141,255,0.08)" },
  rideListingSuccessShareText: { color: "#f4f8ff", fontSize: 14, fontWeight: "900" },
  rideListingSuccessPrimary: { width: "100%", minHeight: 66, borderRadius: theme.radius.pill, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center", marginTop: 8, shadowColor: theme.colors.green, shadowOpacity: 0.30, shadowRadius: 16, shadowOffset: { width: 0, height: 9 }, elevation: 5 },
  rideListingSuccessPrimaryText: { color: "#06140d", fontSize: 18, fontWeight: "900" },
  rideListingSuccessSecondary: { minHeight: 48, paddingHorizontal: 24, alignItems: "center", justifyContent: "center", marginTop: 2 },
  rideListingSuccessSecondaryText: { color: "#dce7e2", fontSize: 14, fontWeight: "900" },
  ridePlannerScreen: { flex: 1, backgroundColor: "#111" },
  ridePlannerPlanPage: { flex: 1 },
  ridePlannerContent: { paddingTop: 26, paddingHorizontal: 20, paddingBottom: 128, gap: 16 },
  ridePlannerActionDock: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 18, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)", backgroundColor: "#111" },
  ridePlannerHandle: { alignSelf: "center", width: 54, height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.20)", marginBottom: 2 },
  ridePlannerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48 },
  ridePlannerBack: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  ridePlannerHeaderSpacer: { flex: 1 },
  ridePlannerBackText: { color: "#f7f7f8", fontSize: 32, lineHeight: 34, fontWeight: "500" },
  ridePlannerTitle: { color: "#f7f7f8", fontSize: 24, fontWeight: "900" },
  ridePlannerPillRow: { flexDirection: "row", gap: 10 },
  rideRequestScheduleField: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, paddingVertical: 6, gap: 4, borderRadius: 22 },
  ridePlannerPill: { backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, paddingHorizontal: 14, paddingVertical: 10 },
  ridePlannerPillText: { color: "#202124", fontWeight: "900", fontSize: 15 },
  ridePlannerOwnerHint: { color: "#c7c9cc", fontSize: 14, lineHeight: 20, fontWeight: "800" },
  rideRouteInputCard: { flexDirection: "row", alignItems: "center", borderWidth: 1.5, borderColor: "#35383d", borderRadius: 12, padding: 7, gap: 8 },
  rideListingRouteSummary: { minHeight: 78, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, borderWidth: 1, borderColor: "#26333d", borderRadius: 16, paddingHorizontal: 16, paddingVertical: 13, backgroundColor: "#15191f" },
  rideListingRouteSummaryLabel: { color: "#8f9bad", fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 5 },
  rideListingRouteSummaryText: { color: "#f5f7fa", fontSize: 16, lineHeight: 22, fontWeight: "800", maxWidth: 265 },
  rideListingRouteEdit: { color: theme.colors.blue, fontSize: 14, fontWeight: "900" },
  rideRouteRail: { width: 18, alignItems: "center" },
  rideRouteDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#f7f7f8" },
  rideRouteRailLine: { width: 3, height: 42, backgroundColor: "#8d9299" },
  rideRouteSquare: { width: 12, height: 12, backgroundColor: "#f7f7f8" },
  rideRouteInputs: { flex: 1, minWidth: 0, gap: 2 },
  rideRouteInput: { minHeight: 34, color: "#f7f7f8", fontSize: 15, lineHeight: 19, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.14)", paddingHorizontal: 0, paddingRight: 6 },
  rideRouteInputActive: { borderBottomColor: theme.colors.blue },
  rideRoutePlus: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  rideRoutePlusText: { color: "#202124", fontSize: 22, lineHeight: 24 },
  rideTypePrompt: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    gap: 9
  },
  rideTypePromptTitle: { color: "#f7f7f8", fontSize: 16, fontWeight: "900" },
  rideTypePromptCopy: { color: "#b6bac0", fontSize: 13, lineHeight: 18, fontWeight: "700" },
  rideTypePromptGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rideTypePromptChip: {
    flexGrow: 1,
    minWidth: "30%",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.04)",
    paddingHorizontal: 10,
    paddingVertical: 9
  },
  rideTypePromptChipActive: { backgroundColor: "#f7f7f8", borderColor: "#f7f7f8" },
  rideTypePromptChipDisabled: { opacity: 0.52 },
  rideTypePromptChipTitle: { color: "#f7f7f8", fontSize: 13, fontWeight: "900" },
  rideTypePromptChipTitleActive: { color: "#111214" },
  rideTypePromptChipMeta: { color: "#aeb2b8", fontSize: 11, marginTop: 3, fontWeight: "800" },
  rideTypePromptChipMetaActive: { color: "#34373b" },
  rideTripDetails: {
    paddingTop: 4,
    gap: 14
  },
  rideTripDetailsTitle: { color: "#f7f7f8", fontSize: 20, letterSpacing: -0.35, fontWeight: "900" },
  rideListingStepHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  rideListingStepCount: { color: "#8fc5ff", fontSize: 12, fontWeight: "900", letterSpacing: 0.7, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: "rgba(59,130,246,0.11)" },
  rideTripHint: { color: "#aeb4bc", fontSize: 13, lineHeight: 18, fontWeight: "600" },
  rideIdentityGate: { borderRadius: 14, borderWidth: 1, borderColor: "rgba(88,211,164,0.34)", backgroundColor: "rgba(30,104,75,0.18)", padding: 11, gap: 9 },
  rideIdentityGateVerified: { borderColor: "rgba(88,211,164,0.62)", backgroundColor: "rgba(30,104,75,0.28)" },
  rideIdentityGateCopy: { gap: 3 },
  rideIdentityGateTitle: { color: "#ecfff6", fontSize: 14, fontWeight: "900" },
  rideIdentityGateText: { color: "#b8d4c7", fontSize: 12, lineHeight: 17, fontWeight: "700" },
  rideIdentityActions: { flexDirection: "row", gap: 8 },
  rideIdentityGateButton: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.07)" },
  rideIdentityGateButtonReady: { borderColor: "rgba(78,222,164,0.76)", backgroundColor: "rgba(45,182,129,0.18)" },
  rideIdentityGateButtonText: { color: "#effff8", fontSize: 12, fontWeight: "900", textAlign: "center" },
  rideTripDetailsRow: { flexDirection: "row", gap: 12 },
  rideTripModeRow: { flexDirection: "row", gap: 5, padding: 5, borderRadius: 16, backgroundColor: "#20242d" },
  rideTripModeButton: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  rideTripModeButtonActive: { backgroundColor: "#123e35", borderWidth: 1, borderColor: "#36c697" },
  rideTripModeText: { color: "#aeb4bc", fontSize: 14, fontWeight: "800" },
  rideTripModeTextActive: { color: "#ecfff7" },
  rideRepeatToggle: { flexDirection: "row", alignItems: "center", minHeight: 58, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.15)", backgroundColor: "rgba(255,255,255,0.04)", paddingHorizontal: 12, gap: 10 },
  rideRepeatToggleActive: { borderColor: "rgba(63,174,242,0.7)", backgroundColor: "rgba(59,130,246,0.10)" },
  rideRepeatToggleArrow: { color: "#e6e9ed", fontSize: 20, fontWeight: "900" },
  rideRepeatCalendar: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  rideRepeatDay: { width: "22%", minHeight: 40, borderRadius: 11, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", backgroundColor: "rgba(255,255,255,0.04)", paddingHorizontal: 4 },
  rideRepeatDayActive: { borderColor: "#54d9a7", backgroundColor: "rgba(30,165,111,0.22)" },
  rideRepeatDayText: { color: "#c7c9cc", fontSize: 11, fontWeight: "900" },
  rideRepeatDayTextActive: { color: "#eafff6" },
  rideTripField: { flex: 1, minWidth: 0, gap: 7 },
  rideTripFieldFull: { width: "100%", gap: 7 },
  rideTripLabel: { color: "#aeb4bc", fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 },
  rideTripInput: {
    minHeight: 52,
    borderRadius: 14,
    backgroundColor: "#242934",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.13)",
    color: "#f7f7f8",
    paddingHorizontal: 12,
    fontSize: 15,
    fontWeight: "900"
  },
  rideContributionHint: { color: "#68d4ad", fontSize: 12, lineHeight: 16, fontWeight: "800" },
  rideListingBackStep: { alignSelf: "flex-start", minHeight: 38, justifyContent: "center", paddingHorizontal: 4 },
  rideListingBackStepText: { color: "#d8e9ff", fontSize: 14, fontWeight: "900" },
  rideSavedRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  rideSavedRowCompact: { flexDirection: "row" },
  rideSavedItem: { flex: 1, minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12 },
  rideSavedIcon: { color: "#c7c9cc", fontSize: 22 },
  rideSavedTitle: { color: "#f7f7f8", fontSize: 16, fontWeight: "900" },
  rideSavedMeta: { color: "#9da1a8", fontSize: 14 },
  rideCurrentLocationPrimary: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(255,255,255,0.045)" },
  rideCurrentLocationPrimaryIcon: { color: "#c7c9cc", fontSize: 18, width: 24, textAlign: "center" },
  rideCurrentLocationPrimaryCopy: { flex: 1, minWidth: 0 },
  rideCurrentLocationPrimaryTitle: { color: "#f7f7f8", fontSize: 14, fontWeight: "900" },
  rideCurrentLocationPrimaryMeta: { color: "#9da1a8", fontSize: 11, marginTop: 1 },
  rideSuggestionList: { borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.16)" },
  personalStopAction: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  rideSuggestionHelp: { color: "#9da1a8", fontSize: 14, paddingVertical: 12, fontWeight: "800" },
  rideSuggestionRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.08)" },
  rideSuggestionDistance: { width: 28, alignItems: "center" },
  rideSuggestionIcon: { color: "#c7c9cc", fontSize: 22 },
  rideSuggestionCopy: { flex: 1, minWidth: 0 },
  rideSuggestionTitle: { color: "#f7f7f8", fontSize: 14, fontWeight: "800" },
  rideSuggestionMeta: { color: "#9da1a8", fontSize: 11, marginTop: 1 },
  rideUtilityRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.08)" },
  rideUtilityIcon: { color: "#c7c9cc", fontSize: 22, width: 42, textAlign: "center" },
  rideUtilityText: { color: "#f0f1f2", fontSize: 16, fontWeight: "900" },
  ridePlannerSearchButton: { backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, minHeight: 58, alignItems: "center", justifyContent: "center", marginTop: 4 },
  ridePlannerSearchText: { color: "#ffffff", fontSize: 17, fontWeight: "900" },
  rideSearchLoadingOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 30, backgroundColor: "rgba(8,8,9,0.22)", alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  rideSearchLoadingCard: { width: "100%", maxWidth: 378, paddingHorizontal: 12, paddingVertical: 20, alignItems: "center", gap: 10 },
  rideSearchLoadingTitle: { color: "#f7f7f8", ...theme.typography.sectionTitle, marginTop: 4 },
  rideSearchLoadingCopy: { color: "#b6bac0", ...theme.typography.body, textAlign: "center" },
  rideSearchLoadingPromo: { width: 354, height: 237, maxWidth: "100%", borderRadius: theme.radius.sm, marginTop: 6 },
  rideChoiceScreen: { flex: 1, backgroundColor: "#111" },
  rideChoiceScreenContent: { paddingBottom: 32 },
  rideChoiceMap: { flex: 1, minHeight: 320, backgroundColor: "#202632", overflow: "hidden" },
  rideChoiceMapImage: { ...StyleSheet.absoluteFillObject, opacity: 0.94 },
  rideChoiceMapFallback: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#202632" },
  rideChoiceMapFallbackIcon: { color: theme.colors.accent, fontSize: 34, fontWeight: "900" },
  rideChoiceMapFallbackText: { color: theme.colors.soft, fontSize: 13, fontWeight: "800" },
  rideMapBackButton: { position: "absolute", top: 34, left: 22, width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(0,0,0,0.65)", alignItems: "center", justifyContent: "center" },
  rideMapBackText: { color: "#f7f7f8", fontSize: 34, lineHeight: 36 },
  rideMapRouteLine: { position: "absolute", left: "24%", right: "18%", top: "31%", height: 6, borderRadius: 6, backgroundColor: "rgba(255,255,255,0.90)", transform: [{ rotate: "42deg" }] },
  rideMapCarDot: { position: "absolute", width: 26, height: 26, borderRadius: 13, backgroundColor: theme.colors.text, borderWidth: 5, borderColor: theme.colors.green },
  rideMapPickupLabel: { position: "absolute", top: 78, left: 82, right: 80, backgroundColor: "rgba(0,0,0,0.76)", borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  rideMapDestinationLabel: { position: "absolute", bottom: 78, right: 28, left: 120, backgroundColor: "rgba(0,0,0,0.76)", borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  rideMapLabelText: { color: "#f7f7f8", fontSize: 14, fontWeight: "900" },
  rideMapOpenButton: { position: "absolute", right: 16, top: 34, backgroundColor: "rgba(0,0,0,0.72)", borderRadius: theme.radius.pill, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  rideMapOpenButtonText: { color: "#f7f7f8", fontSize: 12, fontWeight: "900" },
  rideChoiceSheet: { backgroundColor: "#151515", borderTopLeftRadius: 24, borderTopRightRadius: 24, marginTop: -18 },
  rideChoiceSheetContent: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 86, gap: 12 },
  rideChoiceTitle: { color: "#f7f7f8", textAlign: "center", fontSize: 26, fontWeight: "900" },
  rideDriverNotify: { color: "#b6bac0", textAlign: "center", fontSize: 12, lineHeight: 17, fontWeight: "700" },
  rideChoiceLifecycle: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 7
  },
  rideChoiceLifecycleTitle: { color: "#f7f7f8", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 },
  rideChoiceLifecycleSteps: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  rideChoiceLifecyclePill: {
    color: "#c7c9cc",
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(0,0,0,0.22)",
    paddingHorizontal: 8,
    paddingVertical: 5,
    overflow: "hidden",
    fontSize: 11,
    fontWeight: "900"
  },
  rideChoiceRow: {
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderWidth: 1,
    borderColor: "#3d4249",
    backgroundColor: "#24272c",
    gap: 12
  },
  rideChoiceRowActive: { borderColor: "#4285df", backgroundColor: "#272d36" },
  rideChoiceRowExpired: { borderColor: "rgba(244,83,128,0.46)", backgroundColor: "#30252a" },
  rideOfferTimeline: { flexDirection: "row", alignItems: "stretch", minHeight: 70 },
  // Keep the provider's actual departure time readable even when the search
  // itself uses the default Flexible time filter.
  rideOfferTimeBlock: { width: 92, justifyContent: "space-between", paddingVertical: 1 },
  rideOfferTime: { color: "#f5f7fb", fontSize: 20, lineHeight: 24, fontWeight: "900", fontVariant: ["tabular-nums"] },
  rideOfferDate: { color: "#aeb8c8", fontSize: 11, fontWeight: "700" },
  rideOfferRail: { width: 27, alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  rideOfferRailDot: { width: 13, height: 13, borderRadius: 7, borderWidth: 3, borderColor: "#e9eef8", backgroundColor: "#24272c", zIndex: 1 },
  rideOfferRailLine: { position: "absolute", top: 15, bottom: 15, width: 3, backgroundColor: "#e9eef8", borderRadius: 2 },
  rideOfferRouteCopy: { flex: 1, minWidth: 0, justifyContent: "space-between", paddingVertical: 1, paddingLeft: 4 },
  rideOfferPlace: { color: "#f5f7fb", fontSize: 20, lineHeight: 25, fontWeight: "800" },
  rideOfferFare: { minWidth: 74, alignItems: "flex-end", justifyContent: "flex-start" },
  rideOfferFareValue: { color: "#f5f7fb", fontSize: 24, lineHeight: 28, fontWeight: "900", fontVariant: ["tabular-nums"] },
  rideOfferFareMeta: { color: "#aeb8c8", fontSize: 9, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.7, marginTop: 3 },
  rideOfferFareSeats: { color: "#d7e2f5", fontSize: 11, fontWeight: "800", marginTop: 7 },
  rideOfferDivider: { height: StyleSheet.hairlineWidth, backgroundColor: "#3b4047" },
  rideOfferDriverRow: { flexDirection: "row", alignItems: "center", minHeight: 45, gap: 10 },
  rideOfferAvatar: { width: 42, height: 42, borderRadius: 21, overflow: "visible", borderWidth: 2, borderColor: "#4d9aff", backgroundColor: "#30353a" },
  rideOfferAvatarInitial: { color: "#dce7fa", fontSize: 15, fontWeight: "900" },
  rideOfferVerifiedMark: { position: "absolute", right: -4, bottom: -2, width: 17, height: 17, borderRadius: 9, backgroundColor: "#287ee9", borderWidth: 2, borderColor: "#24272c", alignItems: "center", justifyContent: "center" },
  rideOfferVerifiedMarkText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  rideOfferDriverCopy: { flex: 1, minWidth: 0, gap: 2 },
  rideOfferDriverName: { color: "#e9eef8", fontSize: 16, fontWeight: "800" },
  rideReviewBadge: { alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 4, marginVertical: 2, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,199,86,0.32)", backgroundColor: "#39332a" },
  rideReviewStar: { color: "#ffc44d", fontSize: 14 },
  rideReviewScore: { color: "#fff1cd", fontSize: 12, fontWeight: "900" },
  rideReviewCount: { color: "#e1cfac", fontSize: 11, fontWeight: "600" },
  rideReviewDivider: { width: 1, height: 12, marginHorizontal: 2, backgroundColor: "rgba(255,217,147,0.32)" },
  rideReviewLink: { flexShrink: 1, color: "#ffda89", fontSize: 12, fontWeight: "800" },
  rideOfferRating: { color: "#b8c4d8", fontSize: 12, fontWeight: "800", textDecorationLine: "underline", textDecorationColor: "rgba(184,196,216,0.42)" },
  rideTrustBadges: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 3 },
  rideTrustBadge: { maxWidth: "100%", fontSize: 11, fontWeight: "700", paddingVertical: 3, paddingHorizontal: 8, borderWidth: 1, borderRadius: 14, overflow: "hidden" },
  rideOfferSeatPill: { color: "#d7e2f5", fontSize: 11, fontWeight: "800", overflow: "hidden", borderRadius: 12, borderWidth: 1, borderColor: "#485261", backgroundColor: "#303640", paddingHorizontal: 8, paddingVertical: 5 },
  rideOfferShareButton: { marginLeft: "auto", minHeight: 32, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "#485261", backgroundColor: "#303640", justifyContent: "center", paddingHorizontal: 10 },
  rideOfferShareText: { color: "#d7e2f5", fontSize: 11, fontWeight: "800" },
  repeatHeader: {flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:4},
  repeatLink: {color:"#6de4b9",fontSize:12,fontWeight:"700"},
  repeatTitle: {color:"#f1f5fb",fontSize:13,fontWeight:"700"},
  repeatWeek: {color:"#bdc9d9",fontSize:12},
  repeatDay: {minWidth:56,minHeight:48,borderRadius:10,borderWidth:1,borderColor:"#516073",paddingHorizontal:6,alignItems:"center",justifyContent:"center",gap:2},
  repeatSelected: {backgroundColor:"#69dfbb",borderColor:"#69dfbb"},
  repeatInk: {color:"#092920"},
  rideChoiceExpanded: { gap: 10, paddingTop: 2 },
  rideOfferDetails: { borderRadius: 12, borderWidth: 1, borderColor: "#3d4653", backgroundColor: "rgba(9,13,19,0.30)", overflow: "hidden" },
  rideOfferDetailRow: { minHeight: 34, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#3b414a" },
  rideOfferDetailLabel: { color: "#9eacbf", fontSize: 11, fontWeight: "800" },
  rideOfferDetailValue: { color: "#edf2fb", flexShrink: 1, textAlign: "right", fontSize: 11, fontWeight: "800" },
  rideOfferDetailVerified: { color: "#64d4a6" },
  rideOfferDetailMuted: { color: "#aeb8c8" },
  rideChoiceIcon: { width: 46, height: 36 },
  rideChoiceRouteBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(62,145,255,0.58)",
    backgroundColor: "rgba(39,112,245,0.20)"
  },
  rideChoiceRouteBadgeText: { color: "#f7f7f8", fontSize: 11, fontWeight: "800" },
  rideChoiceCopy: { flex: 1, minWidth: 0 },
  rideChoiceName: { color: "#f7f7f8", fontSize: 16, fontWeight: "800", lineHeight: 20 },
  rideChoiceUserTrip: { color: "#c7c9cc", fontSize: 12, marginTop: 4, lineHeight: 16 },
  rideChoiceLister: { color: theme.colors.brand, fontSize: 12, fontWeight: "800", marginTop: 4, lineHeight: 16 },
  rideChoiceSeats: { color: "#c7c9cc", fontSize: 14 },
  rideChoiceMeta: { color: "#b6bac0", fontSize: 12, marginTop: 5, lineHeight: 16 },
  rideChoiceChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 7 },
  rideChoiceChip: {
    color: "#c7c9cc",
    fontSize: 10,
    fontWeight: "800",
    overflow: "hidden",
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.13)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 7,
    paddingVertical: 4
  },
  rideChoiceChipExpired: { color: "#fecaca", borderColor: "rgba(248,113,113,0.35)", backgroundColor: "rgba(239,68,68,0.12)" },
  rideChoiceActionRow: { flexDirection: "row", gap: 8 },
  rideChoiceSmallButton: {
    minHeight: 40,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 13,
    flexDirection: "row",
    gap: 5
  },
  rideChoiceFullButton: { flex: 1, paddingHorizontal: 6 },
  rideInstantBookingToggle: { flexDirection: "row", alignItems: "center", minHeight: 62, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.15)", backgroundColor: "rgba(255,255,255,0.04)", padding: 12, gap: 10 },
  rideInstantBookingToggleActive: { borderColor: "rgba(34,197,94,0.7)", backgroundColor: "rgba(34,197,94,0.10)" },
  rideInstantBookingCopy: { flex: 1, gap: 2 },
  rideInstantBookingTitle: { color: "#f7f7f8", fontSize: 13, fontWeight: "900" },
  rideInstantBookingHint: { color: "#aeb2b8", fontSize: 11, lineHeight: 15, fontWeight: "700" },
  rideInstantBookingKnob: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: "#5c6673", alignItems: "center", justifyContent: "center" },
  rideInstantBookingKnobActive: { borderColor: "#3cd29f", backgroundColor: "#087a59" },
  rideInstantBookingKnobText: { color: "#f7f7f8", fontSize: 16, fontWeight: "900" },
  rideChoiceSmallButtonText: { color: "#f7f7f8", fontSize: 12, fontWeight: "800" },
  rideChoiceRequestButton: { backgroundColor: "#f7f7f8", borderColor: "#f7f7f8", paddingHorizontal: 16 },
  rideChoiceRequestButtonText: { textAlign: "center", color: "#111214", fontSize: 13, fontWeight: "900" },
  rideChoiceNegotiateButton: { backgroundColor: "rgba(39,126,233,0.14)", borderColor: "rgba(74,145,242,0.72)", paddingHorizontal: 16 },
  rideChoiceNegotiateText: { color: "#dbe9ff", fontSize: 13, fontWeight: "900" },
  rideChoiceReportButton: { minHeight: 30, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  rideChoiceReportText: { color: "#f0a8a8", fontSize: 10, fontWeight: "800", textDecorationLine: "underline" },
  rideChoiceChatButton: { borderColor: "rgba(66,143,255,0.38)", backgroundColor: "rgba(26,78,169,0.18)" },
  rideChoiceChatIcon: { width: 18, height: 15 },
  rideChoiceContribution: { alignItems: "flex-end", gap: 1 },
  rideChoiceAvailability: { flexDirection: "row", alignItems: "center", gap: 6 },
  rideChoiceAvailabilityDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.green },
  rideChoiceAvailabilityDotExpired: { backgroundColor: "#f45380" },
  rideChoicePrice: { color: theme.colors.green, fontSize: 17, fontWeight: "900" },
  rideChoicePriceExpired: { color: "#f77ca1" },
  rideChoicePriceMeta: { color: "#aeb2b8", fontSize: 9, fontWeight: "800", textTransform: "uppercase" },
  rideChoiceExpiredMeta: { color: "#fecaca" },
  rideNoOffersCard: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 6
  },
  rideNoOffersTitle: { color: "#f7f7f8", fontSize: 18, fontWeight: "900" },
  rideNoOffersCopy: { color: "#b6bac0", fontSize: 13, lineHeight: 18, fontWeight: "700" },
  ridePaymentRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 12 },
  ridePaymentIcon: { color: "#f7f7f8", fontSize: 22 },
  ridePaymentArrow: { color: "#c7c9cc", fontSize: 28 },
  rideInlineChatButton: { minHeight: 38, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", backgroundColor: "rgba(255,255,255,0.08)", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingHorizontal: 9 },
  rideInlineChatIcon: { width: 20, height: 20 },
  rideInlineChatText: { color: "#f7f7f8", fontSize: 11, fontWeight: "900" },
  rideIssueButton: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 13,
    paddingVertical: 11
  },
  rideIssueIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    color: "#fca5a5",
    backgroundColor: "rgba(239,68,68,0.14)",
    textAlign: "center",
    lineHeight: 28,
    fontSize: 16,
    fontWeight: "900"
  },
  rideIssueTitle: { color: "#f7f7f8", fontSize: 13, fontWeight: "800" },
  rideIssueCopy: { color: "#b6bac0", fontSize: 11, lineHeight: 15, marginTop: 2 },
  rideIssueArrow: { color: "#c7c9cc", fontSize: 25, lineHeight: 28 },
  pickupPinBackdrop: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.64)" },
  pickupPinCard: { borderRadius: 22, backgroundColor: "#20262e", borderWidth: 1, borderColor: "rgba(92,158,255,0.7)", padding: 20, gap: 12 },
  pickupPinTitle: { color: "#f7f7f8", fontSize: 24, fontWeight: "900" },
  pickupPinCopy: { color: "#c7c9cc", fontSize: 14, lineHeight: 20, fontWeight: "600" },
  pickupPinInput: { minHeight: 58, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.24)", backgroundColor: "#14171b", color: "#ffffff", textAlign: "center", fontSize: 24, fontWeight: "900", letterSpacing: 7 },
  pickupPinActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  pickupPinCancel: { flex: 1, minHeight: 48, borderRadius: 14, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.2)" },
  pickupPinCancelText: { color: "#f7f7f8", fontWeight: "800", fontSize: 15 },
  pickupPinConfirm: { flex: 1, minHeight: 48, borderRadius: 14, justifyContent: "center", alignItems: "center", backgroundColor: theme.colors.brand },
  pickupPinConfirmDisabled: { opacity: 0.42 },
  pickupPinConfirmText: { color: "#071b16", fontWeight: "900", fontSize: 15 },
  rideRequestStatus: { backgroundColor: "rgba(34,197,94,0.13)", borderWidth: 1, borderColor: "rgba(34,197,94,0.35)", borderRadius: 14, padding: 12 },
  rideRequestStatusText: { color: theme.colors.green, fontSize: 13, lineHeight: 18, fontWeight: "900" },
  rideChoiceButton: { flex: 1, minHeight: 58, borderRadius: 12, backgroundColor: "#f7f7f8", alignItems: "center", justifyContent: "center" },
  rideChoiceButtonText: { color: "#111214", fontSize: 18, fontWeight: "900" },
});

const rideInputProps = { autoCorrect: false, spellCheck: false, autoComplete: "off", autoCapitalize: "none", textContentType: "none" } as const;
