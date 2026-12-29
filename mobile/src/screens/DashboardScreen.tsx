import { canCallRide } from "../utils/rideContact";
import { callRide } from "../utils/callRide";
import { DriverNoShow } from "../components/DriverNoShow";
import { RepeatDates } from "../components/RepeatDates";
import { decideRepeatRides } from "../api/client";
import { progressLabel, tripHeading } from "../utils/tripEta";
import { suppressStoreReview, useStoreReview } from "../utils/storeReview";
import { RiderFeedback } from "../components/RiderFeedback";
import { canReviewTrip, completedAt } from "../utils/completedRide";
import { TripSafety } from "../components/TripSafety";
import { canCancelPickup, cancellationWarning, riderNoShowEligible } from "../utils/rideCancellation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Location from "expo-location";
import { ActivityIndicator, AppState, Alert, Linking, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useColorScheme, useWindowDimensions, View } from "react-native";
import { completeHousingConnection, getHousingActivity, getRentalBookings, getRideActivitySummary, getRideDriverLocation, rateCompletedRide, reportMobileRideIssue, respondToRideDispatch, updateRideDriverLocation } from "../api/client";
import { UserAvatar } from "../components/UserAvatar";
import { EmbeddedRideMap } from "../components/RideMap";
import { isLightAppearance, theme } from "../theme";
import { useResponsiveLayout } from "../utils/layout";
import { shareHousingListing } from "../utils/listingShare";
import { requestUserLocationPermission } from "../utils/locationPermission";
import { driverWatchOptions, explainAndroidNotificationSetup, explainBackgroundLocationSetup, publishDriverPosition, requestActiveTripLocationPermission, startActiveRideLocationSharing, stopActiveRideLocationSharing } from "../utils/activeRideLocation";
import { avatarInitials } from "../utils/text";
import { formatRideDistance, formatRideRadius } from "../utils/rideDistance";
import { BootstrapPayload, HousingActivityPost, RentalServiceBooking, RidePost } from "../types";
import { useLanguage } from "../i18n";

type Props = {
  blockStoreReview?: boolean;
  data: BootstrapPayload | null;
  onReserveRide?: () => void;
  onRideMessage?: (ride: RidePost) => void;
  onOpenHousing?: (postId?: string) => void;
  onEditHousing?: (postId: string) => Promise<void> | void;
  onOpenServices?: (bookingId?: string) => void;
  onOpenRideOwner?: (target?: "workspace" | "requests" | "listings", rideId?: string) => void;
  onRequireLogin?: () => void;
};

type ActivitySnapshot = {
  rides: RidePost[];
  bookings: RentalServiceBooking[];
  housing: HousingActivityPost[];
  updatedAt: number;
};

type RiderDriverLocation = {
  available: boolean;
  latitude?: number;
  longitude?: number;
  phase?: string;
  ageSeconds?: number;
  etaMinutes?: number | null;
  distanceMiles?: number | null;
  source?: "GEOAPIFY" | "GOOGLE_DIRECTIONS" | "ROUTED" | "STRAIGHT_LINE";
};

// Tabs are intentionally mounted on demand in App.tsx. Keep the latest
// account-scoped activity snapshot outside the screen so returning to Activity
// paints immediately while the network refresh happens in the background.
// The user id in the key prevents data from ever crossing accounts.
const activitySnapshots = new Map<number, ActivitySnapshot>();

const ACTIVE_RIDE_STATUSES = new Set(["ACTIVE", "REQUESTED", "MATCHING", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "OPEN", "PENDING"]);
// Terminal dispatch states must remain visible in Activity → Past.  A driver
// listing and its rider request can each reach one of these states, so do not
// discard either record while preparing the active Activity sections.
const PAST_RIDE_STATUSES = new Set([
  "COMPLETED", "CANCELLED", "CANCELED", "EXPIRED", "DECLINED",
  "RIDER_CANCELLED", "RIDER_NO_SHOW", "DRIVER_NO_SHOW", "NO_SHOW",
]);
const CONFIRMED_TRIP_STATUSES = new Set(["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"]);

function titleCase(value: string) {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function parseRideDate(ride: RidePost) {
  const date = ride.pickupDate || ride.startDate || "";
  if (!date) return null;
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isUpcomingRide(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  if (PAST_RIDE_STATUSES.has(status)) return false;
  if (ACTIVE_RIDE_STATUSES.has(status)) return true;
  const date = parseRideDate(ride);
  return date ? date.getTime() >= Date.now() - 24 * 60 * 60 * 1000 : true;
}

function departureTimestamp(ride: RidePost) {
  const date = parseRideDate(ride);
  if (!date) return Number.MAX_SAFE_INTEGER;
  const time = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(ride.pickupTime?.trim() || "");
  if (!time) return date.getTime();
  const period = time[3]?.toUpperCase();
  return date.setHours(period ? Number(time[1]) % 12 + (period === "PM" ? 12 : 0) : Number(time[1]), Number(time[2]));
}

function riderVehicleLabel(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  if (!CONFIRMED_TRIP_STATUSES.has(status) || ride.tripCompleted) return "";
  const raw = status === "ACCEPTED" ? ride.acceptedVehiclePlate || ride.acceptedVehicleNumber : ride.acceptedVehicleNumber;
  const number = (raw || "").replace(/^N\/?A(?:\s+|$)/i, "").trim();
  const plate = status === "ACCEPTED" && number && !number.startsWith("•••")
    ? "•••" + (number.length > 4 ? number.slice(-4) : "")
    : number;
  return [[ride.acceptedVehicleColor, ride.acceptedVehicleMakeModel].filter(Boolean).join(" "), plate].filter(Boolean).join(" · ");
}

function isConfirmedUpcomingTrip(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "").toUpperCase();
  // Listing expiry is only for search inventory. A confirmed dispatch stays
  // in Upcoming until the trip is completed, cancelled, or resolved as a
  // no-show, even if its scheduled pickup window has passed.
  return !ride.tripCompleted && CONFIRMED_TRIP_STATUSES.has(status);
}

function isPendingRiderRequest(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "PENDING").toUpperCase();
  return ["PENDING", "REQUESTED", "MATCHING", "ACTIVE", "OPEN"].includes(status) && isUpcomingRide(ride);
}

function isUpcomingBooking(booking: RentalServiceBooking) {
  const status = (booking.status || "").toUpperCase();
  return !["CANCELLED", "CANCELED", "RETURNED", "EXPIRED_HOLD", "COMPLETED"].includes(status);
}

function compactDate(date: string, time = "") {
  if (!date) return time || "Timing open";
  const parsed = new Date(`${date}T00:00:00`);
  const label = Number.isNaN(parsed.getTime())
    ? date
    : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return time ? `${label} · ${time}` : label;
}

function riderPickupTime(ride: RidePost) {
  if (ride.pickupEtaAt) {
    // The API historically returned pickup_eta_at as a UTC timestamp without
    // an offset. Explicitly mark that shape as UTC; otherwise JavaScript
    // interprets it in the phone's local timezone (wrong for India/US trips).
    const raw = String(ride.pickupEtaAt).trim();
    const eta = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw.replace(" ", "T")}Z`);
    if (!Number.isNaN(eta.getTime())) {
      return eta.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    }
  }
  return ride.pickupTime || "Time pending";
}

function money(value: number | string | undefined, symbol = "$") {
  const amount = Number(value || 0);
  if (!amount) return "";
  return `${symbol}${amount.toFixed(amount % 1 ? 2 : 0)}`;
}

function etaFromDistance(distance: number | null | undefined) {
  if (distance === null || distance === undefined || Number.isNaN(Number(distance))) return "ETA pending";
  const miles = Math.max(0, Number(distance));
  const minutes = Math.max(2, Math.round(miles * 3 + 2));
  return `${minutes} min away`;
}

function distanceCopy(ride: RidePost) {
  if ((ride.dispatchStatus || "").toUpperCase() === "ARRIVED") return "At pickup";
  const distance = ride.pickupDistanceMiles ?? ride.routeDeviationMiles ?? ride.distanceMiles;
  if (distance === null || distance === undefined) return "Distance calculating";
  return `${formatRideDistance(distance, ride)} from pickup`;
}

function pickupDropCopy(ride: RidePost) {
  const pickup = ride.pickupDistanceMiles === null || ride.pickupDistanceMiles === undefined
    ? ""
    : `${formatRideDistance(ride.pickupDistanceMiles, ride)} pickup`;
  const dropoff = ride.dropoffDistanceMiles === null || ride.dropoffDistanceMiles === undefined
    ? ""
    : `${formatRideDistance(ride.dropoffDistanceMiles, ride)} drop-off`;
  return [pickup, dropoff].filter(Boolean).join(" · ") || "Pickup/drop-off calculating";
}

function statusCopy(ride: RidePost) {
  const dispatch = (ride.dispatchStatus || "").toUpperCase();
  const status = (dispatch || ride.status || "ACTIVE").toUpperCase();
  // A resolved dispatch must keep its outcome label even when the original
  // pickup timestamp also makes the underlying ride post look expired.
  if (status === "NO_SHOW") {
    if (ride.activityRole !== "DRIVER_NOTIFICATION") return "Driver didn’t arrive";
    return /rider did not arrive|rider no.show/i.test(ride.dispatchCancellationReason || "")
      ? "Rider didn’t arrive"
      : "You missed this ride";
  }
  if (status === "COMPLETED") return "Completed";
  if (ride.isExpired) return "Expired";
  if (status === "RIDER_CANCELLED") return "Rider cancelled";
  if (status === "RIDER_NO_SHOW") return "Rider did not arrive";
  if (status === "DRIVER_NO_SHOW") return "Driver did not arrive";
  if (ride.activityRole === "MINE" && ride.stopsBefore != null && ["IN_PROGRESS", "EN_ROUTE", "ACCEPTED"].includes(status)
      && (ride.stopsBefore > 0 || ride.dispatchPhase === "DROPOFF")) return progressLabel(ride.stopsBefore, status === "ACCEPTED" && !ride.mixedStops);
  if (status === "ACCEPTED") return `${etaFromDistance(ride.pickupDistanceMiles)} · Accepted`;
  if (status === "EN_ROUTE") return tripHeading(isIncomingRiderRequest(ride), ride.dispatchPhase === "DROPOFF", (ride.dispatchPhase === "DROPOFF" ? ride.destination : ride.origin) || "");
  if (status === "ARRIVED") return "Driver arrived";
  if (status === "IN_PROGRESS") return "Ride in progress";
  if (ride.dispatchNotifiedCount) return `Matching · ${ride.dispatchNotifiedCount} nearby driver${ride.dispatchNotifiedCount === 1 ? "" : "s"} notified`;
  if (ride.dispatchNearestRadius) return `Matching within ${formatRideRadius(ride.dispatchNearestRadius, ride)}`;
  return titleCase(status);
}

function driverTripStatusCopy(ride: RidePost) {
  const status = (ride.dispatchStatus || ride.status || "ACTIVE").toUpperCase();
  if (status === "ACCEPTED") return "Booking confirmed";
  if (status === "EN_ROUTE") return "Trip active · Location sharing";
  if (status === "ARRIVED") return "Arrival sent to rider";
  if (status === "IN_PROGRESS") return "Ride in progress";
  return statusCopy(ride);
}

function isDriverListedRide(ride: RidePost) {
  return ride.activityRole === "MINE" && ride.role === "DRIVER";
}

function isIncomingRiderRequest(ride: RidePost) {
  return ride.activityRole === "DRIVER_NOTIFICATION";
}

function detourCopy(ride: RidePost) {
  const miles = ride.routeDeviationMiles;
  const minutes = ride.routeDeviationMinutes;
  if (miles === null || miles === undefined) return "Total detour: road check pending";
  const mileLabel = formatRideDistance(miles, ride);
  return minutes === null || minutes === undefined
    ? `Total detour: ${mileLabel} added · time pending`
    : `Total detour: ${Math.round(Number(minutes))} min · ${mileLabel} added`;
}

function firstName(data: BootstrapPayload | null) {
  return data?.user?.name?.split(" ")[0] || "there";
}

function isCoordinateOnly(value: string) {
  return /^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(value.trim());
}

function cleanRoutePoint(value?: string) {
  const raw = (value || "").replace(/\s+/g, " ").trim();
  if (!raw || isCoordinateOnly(raw)) return "";
  if (/^current location$/i.test(raw)) return "Current location";
  return raw;
}

function isMeaningfulRoutePoint(value?: string) {
  const label = cleanRoutePoint(value);
  if (!label) return false;
  if (/^(fdss?|dff|asdf|qwer|test|testing)$/i.test(label)) return false;
  return label.length >= 4;
}

function isDisplayableRide(ride: RidePost) {
  const origin = cleanRoutePoint(ride.origin);
  const destination = cleanRoutePoint(ride.destination);
  return isMeaningfulRoutePoint(origin) && isMeaningfulRoutePoint(destination) && origin.toLowerCase() !== destination.toLowerCase();
}

function isExpiredRide(ride: RidePost) {
  const status = String(ride.dispatchStatus || ride.status || "").toUpperCase();
  return Boolean(ride.isExpired || status === "EXPIRED");
}

function routeLabel(ride: RidePost) {
  return `${cleanRoutePoint(ride.origin) || "Pickup"} → ${cleanRoutePoint(ride.destination) || "Destination"}`;
}

function riderRequestRouteLabel(ride: RidePost) {
  return isIncomingRiderRequest(ride) ? `Rider route: ${routeLabel(ride)}` : routeLabel(ride);
}

function matchedListingLabel(ride: RidePost) {
  const origin = cleanRoutePoint(ride.matchedRouteOrigin);
  const destination = cleanRoutePoint(ride.matchedRouteDestination);
  if (!origin || !destination) return "";
  return `Matched to your listing: ${origin} → ${destination}`;
}

function rideActionLabel(ride: RidePost) {
  if (isDriverListedRide(ride)) return ride.isExpired ? "Expired route" : "Listed route";
  if (isIncomingRiderRequest(ride)) return "Rider request";
  return ride.role === "DRIVER" ? "Driver offer" : "Ride request";
}

function ratingTargetName(ride: RidePost) {
  const name = isIncomingRiderRequest(ride)
    ? ride.ownerName || "your rider"
    : ride.acceptedDriverName || "your driver";
  // System-owned seed/listing records should not masquerade as a person in
  // activity, detail, or rating surfaces.
  return /fairfares/i.test(name.trim()) ? "FairFares member" : name;
}

function ActivityIcon({ kind, color }: { kind: "route" | "items" | "riders" | "listings" | "calendar" | "person"; color: string }) {
  if (kind === "route") {
    return <View style={styles.routeGlyph}><View style={[styles.routeDot, styles.routeDotStart, { borderColor: color }]} /><View style={[styles.routeLine, styles.routeLineOne, { backgroundColor: color }]} /><View style={[styles.routeDot, styles.routeDotMiddle, { borderColor: color }]} /><View style={[styles.routeLine, styles.routeLineTwo, { backgroundColor: color }]} /><View style={[styles.routeDot, styles.routeDotEnd, { borderColor: color }]} /></View>;
  }
  const symbols = { route: "", items: "⬡", riders: "♙", listings: "☷", calendar: "□", person: "♙" };
  return <Text style={[styles.activityGlyph, { color }]}>{symbols[kind]}</Text>;
}

export function DashboardScreen({ blockStoreReview, data, onReserveRide, onRideMessage, onOpenHousing, onEditHousing, onOpenServices, onOpenRideOwner, onRequireLogin }: Props) {
  const { t, language } = useLanguage();
  const te = language === "te";
  const isLight = isLightAppearance(useColorScheme());
  const { width: windowWidth } = useWindowDimensions();
  const layout = useResponsiveLayout();
  const userId = Number(data?.user?.id || 0);
  const initialSnapshot = userId ? activitySnapshots.get(userId) : undefined;
  const [rides, setRides] = useState<RidePost[]>(() => initialSnapshot?.rides || []);
  const [bookings, setBookings] = useState<RentalServiceBooking[]>(() => initialSnapshot?.bookings || []);
  const [housingActivity, setHousingActivity] = useState<HousingActivityPost[]>(() => initialSnapshot?.housing || []);
  const [loading, setLoading] = useState(Boolean(userId && !initialSnapshot));
  const [refreshError, setRefreshError] = useState("");
  const [rideActionBusyId, setRideActionBusyId] = useState("");
  const [housingEditBusyId, setHousingEditBusyId] = useState("");
  const [housingCompletionBusyId, setHousingCompletionBusyId] = useState("");
  const [ratingRide, setRatingRide] = useState<RidePost | null>(null);
  const [ratingScore, setRatingScore] = useState(0);
  const [publicComment, setPublicComment] = useState(false);
  const [ratingComment, setRatingComment] = useState("");
  const [rideDetailsRide, setRideDetailsRide] = useState<RidePost | null>(null);
  const activityLoadSequenceRef = useRef(0);
  useEffect(() => { if (ratingRide) suppressStoreReview(); }, [ratingRide]);
  useStoreReview(userId, rides, Boolean(blockStoreReview || loading || ratingRide || rideDetailsRide ||
    rideActionBusyId || housingEditBusyId || housingCompletionBusyId));
  const [riderDriverLocations, setRiderDriverLocations] = useState<Record<string, RiderDriverLocation>>({});
  const driverLocationSubscription = useRef<Location.LocationSubscription | null>(null);
  const sharingDriverRideId = useRef("");

  function confirmHousingConnection(post: HousingActivityPost) {
    const isRequest = /need|looking|request/i.test(post.modeLabel);
    const outcome = isRequest ? "found a place" : "filled this place";
    Alert.alert(
      `Mark as ${isRequest ? "found" : "filled"}?`,
      `Use this only after you have ${outcome} through FairFares. The listing will leave search, and FairFares will count one confirmed housing connection.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          onPress: () => void (async () => {
            setHousingCompletionBusyId(post.id);
            try {
              await completeHousingConnection(post.id);
              setHousingActivity((current) => {
                const next = current.map((item) => item.id === post.id ? { ...item, status: "MATCHED", expiryLabel: "Matched" } : item);
                const snapshot = activitySnapshots.get(userId);
                if (snapshot) activitySnapshots.set(userId, { ...snapshot, housing: next, updatedAt: Date.now() });
                return next;
              });
            } catch (error) {
              Alert.alert("Could not update listing", error instanceof Error ? error.message : "Please try again.");
            } finally {
              setHousingCompletionBusyId("");
            }
          })()
        }
      ]
    );
  }

  useEffect(() => {
    let cancelled = false;
    async function loadActivity() {
      const loadSequence = ++activityLoadSequenceRef.current;
      if (!data?.user) {
        setRides([]);
        setBookings([]);
        setHousingActivity([]);
        setRefreshError("");
        return;
      }
      const cached = activitySnapshots.get(Number(data.user.id));
      if (cached) {
        setRides(cached.rides);
        setBookings(cached.bookings);
        setHousingActivity(cached.housing);
      }
      setLoading(!cached);
      setRefreshError("");
      const rideRead = getRideActivitySummary(20, 0).then((result) => result.rides);
      const bookingRead = getRentalBookings();
      const housingRead = getHousingActivity();
      // These sections are independent. Do not keep the entire Activity page
      // behind the slowest one (usually housing or rental history); the first
      // completed read is enough to replace the cold-start spinner while the
      // remaining cards continue filling in.
      void Promise.race([rideRead, bookingRead, housingRead]).finally(() => {
        if (!cancelled && loadSequence === activityLoadSequenceRef.current) setLoading(false);
      });
      const [rideResult, bookingResult, housingResult] = await Promise.allSettled([rideRead, bookingRead, housingRead]);
      if (cancelled || loadSequence !== activityLoadSequenceRef.current) return;
      const nextRides = rideResult.status === "fulfilled" ? rideResult.value : cached?.rides || [];
      const nextBookings = bookingResult.status === "fulfilled" ? bookingResult.value : cached?.bookings || [];
      const nextHousing = housingResult.status === "fulfilled" ? housingResult.value : cached?.housing || [];
      if (rideResult.status === "fulfilled") {
        setRides(nextRides);
      } else {
        setRides(nextRides);
        setRefreshError(rideResult.reason instanceof Error ? rideResult.reason.message : "Ride activity could not be refreshed.");
      }
      if (bookingResult.status === "fulfilled") {
        setBookings(nextBookings);
      } else {
        setBookings(nextBookings);
        setRefreshError((current) => current || (bookingResult.reason instanceof Error ? bookingResult.reason.message : "Rental bookings could not be refreshed."));
      }
      if (housingResult.status === "fulfilled") {
        setHousingActivity(nextHousing);
      } else {
        setHousingActivity(nextHousing);
        setRefreshError((current) => current || (housingResult.reason instanceof Error ? housingResult.reason.message : "Housing activity could not be refreshed."));
      }
      if (rideResult.status === "fulfilled" || bookingResult.status === "fulfilled" || housingResult.status === "fulfilled") {
        activitySnapshots.set(Number(data.user.id), { rides: nextRides, bookings: nextBookings, housing: nextHousing, updatedAt: Date.now() });
      }
      setLoading(false);
    }
    void loadActivity();
    // A driver or rider can update the same trip from another device. Keep the
    // Activity timeline current while it is visible instead of requiring a
    // tab change or a manual pull-to-refresh.
    const timer = setInterval(() => void loadActivity(), 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [data?.user?.id]);

  // Keep the complete, displayable activity feed intact. Expired/cancelled
  // rides are intentionally removed only from the *current* sections below;
  // they belong in Past so members retain their record of what happened.
  const displayableRides = useMemo(() => rides.filter(isDisplayableRide), [rides]);
  const cleanRides = useMemo(() => displayableRides.filter((ride) => !isExpiredRide(ride)), [displayableRides]);
  const driverListedRides = useMemo(() => cleanRides.filter(isDriverListedRide), [cleanRides]);
  const incomingRiderRequests = useMemo(() => cleanRides.filter(isIncomingRiderRequest), [cleanRides]);
  const pendingRiderRequests = useMemo(() => incomingRiderRequests.filter(isPendingRiderRequest), [incomingRiderRequests]);
  const upcomingRides = useMemo(() => {
    const confirmed = displayableRides.filter(ride => !isDriverListedRide(ride) && isConfirmedUpcomingTrip(ride));
    const seen = new Set<string>();
    return confirmed.filter((ride) => {
      const key = `${ride.activityRole || ""}:${ride.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => departureTimestamp(a) - departureTimestamp(b));
  }, [displayableRides]);
  const [cancelDatesFor, setCancelDatesFor] = useState("");
  const pendingGroups = new Map<string, RidePost[]>();
  for (const r of pendingRiderRequests) {
    if (r.requestGroup) pendingGroups.set(r.requestGroup, [...(pendingGroups.get(r.requestGroup) || []), r]);
  }
  for (const group of pendingGroups.values()) group.sort((a,b) => departureTimestamp(a)-departureTimestamp(b));

  async function updateDates(group: string, ids: string[], action: "ACCEPT" | "DECLINE" | "CANCELLED" | "RIDER_CANCELLED") {
    if (rideActionBusyId) return;
    setRideActionBusyId(ids[0]);
    try {
      const result = await decideRepeatRides(group, ids, action);
      setCancelDatesFor("");
      setRides((await getRideActivitySummary(20, 0)).rides);
      if (result.failed.length) {
        const dates = rides.filter(r => result.failed.includes(r.id)).map(r => r.pickupDate);
        Alert.alert(te ? "కొన్ని తేదీలు మారలేదు" : "Some dates could not be updated", dates.join(", "));
      }
    } catch {
      Alert.alert(te ? "యాక్టివిటీ మళ్లీ చూడండి" : "Refresh Activity to check the dates");
    } finally { setRideActionBusyId(""); }
  }

  const upcomingEntries = useMemo(() => {
    const listings = driverListedRides.filter(ride => ride.type === "CARPOOL_OFFER" && ride.status === "ACTIVE");
    const byListing = new Map(listings.map(ride => [ride.id, { ride, confirmed: [] as RidePost[], pending: [] as RidePost[] }]));
    const entries = Array.from(byListing.values());
    for (const ride of [...upcomingRides, ...pendingRiderRequests]) {
      const parent = isIncomingRiderRequest(ride) && ride.matchedRideId ? byListing.get(ride.matchedRideId) : undefined;
      const pending = isIncomingRiderRequest(ride) && isPendingRiderRequest(ride);
      // Terminal dispatches remain visible in Past, but must never be
      // attached to an active driver listing in Upcoming.
      if (!pending && !CONFIRMED_TRIP_STATUSES.has(String(ride.dispatchStatus || ride.status || "").toUpperCase())) continue;
      if (parent) {
        (pending ? parent.pending : parent.confirmed).push(ride);
      } else {
        // Keep rider bookings and requests without a visible offer accessible.
        entries.push({ ride, confirmed: pending ? [] : [ride], pending: pending ? [ride] : [] });
      }
    }
    return entries.sort((a, b) => departureTimestamp(a.ride) - departureTimestamp(b.ride));
  }, [driverListedRides, upcomingRides, pendingRiderRequests]);
  const pastRides = useMemo(() => {
    const seen = new Set<string>();
    const finishedOffers = new Set(displayableRides.filter(ride => ride.dispatchStatus === "COMPLETED" && isIncomingRiderRequest(ride)).map(ride => ride.matchedRideId));
    return displayableRides.filter((ride) => {
      if (isUpcomingRide(ride) || (isDriverListedRide(ride) && finishedOffers.has(ride.id))) return false;
      const key = `${ride.activityRole || ""}:${ride.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => completedAt(b) - completedAt(a));
  }, [displayableRides]);
  const upcomingBookings = useMemo(() => bookings.filter(isUpcomingBooking), [bookings]);
  const pastBookings = useMemo(() => bookings.filter((booking) => !isUpcomingBooking(booking)), [bookings]);
  const activeHousing = useMemo(() => housingActivity.filter((post) => post.status === "ACTIVE" && post.expiryLabel !== "Expired"), [housingActivity]);
  const pastHousing = useMemo(() => housingActivity.filter((post) => post.status !== "ACTIVE" || post.expiryLabel === "Expired"), [housingActivity]);

  // GPS polling does not update arrival, boarding or cancellation.
  const hasCurrentTrips = upcomingRides.length > 0 || pendingRiderRequests.length > 0;
  useEffect(() => {
    const userId = Number(data?.user?.id);
    if (!userId || rideActionBusyId) return;
    let cancelled = false;
    let reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== "active") return;
      reading = true;
      try {
        const rows = (await getRideActivitySummary(20, 0)).rides;
        if (cancelled) return;
        setRides(rows);
        const snapshot = activitySnapshots.get(userId);
        if (snapshot) activitySnapshots.set(userId, { ...snapshot, rides: rows });
      } catch {
        // Preserve the last confirmed trip through temporary connectivity loss.
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => void refresh(), hasCurrentTrips ? 10_000 : 45_000);
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") void refresh();
      else setRiderDriverLocations({});
    });
    return () => { cancelled = true; clearInterval(timer); listener.remove(); };
  }, [data?.user?.id, hasCurrentTrips, rideActionBusyId]);

  const liveDriverRide = useMemo(
    () => incomingRiderRequests.find((ride) => ["EN_ROUTE", "ARRIVED"].includes((ride.dispatchStatus || "").toUpperCase())) || null,
    [incomingRiderRequests]
  );
  const riderTripsWithLiveDriver = useMemo(
    () => upcomingRides.filter((ride) => !isIncomingRiderRequest(ride) && ["EN_ROUTE", "ARRIVED"].includes((ride.dispatchStatus || "").toUpperCase())),
    [upcomingRides]
  );

  useEffect(() => {
    if (!riderTripsWithLiveDriver.length) {
      setRiderDriverLocations({});
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      if (AppState.currentState !== "active") return;
      const rows = await Promise.all(riderTripsWithLiveDriver.map(async (ride) => {
        try {
          const response = await getRideDriverLocation(ride.id);
          return [ride.id, {
            available: response.available,
            phase: response.phase || ride.dispatchPhase,
            latitude: response.location?.latitude,
            longitude: response.location?.longitude,
            ageSeconds: response.location?.ageSeconds,
            etaMinutes: response.trip?.etaMinutes,
            distanceMiles: response.trip?.distanceMiles,
            source: response.trip?.source
          }] as const;
        } catch {
          return [ride.id, { available: false }] as const;
        }
      }));
      if (!cancelled) setRiderDriverLocations(Object.fromEntries(rows));
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 15_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [riderTripsWithLiveDriver]);

  useEffect(() => {
    let cancelled = false;
    async function maintainDriverLocation() {
      if (!liveDriverRide) {
        driverLocationSubscription.current?.remove();
        driverLocationSubscription.current = null;
        sharingDriverRideId.current = "";
        return;
      }
      if (sharingDriverRideId.current === liveDriverRide.id && driverLocationSubscription.current) return;
      const permission = await Location.getForegroundPermissionsAsync();
      if (cancelled || permission.status !== "granted") return;
      driverLocationSubscription.current?.remove();
      sharingDriverRideId.current = liveDriverRide.id;
      const subscription = await Location.watchPositionAsync(
        driverWatchOptions,
        (position) => {
          if (cancelled || Date.now() - position.timestamp > 60000) return;
          void publishDriverPosition(liveDriverRide.id, position).catch(() => undefined);
        }
      );
      if (cancelled) subscription.remove();
      else driverLocationSubscription.current = subscription;
    }
    void maintainDriverLocation().catch(() => setRefreshError("Could not start live location. Check location permissions."));
    return () => { cancelled = true; };
  }, [liveDriverRide?.id]);

  useEffect(() => () => {
    driverLocationSubscription.current?.remove();
    driverLocationSubscription.current = null;
  }, []);

  function handleReserveRide() {
    if (!data?.user) {
      onRequireLogin?.();
      return;
    }
    onReserveRide?.();
  }

  function handleListRide() {
    if (!data?.user) {
      onRequireLogin?.();
      return;
    }
    onOpenRideOwner?.();
  }

  function handleRideChat(ride: RidePost) {
    if (!data?.user) {
      onRequireLogin?.();
      return;
    }
    onRideMessage?.(ride);
  }

  async function handleRequestDecision(ride: RidePost, action: "ACCEPT" | "DECLINE" | "EN_ROUTE" | "ARRIVED" | "COMPLETED" | "CANCELLED" | "RIDER_CANCELLED" | "RIDER_NO_SHOW" | "DRIVER_NO_SHOW") {
    if (ride.isExpired && action === "ACCEPT") {
      Alert.alert("Request expired", "This ride date has passed, so the request can no longer be accepted.");
      return;
    }
    // A request started before this mutation can return an older Activity
    // snapshot after the server has accepted the ride. Invalidate that read
    // before applying the authoritative dispatch response.
    activityLoadSequenceRef.current += 1;
    setRideActionBusyId(ride.id);
    try {
      let backgroundAllowed = false;
      if (action === "EN_ROUTE") {
        const permission = await requestActiveTripLocationPermission();
        if (!permission.foreground) return;
        backgroundAllowed = permission.background;
        if (!permission.notifications) void explainAndroidNotificationSetup(ride.id);
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        await updateRideDriverLocation(ride.id, position.coords.latitude, position.coords.longitude, position.timestamp);
      }
      const updated = await respondToRideDispatch(ride.id, action, action === "RIDER_NO_SHOW" ? { reason: "Driver did not arrive" } : {});
      setRides((current) => {
        // Always render the server's authoritative result. A stale Activity
        // snapshot can omit the card that was just acted on (for example when
        // another device accepted it); mapping only existing rows made that
        // successful ride appear to vanish silently. Reinsert it when needed.
        const existing = current.some((item) => item.id === ride.id);
        const next = existing
          ? current.map((item) => item.id === ride.id ? { ...item, ...updated } : item)
          : [...current, { ...ride, ...updated }];
        const snapshot = activitySnapshots.get(userId);
        if (snapshot) activitySnapshots.set(userId, { ...snapshot, rides: next, updatedAt: Date.now() });
        return next;
      });
      if (action === "EN_ROUTE") {
        if (backgroundAllowed) {
          try {
            if (!(await startActiveRideLocationSharing(updated.id)).backgroundAvailable) throw new Error("Background location unavailable");
          } catch {
            // The state transition already succeeded. The foreground watcher
            // continues while the app is open, so don't report the ride update
            // itself as failed just because the OS declined the background task.
          void explainBackgroundLocationSetup(updated.id);
          }
        } else {
          void explainBackgroundLocationSetup(updated.id);
        }
      }
      if (action === "CANCELLED") {
        await stopActiveRideLocationSharing(ride.id);
      } else if (["COMPLETED", "DRIVER_NO_SHOW"].includes(action)) {
        await stopActiveRideLocationSharing();
      }
      if (action === "ACCEPT") {
        Alert.alert("Request accepted", `The seat is confirmed. You can continue in Chitthi.`);
      } else if (action === "DECLINE") {
        Alert.alert("Request declined", "The rider request has been declined.");
      } else if (action === "EN_ROUTE") {
        Alert.alert(
          "Rider notified",
          `The rider has been notified that you are on the way.${cleanRoutePoint(updated.origin || ride.origin) ? `\n\nPickup: ${cleanRoutePoint(updated.origin || ride.origin)}` : ""}`,
          [
            { text: "Later", style: "cancel" },
            { text: "Open map", onPress: () => void openRiderPickupRoute({ ...ride, ...updated }) },
          ],
        );
      } else if (action === "ARRIVED") {
        Alert.alert(
          "Rider notified",
          `The rider has been notified that you have arrived.${cleanRoutePoint(updated.destination || ride.destination) ? `\n\nNext: ${cleanRoutePoint(updated.destination || ride.destination)}` : ""}`,
          [
            { text: "Later", style: "cancel" },
            { text: "Open destination", onPress: () => void openRiderDestinationRoute({ ...ride, ...updated }) },
          ],
        );
      } else if (action === "RIDER_NO_SHOW") {
        Alert.alert(te ? "డ్రైవర్ రాలేదు" : "Driver didn’t arrive", te ? "మీ రిపోర్ట్ నమోదైంది. ఈ రైడ్ ముగిసింది." : "Your report was recorded. This ride has ended and was moved to Past activity.");
      } else if (action === "DRIVER_NO_SHOW") {
        Alert.alert("Missed pickup recorded", "This ride has been closed and the rider has been notified.");
      } else if (action === "CANCELLED" || action === "RIDER_CANCELLED") {
        Alert.alert("Ride cancelled", "The other person has been notified. Any eligible rider request can be matched with another driver.");
      } else {
        Alert.alert("Ride completed", "This carpool is now in Past activity.");
      }
    } catch (error) {
      Alert.alert("Ride update failed", error instanceof Error ? error.message : "Unable to update this rider request.");
    } finally {
      setRideActionBusyId("");
    }
  }

  function confirmRideCancellation(ride: RidePost, isRider: boolean) {
    Alert.alert(
      "Cancel this ride?",
      cancellationWarning(ride),
      [
        { text: "Keep ride", style: "cancel" },
        { text: "Cancel ride", style: "destructive", onPress: () => void handleRequestDecision(ride, isRider ? "RIDER_CANCELLED" : "CANCELLED") },
      ],
    );
  }

  function latestRideChatPreview(ride: RidePost) {
    const conversation = (data?.chat?.conversations || []).find((item) => item.rideId === ride.id || item.rideId === ride.acceptedDriverRideId || item.rideId === ride.matchedRideId);
    if (!conversation?.lastMessage) return "";
    if (/end-to-end encrypted message/i.test(conversation.lastMessage)) return "New secure Chitthi message";
    return conversation.lastMessage;
  }

  async function openRideRoute(ride: RidePost) {
    const origin = cleanRoutePoint(ride.origin);
    const destination = cleanRoutePoint(ride.destination);
    if (!origin || !destination) {
      Alert.alert("Route unavailable", "Pickup and destination are still being confirmed.");
      return;
    }
    const url = Platform.OS === "ios"
      ? `https://maps.apple.com/?saddr=${encodeURIComponent(origin)}&daddr=${encodeURIComponent(destination)}&dirflg=d`
      : `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&travelmode=driving`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert("Map unavailable", "The route could not be opened on this device.");
    }
  }

  async function openRiderPickupRoute(ride: RidePost) {
    const pickup = cleanRoutePoint(ride.origin);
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

  async function openRiderDestinationRoute(ride: RidePost) {
    const dropoff = cleanRoutePoint(ride.destination);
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

  async function openDriverLocation(ride: RidePost) {
    setRideActionBusyId(ride.id);
    try {
      if (isIncomingRiderRequest(ride)) {
        const hasLocationPermission = await requestUserLocationPermission({
          precise: true,
          title: "Location permission required",
          requestMessage: "Allow location while using FairFares to share your position with the matched rider.",
          settingsMessage: "Enable location for FairFares in Settings to share your position with the matched rider."
        });
        if (!hasLocationPermission) {
          return;
        }
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        await updateRideDriverLocation(ride.id, position.coords.latitude, position.coords.longitude, position.timestamp);
        Alert.alert("Driver location shared", "Your matched rider can now open your latest live location. Sharing continues while the trip is active and FairFares is open.");
        return;
      }
      const response = await getRideDriverLocation(ride.id);
      if (!response.available || !response.location) {
        Alert.alert("Driver location pending", "The driver's live location will appear after the driver starts the trip.");
        return;
      }
      if (response.location.ageSeconds > 90) {
        Alert.alert("Location may be outdated", "The driver has not sent a fresh location in the last 90 seconds. You can try again shortly.");
        return;
      }
      const { latitude, longitude } = response.location;
      const url = Platform.OS === "ios"
        ? `https://maps.apple.com/?ll=${latitude},${longitude}&q=${encodeURIComponent("FairFares driver")}`
        : `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert("Driver location unavailable", error instanceof Error ? error.message : "The live driver location could not be opened.");
    } finally {
      setRideActionBusyId("");
    }
  }

  async function submitRideRating() {
    if (!ratingRide || !ratingScore || !canReviewTrip(ratingRide, userId)) return;
    setRideActionBusyId(ratingRide.id);
    try {
      await rateCompletedRide(ratingRide.id, ratingScore, ratingComment, [], publicComment, ratingRide.ownerUserId);
      setRides((current) => current.map((ride) => ride.id === ratingRide.id ? { ...ride, myRating: ratingScore } : ride));
      setRatingRide(null);
      setRatingScore(0);
      setRatingComment(""); setPublicComment(false);
      Alert.alert("Rating submitted", "Thanks for helping keep the FairFares carpool community trustworthy.");
    } catch (error) {
      Alert.alert("Rating unavailable", error instanceof Error ? error.message : "Could not save this rating.");
    } finally {
      setRideActionBusyId("");
    }
  }

  function reportCompletedRideIssue(ride: RidePost) {
    const submit = async (category: "SAFETY" | "DRIVER_BEHAVIOR" | "PICKUP" | "ROUTE" | "PAYMENT" | "OTHER") => {
      setRideActionBusyId(ride.id);
      try {
        await reportMobileRideIssue(
          ride.id,
          category,
          `Reported from Activity for ${routeLabel(ride)} on ${compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}.`
        );
        Alert.alert("Report sent", "FairFares saved your report for review. We may contact you in Chitthi if more details are needed.");
      } catch (error) {
        Alert.alert("Could not send report", error instanceof Error ? error.message : "Please try again.");
      } finally {
        setRideActionBusyId("");
      }
    };
    Alert.alert("Report a problem", "Choose the issue that best describes what happened.", [
      { text: "Safety concern", style: "destructive", onPress: () => void submit("SAFETY") },
      { text: "Driver or rider behavior", onPress: () => void submit("DRIVER_BEHAVIOR") },
      { text: "Pickup or route", onPress: () => void submit("PICKUP") },
      { text: "Payment", onPress: () => void submit("PAYMENT") },
      { text: "Cancel", style: "cancel" }
    ]);
  }

  function renderLiveDriverPreview(ride: RidePost) {
    if (isIncomingRiderRequest(ride) || (ride.dispatchStatus || "").toUpperCase() !== "EN_ROUTE") return null;
    const location = riderDriverLocations[ride.id];
    const hasDriverPosition = Boolean(location?.available && Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
    // A driver coordinate is only a live position for a short period. Once
    // the driver has stopped sharing (for example after switching accounts on
    // one simulator), never continue to show the old route ETA as current.
    const locationIsFresh = Boolean(location?.ageSeconds !== undefined && location.ageSeconds <= 90);
    if (location?.phase && location.phase !== ride.dispatchPhase) return null;
    const eta = locationIsFresh && location?.etaMinutes
      ? ride.dispatchPhase === "DROPOFF" ? `${location.etaMinutes} min to destination` : `Driver is ${location.etaMinutes === 1 ? "1 min" : `${location.etaMinutes} mins`} away`
      : locationIsFresh && location?.distanceMiles !== null && location?.distanceMiles !== undefined
        ? `${formatRideDistance(location.distanceMiles, ride)} away`
        : locationIsFresh ? "Live location shared" : "Last shared location";
    const updated = location?.ageSeconds === undefined
      ? "Waiting for the driver to start sharing"
      : location.ageSeconds < 15 ? "Updated just now" : `Updated ${Math.max(1, Math.round(location.ageSeconds / 60))} min ago`;
    return (
      <View style={styles.driverLiveCard}>
        <View style={styles.driverLiveHeader}>
          <View style={styles.driverLiveCopy}>
            <Text style={styles.driverLiveTitle}>● Driver location</Text>
            <Text style={styles.driverLiveMeta}>{hasDriverPosition ? eta : updated}</Text>
          </View>
          <TouchableOpacity onPress={() => void openDriverLocation(ride)} accessibilityRole="button" accessibilityLabel={hasDriverPosition ? "Open driver's location in Maps" : "Refresh driver location"}>
            <Text style={styles.driverLiveOpen}>{hasDriverPosition ? (locationIsFresh ? "Open map ↗" : "Refresh") : "Refresh"}</Text>
          </TouchableOpacity>
        </View>
        {hasDriverPosition && !locationIsFresh ? <Text style={styles.driverLiveStaleCopy}>The driver has not shared an update recently. We’ll refresh this card when sharing resumes.</Text> : null}
      </View>
    );
  }

  function riderTripStatusLabel(ride: RidePost) {
    if (isIncomingRiderRequest(ride) || (ride.dispatchStatus || "").toUpperCase() !== "EN_ROUTE") return statusCopy(ride);
    const location = riderDriverLocations[ride.id];
    if (location?.ageSeconds !== undefined && location.ageSeconds > 90) return "Driver update paused";
    // Never turn the original match/detour distance into a live ETA. Only a
    // fresh road-provider response is allowed to say how many minutes away.
    if (location?.ageSeconds !== undefined && location.ageSeconds <= 90
      && location.etaMinutes && location.source !== "STRAIGHT_LINE") {
      return `${location.etaMinutes === 1 ? "1 min" : `${location.etaMinutes} min`} away · ${statusCopy(ride)}`;
    }
    return statusCopy(ride);
  }

  function renderArrivedDriverMap(ride: RidePost) {
    const location = riderDriverLocations[ride.id];
    const hasDriverPosition = Boolean(location?.available && Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
    const ageMinutes = location?.ageSeconds === undefined ? null : Math.max(1, Math.round(location.ageSeconds / 60));
    const updateLabel = location?.ageSeconds === undefined
      ? "Waiting for driver location"
      : location.ageSeconds < 15 ? "Updated just now" : `Last shared ${ageMinutes} min ago`;
    // A stale coordinate is useful as context, but must never look like an
    // ETA or an actively moving driver. Keep the full map for a recent share
    // and collapse older positions into a clear, compact action.
    const locationIsFresh = Boolean(location?.ageSeconds !== undefined && location.ageSeconds <= 90);
    return (
      <TouchableOpacity style={styles.arrivedDriverMapFallback} onPress={() => void openDriverLocation(ride)} accessibilityRole="button" accessibilityLabel="Open driver's last shared location in Maps">
        <View>
          <Text style={styles.arrivedDriverMapFallbackTitle}>Driver location</Text>
          <Text style={styles.arrivedDriverMapFallbackText}>{updateLabel}</Text>
        </View>
        <Text style={styles.arrivedDriverMapFallbackAction}>Open map ↗</Text>
      </TouchableOpacity>
    );
  }

  function renderPlannedRiderMap(ride: RidePost, driver: boolean) {
    if (driver) return null;
    const values = [ride.originLat, ride.originLng, ride.destinationLat, ride.destinationLng];
    if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
    return (
      <View style={{ height: 180, borderRadius: 18, overflow: "hidden", marginTop: 12 }} accessibilityLabel="Planned pickup and destination map">
        <EmbeddedRideMap
          origin={{ latitude: Number(ride.originLat), longitude: Number(ride.originLng) }}
          destination={{ latitude: Number(ride.destinationLat), longitude: Number(ride.destinationLng) }}
          originLabel={ride.origin}
          destinationLabel={ride.destination}
          tight
          preview
        />
      </View>
    );
  }

  function renderPendingRequest(ride: RidePost, grouped: boolean) {
    const group = ride.requestGroup && pendingGroups.get(ride.requestGroup);
    if (group && group.length > 1 && ride.requestGroup) {
      if (group[0].id !== ride.id) return null;
      const key = ride.requestGroup;
      return <View key={key} style={styles.rideMember}>
        <Text style={styles.requestBadge}>{ride.ownerName} · {group.length} {te ? "తేదీలు" : "dates"} · {ride.seats} {te ? (ride.seats === 1 ? "సీటు" : "సీట్లు") : (ride.seats === 1 ? "seat" : "seats")}</Text>
        <Text style={styles.requestRouteTitle}>{riderRequestRouteLabel(ride)} · {ride.pickupTime}</Text>
        <RepeatDates days={group.map(r => ({id:r.id, date:r.pickupDate}))} initial={group.map(r => r.id)}
          busy={!!rideActionBusyId} confirm={te ? "అంగీకరించండి" : "Accept selected"}
          submit={ids => void updateDates(key,ids,"ACCEPT")} decline={ids => void updateDates(key,ids,"DECLINE")}
          />
        <TouchableOpacity style={styles.primarySmallPill} onPress={() => handleRideChat(ride)}><Text style={styles.requestActionText}>{t("message")}</Text></TouchableOpacity>
      </View>;
    }
    return (
      <View key={`request-${ride.id}`} style={grouped ? styles.rideMember : styles.carpoolRequestRow}>
        <View style={styles.upcomingContent}>
          <Text style={styles.requestBadge}>{ride.ownerName || t("tripRider")}</Text>
          <Text style={styles.requestRouteTitle} numberOfLines={2}>{riderRequestRouteLabel(ride)}</Text>
          {!grouped && matchedListingLabel(ride) ? <Text style={styles.matchedListingText} numberOfLines={2}>{matchedListingLabel(ride)}</Text> : null}
          <Text style={styles.carpoolMiniMeta}>{detourCopy(ride)} · {pickupDropCopy(ride)}</Text>
          <View style={styles.metricRow}>
            <View style={styles.iconMetricPill}><ActivityIcon kind="person" color="#d5dbea" /><Text style={styles.iconMetricText}>{ride.seats || 1} passenger{ride.seats === 1 ? "" : "s"}</Text></View>
          </View>
        </View>
        <View style={styles.requestSide}>
          <View style={styles.requestDateRow}><ActivityIcon kind="calendar" color="#c2cada" /><Text style={styles.requestDateText}>{compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}</Text></View>
          <View style={styles.actionRow}>
            {!ride.isExpired && isPendingRiderRequest(ride) ? (
              <><TouchableOpacity style={styles.acceptPill} onPress={() => handleRequestDecision(ride, "ACCEPT")} disabled={rideActionBusyId === ride.id}><Text style={styles.requestActionText}>{rideActionBusyId === ride.id ? "Updating..." : "Accept"}</Text></TouchableOpacity><TouchableOpacity style={styles.declinePill} onPress={() => handleRequestDecision(ride, "DECLINE")} disabled={rideActionBusyId === ride.id}><Text style={styles.requestActionText}>Decline</Text></TouchableOpacity></>
            ) : null}
            <TouchableOpacity style={styles.primarySmallPill} onPress={() => handleRideChat(ride)}><Text style={styles.primarySmallPillText}>{t("message")}</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  function renderConfirmedTrip(ride: RidePost, grouped: boolean) {
    const driver = isIncomingRiderRequest(ride);
    const status = (ride.dispatchStatus || ride.status).toUpperCase();
    const name = driver ? ride.ownerName || t("tripRider") : ride.acceptedDriverName || t("tripDriver");
    const photo = driver || ride.acceptedDriverName ? ride.ownerPhotoUrl : undefined;
    // Older Activity responses can contain the private object reference.
    const photoUrl = photo?.startsWith("r2://")
      ? ride.ownerUserId ? `/api/chat/notification-avatar?user=${ride.ownerUserId}` : undefined
      : photo;
    const vehicle = driver ? "" : riderVehicleLabel(ride);
    const canCall = canCallRide(ride);
    const contribution = ride.matchedContributionPerSeat ?? ride.contributionPerSeat;
    return (
      <View key={`upcoming-${ride.activityRole}-${ride.id}`} style={grouped ? styles.rideMember : styles.carpoolRequestRow}>
        <View style={styles.upcomingContent}>
          <View style={styles.upcomingPerson}>
            <UserAvatar
              photoUrl={photoUrl}
              style={styles.upcomingAvatar}
              fallback={<Text style={styles.requestRouteTitle}>{avatarInitials(name, "FF")}</Text>}
            />
            <View style={styles.upcomingName}>
              <Text style={styles.carpoolMiniMeta}>{driver ? t("tripRider") : t("tripDriver")}</Text>
              <Text style={styles.requestRouteTitle}>{name}</Text>
            </View>
            <Text style={styles.requestBadge}>{status === "ACCEPTED" ? t("tripConfirmed") : ride.dispatchPhase === "DROPOFF" ? (status === "ARRIVED" ? "At destination" : "In transit") : titleCase(status)}</Text>
          </View>
          <Text style={styles.upcomingDate}>{compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}</Text>
          <Text style={styles.requestRouteTitle}>{routeLabel(ride)}</Text>
          {driver && !grouped && matchedListingLabel(ride) ? <Text style={styles.matchedListingText}>{matchedListingLabel(ride)}</Text> : null}
          <Text style={styles.carpoolMiniMeta}>{t("passengers")} · {ride.seats || 1}{contribution ? `   ·   ${money(contribution, ride.currencySymbol || "")} ${t("tripPerSeat")}` : ""}</Text>
          {vehicle ? <Text style={styles.requestRouteTitle}>{t("tripVehicle")} · {vehicle}</Text> : null}
          {renderPlannedRiderMap(ride, driver)}
          {renderLiveDriverPreview(ride)}
          {["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(status) && <TripSafety rideId={ride.id} />}
          {!driver && ride.pickupPin && status === "ARRIVED" && ride.dispatchPhase === "PICKUP" ? <Text style={styles.metricPill}>PIN {ride.pickupPin}</Text> : null}
          {ride.requestGroup && status === "ACCEPTED" && canCancelPickup(ride) && (() => {
            const group = ride.requestGroup!;
            const remaining = rides.filter(r => r.requestGroup === group && r.dispatchStatus === "ACCEPTED" && !r.isExpired && canCancelPickup(r))
              .sort((a,b) => departureTimestamp(a)-departureTimestamp(b));
            if (remaining.length < 2) return null;
            return cancelDatesFor !== ride.id ?
              <TouchableOpacity onPress={() => setCancelDatesFor(ride.id)}><Text style={styles.viewRequestsText}>{te ? "తేదీలు చూడండి" : "Manage dates"} · {remaining.length}</Text></TouchableOpacity>
              : <RepeatDates days={remaining.map(r => ({id:r.id,date:r.pickupDate}))} initial={[ride.id]}
                  busy={!!rideActionBusyId} close={() => setCancelDatesFor("")} confirm={te ? "రద్దు చేయండి" : "Cancel selected"}
                  submit={ids => Alert.alert(te ? `${ids.length} రైడ్‌లు రద్దు చేయాలా?` : `Cancel ${ids.length} ${ids.length === 1 ? "ride" : "rides"}?`,
                    te ? "చివరి నిమిషంలో రద్దు చేస్తే మీ ప్రొఫైల్‌పై ప్రభావం పడొచ్చు." : cancellationWarning(remaining.find(r => r.id === ids[0]) || ride),
                    [{text:te ? "వద్దు" : "Keep rides",style:"cancel"}, {text:te ? "రద్దు చేయండి" : "Cancel rides",style:"destructive",
                      onPress:() => void updateDates(group,ids,driver ? "CANCELLED" : "RIDER_CANCELLED")}])} />;
          })()}
          <View style={styles.actionRow}>
            <TouchableOpacity accessibilityRole="button" style={styles.primarySmallPill} onPress={() => handleRideChat(ride)}><Text style={styles.primarySmallPillText}>{t("message")}</Text></TouchableOpacity>
            {canCall ? <TouchableOpacity accessibilityRole="button" style={styles.detailsOutlinePill} onPress={() => void callRide(ride.id, ride.ownerUserId, language === "te")}><Text style={styles.secondaryPillText}>{t("tripCall")}</Text></TouchableOpacity> : null}
            <TouchableOpacity accessibilityRole="button" style={styles.detailsOutlinePill} onPress={() => void openRideRoute(ride)}><Text style={styles.secondaryPillText}>{t("tripRoute")}</Text></TouchableOpacity>
            {driver && status === "ARRIVED" && ride.dispatchPhase === "PICKUP" && riderNoShowEligible(ride) ? (
              <TouchableOpacity accessibilityRole="button" style={styles.declinePill} disabled={Boolean(rideActionBusyId)} onPress={() => {
                if (riderNoShowEligible(ride)) void handleRequestDecision(ride, "DRIVER_NO_SHOW");
                else Alert.alert("Not yet", "You can report a rider no-show 10 minutes after marking arrived.");
              }}><Text style={styles.requestActionText}>Rider didn’t arrive</Text></TouchableOpacity>
            ) : null}
            {canCancelPickup(ride) && !(driver && status === "ARRIVED" && ride.dispatchPhase === "PICKUP") ? (
              <TouchableOpacity accessibilityRole="button" style={styles.declinePill} disabled={Boolean(rideActionBusyId)} onPress={() => confirmRideCancellation(ride, !driver)}>
                <Text style={styles.requestActionText}>Cancel ride</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {!driver && <DriverNoShow ride={ride} busy={Boolean(rideActionBusyId)}
            report={() => void handleRequestDecision(ride, "RIDER_NO_SHOW")} />}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: layout.navClearance },
        layout.isTablet && { maxWidth: layout.contentMaxWidth, width: "100%", alignSelf: "center" }
      ]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.title}>{t("activity")}</Text>

      {loading && !rides.length && !bookings.length && !housingActivity.length ? (
        <View style={[styles.activityLoadingCard, isLight && styles.flatLightCard]} accessibilityRole="progressbar">
          <ActivityIndicator size="large" color={theme.colors.brand} />
          <Text style={styles.activityLoadingTitle}>{t("activityLoading")}</Text>
          <Text style={styles.activityLoadingCopy}>{t("activityLoadingCopy")}</Text>
        </View>
      ) : null}

      {!data?.user ? (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeTitle}>{t("loginToSeeTrips")}</Text>
          <Text style={styles.noticeCopy}>{t("loginToSeeTripsCopy")}</Text>
          <TouchableOpacity style={styles.primaryPill} onPress={onRequireLogin}>
            <Text style={styles.primaryPillText}>{t("login")}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{t("upcomingRides")}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={handleListRide} hitSlop={8}>
          <Text style={styles.viewRequestsText}>+ {t("listRide")}</Text>
        </TouchableOpacity>
      </View>
      <View style={[styles.carpoolHub, isLight && styles.carpoolHubLight]}>
        {!loading && !upcomingEntries.length ? <Text style={styles.emptyCopy}>{t("noUpcomingTrips")}</Text> : null}
        {upcomingEntries.map(({ ride, pending: allPending, confirmed }) => {
          const pending = allPending.filter(r => !r.requestGroup || pendingGroups.get(r.requestGroup)?.[0]?.id === r.id);
          const grouped = isDriverListedRide(ride);
          return (
            <View key={`${ride.activityRole}-${ride.id}`} style={grouped ? styles.rideGroup : undefined}>
              {grouped ? (
                <>
                  <View style={styles.activityGroupHeader}>
                    <Text style={styles.listingBadge}>{t("tripListed")}</Text>
                    <TouchableOpacity accessibilityRole="button" style={styles.primarySmallPill} onPress={() => onOpenRideOwner?.("listings", ride.id)}>
                      <Text style={styles.primarySmallPillText}>{t("manage")}</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.upcomingDate}>{compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}</Text>
                  <Text style={styles.requestRouteTitle}>{routeLabel(ride)}</Text>
                  <Text style={styles.carpoolMiniMeta}>{ride.seats || 1} {ride.seats === 1 ? "seat" : "seats"} · {ride.contributionPerSeat ? money(ride.contributionPerSeat, ride.currencySymbol || "") : "Direct agreement"}</Text>
                  {confirmed.length > 0 ? (
                    <View style={styles.listingSchedule}>
                      <Text style={styles.listingScheduleTitle}>{te ? "రైడర్ పికప్ సమయాలు" : "Rider pickup times"}</Text>
                      {confirmed
                        .slice()
                        .sort((a, b) => (a.dispatchStopOrder ?? Number.MAX_SAFE_INTEGER) - (b.dispatchStopOrder ?? Number.MAX_SAFE_INTEGER))
                        .map((rider, index) => (
                          <View key={`listing-pickup-${rider.id}`} style={styles.listingScheduleRow}>
                            <Text style={styles.listingScheduleName} numberOfLines={1}>{rider.ownerName || `${te ? "రైడర్" : "Rider"} ${index + 1}`}</Text>
                            <Text style={styles.listingScheduleTime}>{riderPickupTime(rider)}</Text>
                          </View>
                        ))}
                    </View>
                  ) : null}
                  {!confirmed.length && !allPending.length ? <Text style={styles.carpoolMiniMeta}>{t("noConfirmedRiders")}</Text> : null}
                </>
              ) : null}
              {pending.length > 0 ? <Text style={styles.carpoolGroupLabel}>{t("riderRequests")} · {pending.length}</Text> : null}
              {pending.map(request => renderPendingRequest(request, grouped))}
              {grouped && confirmed.length > 0 ? <Text style={styles.carpoolGroupLabel}>{t("tripConfirmed")} · {confirmed.length}</Text> : null}
              {confirmed.map(trip => renderConfirmedTrip(trip, grouped))}
            </View>
          );
        })}
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{t("yourPropertyListings")}</Text>
        <Text style={styles.sectionMeta}>{activeHousing.length} {t("current")} · {pastHousing.length} {t("previous")}</Text>
      </View>
      {activeHousing.length ? activeHousing.slice(0, 4).map((post) => (
        <View key={`active-housing-${post.id}`} style={styles.historyRow}>
          <TouchableOpacity style={styles.listingRowMain} onPress={() => onOpenHousing?.(post.id)} accessibilityRole="button" accessibilityLabel={`Open ${post.title}`}>
            <View style={styles.rowIcon}><Text style={styles.rowIconText}>🛏</Text></View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{post.title}</Text>
              <Text style={styles.rowMeta}>{post.location} · {post.expiryLabel}</Text>
            </View>
          </TouchableOpacity>
          <View style={styles.listingActions}>
            <TouchableOpacity style={styles.listingAction} disabled={Boolean(housingEditBusyId)} onPress={() => void (async () => { setHousingEditBusyId(post.id); try { await onEditHousing?.(post.id); } finally { setHousingEditBusyId(""); } })()} accessibilityRole="button" accessibilityLabel={`Edit ${post.title}`}>
              {housingEditBusyId === post.id ? <ActivityIndicator size="small" color={theme.colors.brand} /> : <Text style={styles.listingActionText}>✎ {t("edit")}</Text>}
            </TouchableOpacity>
            <TouchableOpacity style={styles.listingAction} onPress={() => void shareHousingListing(post)} accessibilityRole="button" accessibilityLabel={`Share ${post.title}`}>
              <Text style={styles.listingActionText}>↗ {t("share")}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.listingAction} disabled={Boolean(housingCompletionBusyId)} onPress={() => confirmHousingConnection(post)} accessibilityRole="button" accessibilityLabel={`Mark ${post.title} as ${/need|looking|request/i.test(post.modeLabel) ? "found" : "filled"}`}>
              {housingCompletionBusyId === post.id ? <ActivityIndicator size="small" color={theme.colors.brand} /> : <Text style={styles.listingActionText}>{/need|looking|request/i.test(post.modeLabel) ? "✓ Found" : "✓ Filled"}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      )) : !loading ? (
        <TouchableOpacity style={styles.emptyPast} onPress={() => onOpenHousing?.()}>
          <Text style={styles.emptyTitle}>{t("noCurrentListings")}</Text>
          <Text style={styles.emptyCopy}>{t("noCurrentListingsCopy")}</Text>
        </TouchableOpacity>
      ) : null}

      {refreshError ? (
        <View style={styles.syncNotice} accessibilityLiveRegion="polite">
          <Text style={styles.syncNoticeDot}>•</Text>
          <Text style={styles.syncNoticeText}>Activity is syncing. Existing information remains available.</Text>
        </View>
      ) : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{t("past")}</Text>
      </View>

      {pastRides.slice(0, 2).map((ride) => (
        <TouchableOpacity key={`past-ride-${ride.id}`} style={styles.pastFeature} activeOpacity={0.88} onPress={() => setRideDetailsRide(ride)} accessibilityRole="button" accessibilityLabel={`Open completed ride details for ${routeLabel(ride)}`}>
          <Text style={styles.roleBadge}>{te && statusCopy(ride) === "Completed" ? "పూర్తయింది" : statusCopy(ride)}</Text>
          <Text style={styles.cardTitle} numberOfLines={2}>{routeLabel(ride)}</Text>
          <Text style={styles.cardMeta}>{compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}</Text>
          <Text style={styles.cardMeta}>{ride.contributionPerSeat ? money(ride.contributionPerSeat, ride.currencySymbol || "") : "Direct agreement"}</Text>
          <View style={styles.actionRow}>
            {canReviewTrip(ride, userId) && (ride.myRating ? <View style={styles.ratedPill}><Text style={styles.ratedPillText}>{"★".repeat(ride.myRating)} {te ? "రేటింగ్ ఇచ్చారు" : "Rated"}</Text></View> : <TouchableOpacity style={styles.secondaryPill} onPress={() => { setRatingRide(ride); setRatingScore(0); setRatingComment(""); setPublicComment(false); }}><Text style={styles.secondaryPillText}>☆ {te ? (isIncomingRiderRequest(ride) ? "ప్రయాణికుడికి రేటింగ్ ఇవ్వండి" : "డ్రైవర్‌కు రేటింగ్ ఇవ్వండి") : isIncomingRiderRequest(ride) ? "Rate rider" : "Rate driver"}</Text></TouchableOpacity>)}
            <TouchableOpacity style={styles.secondaryPill} onPress={handleReserveRide}>
              <Text style={styles.secondaryPillText}>↻ Rebook</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      ))}

      {pastRides.slice(2, 5).map((ride) => (
        <TouchableOpacity key={`past-row-${ride.id}`} style={styles.historyRow} onPress={() => setRideDetailsRide(ride)}>
          <View style={styles.rowIcon}><Text style={styles.rowIconText}>🚘</Text></View>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle} numberOfLines={2}>{routeLabel(ride)}</Text>
            <Text style={styles.rowMeta}>{compactDate(ride.pickupDate || ride.startDate, ride.pickupTime)}</Text>
            <Text style={styles.rowMeta}>{ride.contributionPerSeat ? money(ride.contributionPerSeat, ride.currencySymbol || "") : "Direct agreement"}</Text>
          </View>
          <Text style={styles.rebookText}>Rebook</Text>
        </TouchableOpacity>
      ))}

      {pastBookings.slice(0, 4).map((booking) => (
        <TouchableOpacity key={`past-booking-${booking.id}`} style={styles.historyRow} onPress={() => onOpenServices?.(booking.id)}>
          <View style={styles.rowIcon}><Text style={styles.rowIconText}>🚗</Text></View>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{booking.carName || "Rental car"}</Text>
            <Text style={styles.rowMeta}>{compactDate(booking.pickupDate, booking.pickupTime)}</Text>
            <Text style={styles.rowMeta}>{booking.totalLabel || money(booking.total)}</Text>
          </View>
          <Text style={styles.rebookText}>Details</Text>
        </TouchableOpacity>
      ))}

      {pastHousing.slice(0, 4).map((post) => (
        <TouchableOpacity key={`housing-${post.id}`} style={styles.historyRow} onPress={() => onOpenHousing?.(post.id)}>
          <View style={styles.rowIcon}><Text style={styles.rowIconText}>🛏</Text></View>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{post.title}</Text>
            <Text style={styles.rowMeta}>{post.location} · {post.expiryLabel}</Text>
          </View>
          <Text style={styles.rebookText}>Open</Text>
        </TouchableOpacity>
      ))}

      {!loading && !pastRides.length && !pastBookings.length && !pastHousing.length ? (
        <View style={styles.emptyPast}>
          <Text style={styles.emptyTitle}>{t("noPastActivity")}</Text>
          <Text style={styles.emptyCopy}>{t("noPastActivityCopy")}</Text>
        </View>
      ) : null}
    </ScrollView>
    <Modal visible={Boolean(rideDetailsRide)} animationType="slide" onRequestClose={() => setRideDetailsRide(null)}>
      <View style={styles.rideDetailsScreen}>
        <View style={styles.rideDetailsHeader}>
          <TouchableOpacity style={styles.rideDetailsClose} onPress={() => setRideDetailsRide(null)} accessibilityRole="button" accessibilityLabel="Close ride details"><Text style={styles.rideDetailsCloseText}>×</Text></TouchableOpacity>
          <Text style={styles.rideDetailsHeaderTitle}>Ride details</Text>
          <View style={styles.rideDetailsHeaderSpacer} />
        </View>
        {rideDetailsRide ? (
          <ScrollView contentContainerStyle={styles.rideDetailsContent} showsVerticalScrollIndicator={false}>
            {Number.isFinite(rideDetailsRide.originLat) && Number.isFinite(rideDetailsRide.originLng) && Number.isFinite(rideDetailsRide.destinationLat) && Number.isFinite(rideDetailsRide.destinationLng) ? (
              <View style={styles.rideDetailsMap}>
                <EmbeddedRideMap
                  origin={{ latitude: Number(rideDetailsRide.originLat), longitude: Number(rideDetailsRide.originLng) }}
                  destination={{ latitude: Number(rideDetailsRide.destinationLat), longitude: Number(rideDetailsRide.destinationLng) }}
                  originLabel="Pickup"
                  destinationLabel="Drop-off"
                />
              </View>
            ) : (
              <View style={styles.rideDetailsMapFallback}><Text style={styles.rideDetailsMapFallbackText}>Route map unavailable</Text></View>
            )}
            <View style={styles.rideDetailsSummary}>
              <View style={styles.rideDetailsTitleRow}>
                <View style={styles.rideDetailsTitleCopy}><Text style={styles.rideDetailsEyebrow}>{te ? "పూర్తయిన ప్రయాణం" : "Completed carpool"}</Text><Text style={styles.rideDetailsTitle}>Ride with {ratingTargetName(rideDetailsRide)}</Text></View>
                <View style={styles.rideDetailsAvatar}><Text style={styles.rideDetailsAvatarText}>{avatarInitials(ratingTargetName(rideDetailsRide), "FF")}</Text></View>
              </View>
              <Text style={styles.rideDetailsDate}>{compactDate(rideDetailsRide.pickupDate || rideDetailsRide.startDate, rideDetailsRide.pickupTime)}</Text>
              {rideDetailsRide.contributionPerSeat ? <Text style={styles.rideDetailsPrice}>{money(rideDetailsRide.contributionPerSeat, rideDetailsRide.currencySymbol || "")} agreed contribution</Text> : <Text style={styles.rideDetailsPrice}>Direct agreement</Text>}
            </View>
            <View style={styles.rideDetailsTimeline}>
              <View style={styles.rideDetailsTimelineRow}><View style={styles.timelineStartDot} /><View style={styles.rideDetailsTimelineCopy}><Text style={styles.rideDetailsTimelineLabel}>Pickup</Text><Text style={styles.rideDetailsTimelineValue}>{cleanRoutePoint(rideDetailsRide.origin) || "Pickup location"}</Text></View></View>
              <View style={styles.timelineConnector} />
              <View style={styles.rideDetailsTimelineRow}><View style={styles.timelineEndDot} /><View style={styles.rideDetailsTimelineCopy}><Text style={styles.rideDetailsTimelineLabel}>Drop-off</Text><Text style={styles.rideDetailsTimelineValue}>{cleanRoutePoint(rideDetailsRide.destination) || "Drop-off location"}</Text></View></View>
            </View>
            {canReviewTrip(rideDetailsRide, userId) && !rideDetailsRide.myRating && <TouchableOpacity style={styles.rideDetailsRow} onPress={() => { setRideDetailsRide(null); setRatingRide(rideDetailsRide); setRatingScore(rideDetailsRide.myRating || 0); setRatingComment(""); setPublicComment(false); }}><Text style={styles.rideDetailsRowIcon}>☆</Text><View style={styles.rideDetailsRowCopy}><Text style={styles.rideDetailsRowTitle}>{te ? "ఈ ప్రయాణానికి రేటింగ్ ఇవ్వండి" : "Rate this ride"}</Text><Text style={styles.rideDetailsRowText}>{te ? "మీ అభిప్రాయం మాకు ముఖ్యం." : "Your feedback helps keep FairFares trusted."}</Text></View><Text style={styles.rideDetailsChevron}>›</Text></TouchableOpacity>}
            <View style={styles.rideDetailsRow}><Text style={styles.rideDetailsRowIcon}>⌂</Text><View style={styles.rideDetailsRowCopy}><Text style={styles.rideDetailsRowTitle}>Your addresses stay private</Text><Text style={styles.rideDetailsRowText}>After the ride, the driver cannot view your pickup or drop-off details.</Text></View></View>
            <TouchableOpacity style={styles.rideDetailsRow} onPress={() => Alert.alert("Trip summary", `${routeLabel(rideDetailsRide)}\n${compactDate(rideDetailsRide.pickupDate || rideDetailsRide.startDate, rideDetailsRide.pickupTime)}\n${rideDetailsRide.contributionPerSeat ? money(rideDetailsRide.contributionPerSeat, rideDetailsRide.currencySymbol || "") : "Direct agreement"}`)}><Text style={styles.rideDetailsRowIcon}>▤</Text><View style={styles.rideDetailsRowCopy}><Text style={styles.rideDetailsRowTitle}>{te ? "ప్రయాణ వివరాలు" : "Trip summary"}</Text><Text style={styles.rideDetailsRowText}>Review the route, date, and agreed contribution.</Text></View><Text style={styles.rideDetailsChevron}>›</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.rideDetailsRow, styles.rideDetailsReport]} onPress={() => reportCompletedRideIssue(rideDetailsRide)}><Text style={styles.rideDetailsRowIcon}>!</Text><View style={styles.rideDetailsRowCopy}><Text style={styles.rideDetailsRowTitle}>Report a problem with this ride</Text><Text style={styles.rideDetailsRowText}>Send FairFares the trip details and your concern.</Text></View><Text style={styles.rideDetailsChevron}>›</Text></TouchableOpacity>
          </ScrollView>
        ) : null}
      </View>
    </Modal>
    {!ratingRide && !rideDetailsRide && !upcomingRides.some(ride => ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(ride.dispatchStatus || "")) && <RiderFeedback rows={rides} userId={userId}
      onRated={(id, score) => setRides(rows => rows.map(row => row.id === id ? { ...row, myRating: score } : row))} />}
    <Modal visible={Boolean(ratingRide && canReviewTrip(ratingRide, userId))} transparent animationType="fade" onRequestClose={() => setRatingRide(null)}>
      <View style={styles.ratingBackdrop}>
        <View style={styles.ratingSheet}>
          <TouchableOpacity style={styles.ratingClose} onPress={() => setRatingRide(null)} accessibilityLabel="Close rating"><Text style={styles.ratingCloseText}>×</Text></TouchableOpacity>
          <ScrollView style={styles.ratingScroll} contentContainerStyle={styles.ratingContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.ratingEyebrow}>{te ? "పూర్తయిన ప్రయాణం" : "Completed carpool"}</Text>
            <Text style={styles.ratingTitle}>{te ? "మీ ప్రయాణం ఎలా ఉంది?" : `How was your trip with ${ratingRide ? ratingTargetName(ratingRide) : "this member"}?`}</Text>
            <View style={styles.ratingPersonRow}><View style={styles.ratingPersonAvatar}><Text style={styles.ratingPersonAvatarText}>{ratingRide ? avatarInitials(ratingTargetName(ratingRide), "FF") : "FF"}</Text></View><View style={styles.ratingPersonCopy}><Text style={styles.ratingPersonName}>{ratingRide ? ratingTargetName(ratingRide) : "FairFares member"}</Text><Text style={styles.ratingPersonRole}>{ratingRide && isIncomingRiderRequest(ratingRide) ? "Rider" : "Driver"} · FairFares member</Text></View></View>
            {ratingRide ? <View style={styles.ratingTripCard}><Text style={styles.ratingTripLabel}>{te ? "ప్రయాణ వివరాలు" : "Trip summary"}</Text><Text style={styles.ratingTripRoute}>{routeLabel(ratingRide)}</Text><View style={styles.ratingTripMetaRow}><Text style={styles.ratingTripMeta}>{compactDate(ratingRide.pickupDate || ratingRide.startDate, ratingRide.pickupTime)}</Text><Text style={styles.ratingTripContribution}>{ratingRide.contributionPerSeat ? `${money(ratingRide.contributionPerSeat, ratingRide.currencySymbol || "")} agreed contribution` : "Direct agreement"}</Text></View></View> : null}
            <View style={styles.ratingDivider} />
            <Text style={styles.ratingSectionTitle}>{ratingRide && isIncomingRiderRequest(ratingRide) ? (te ? "ప్రయాణికుడికి రేటింగ్ ఇవ్వండి" : "Rate your rider") : (te ? "డ్రైవర్‌కు రేటింగ్ ఇవ్వండి" : "Rate your driver")}</Text>
            <Text style={styles.ratingCopy}>{te ? "మీ రేటింగ్ సురక్షితమైన ప్రయాణాలకు సహాయపడుతుంది." : "Your rating helps build a safer and more dependable FairFares community."}</Text>
            <View style={styles.ratingStars}>{[1, 2, 3, 4, 5].map((score) => <TouchableOpacity key={score} style={styles.ratingStarButton} onPress={() => setRatingScore(score)} accessibilityLabel={`${score} star rating`}><Text style={[styles.ratingStar, score <= ratingScore && styles.ratingStarSelected]}>★</Text></TouchableOpacity>)}</View>
            <Text style={styles.ratingScoreLabel}>{ratingScore ? (te ? ["", "బాగాలేదు", "పర్వాలేదు", "బాగుంది", "చాలా బాగుంది", "అద్భుతం"] : ["", "Poor", "Fair", "Good", "Great", "Excellent"])[ratingScore] : te ? "స్టార్ ఎంచుకోండి" : "Tap a star to rate"}</Text>
            <Text style={styles.ratingFeedbackLabel}>{te ? "మీ అభిప్రాయం " : "Feedback "}<Text style={styles.ratingOptional}>{te ? "· ఐచ్ఛికం" : "· Optional"}</Text></Text>
            <TextInput style={styles.ratingComment} value={ratingComment} onChangeText={setRatingComment} placeholder={te ? "మీ అభిప్రాయాన్ని పంచుకోండి" : "Share anything FairFares should know"} placeholderTextColor={theme.colors.muted} multiline maxLength={500} />
            <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: publicComment }} onPress={() => setPublicComment(value => !value)} style={{ paddingVertical: 12 }}>
              <Text style={styles.ratingCopy}>{publicComment ? "☑ " : "☐ "}{te ? "నా పేరు చూపించకుండా ఈ సమీక్షను ప్రొఫైల్‌లో ప్రచురించండి" : "Publish this comment on their profile without my name"}</Text>
              <Text style={styles.ratingOptional}>{te ? "స్టార్ రేటింగ్ అందరికీ కనిపిస్తుంది. ఎంచుకోకపోతే మీ వ్యాఖ్య ఫెయిర్‌ఫేర్స్‌కు మాత్రమే కనిపిస్తుంది." : "Stars are public. Unchecked comments go only to FairFares."}</Text>
            </TouchableOpacity>
          </ScrollView>
          <TouchableOpacity style={[styles.ratingSubmit, !ratingScore && styles.ratingSubmitDisabled]} disabled={!ratingScore || Boolean(rideActionBusyId)} onPress={() => void submitRideRating()}><Text style={styles.ratingSubmitText}>{te ? (rideActionBusyId ? "పంపుతున్నాం…" : ratingScore ? "రేటింగ్ పంపండి" : "రేటింగ్ ఎంచుకోండి") : rideActionBusyId ? "Submitting..." : ratingScore ? `Submit ${ratingScore}-star rating` : "Choose a rating"}</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  inlineLoading: { flexDirection: "row", alignItems: "center", gap: 7 },
  activityLoadingCard: { minHeight: 150, alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.line, backgroundColor: theme.colors.panel, padding: 20 },
  activityLoadingTitle: { color: theme.colors.text, fontSize: 16, fontWeight: "800" },
  activityLoadingCopy: { color: theme.colors.muted, fontSize: 13, textAlign: "center" },
  screen: { flex: 1, backgroundColor: theme.colors.bg },
  content: { padding: theme.spacing.md, paddingBottom: 104, gap: 12 },
  title: { color: theme.colors.text, ...theme.typography.screenTitle },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: theme.spacing.sm },
  sectionTitle: { color: theme.colors.text, ...theme.typography.sectionTitle },
  sectionMeta: { color: theme.colors.muted, fontWeight: "600", fontSize: 13 },
  noticeCard: { ...theme.depth.card, padding: theme.spacing.lg, gap: theme.spacing.sm },
  noticeTitle: { color: theme.colors.text, ...theme.typography.sectionTitle },
  noticeCopy: { color: theme.colors.muted, ...theme.typography.body },
  primaryPill: { alignSelf: "flex-start", backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, paddingHorizontal: 20, paddingVertical: 12 },
  primaryPillText: { color: "#fff", ...theme.typography.button },
  emptyTripCard: { minHeight: 112, backgroundColor: theme.colors.panel, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.line, padding: theme.spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.spacing.md },
  flatLightCard: { borderColor: "rgba(255,255,255,0.72)", borderRadius: 18, backgroundColor: "rgba(255,255,255,0.92)", shadowColor: "#101828", shadowOpacity: 0.13, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 5 },
  emptyTripText: { flex: 1, minWidth: 0 },
  emptyTitle: { color: theme.colors.text, fontSize: 17, fontWeight: "700" },
  emptyCopy: { color: theme.colors.muted, fontSize: 13, fontWeight: "600", marginTop: 3 },
  emptyIconBox: { width: 44, height: 44, borderRadius: 15, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  emptyIcon: { fontSize: 24 },
  rideGroup: { backgroundColor: theme.colors.panel2, borderRadius: 15, borderLeftWidth: 3, borderLeftColor: "#7653f6", padding: 12, gap: 8 },
  rideMember: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.line, paddingTop: 10, gap: 6 },
  upcomingContent: { flex: 1, minWidth: 0, gap: 7, padding: 3 },
  upcomingPerson: { flexDirection: "row", gap: 10, alignItems: "center" },
  upcomingName: { flex: 1, minWidth: 0, gap: 2 },
  upcomingAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(25,183,117,0.24)", alignItems: "center", justifyContent: "center" },
  upcomingDate: { color: theme.colors.text, fontSize: 15, fontWeight: "700" },
  upcomingCarousel: { gap: 10, paddingRight: 10 },
  rideCard: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.colors.line, padding: theme.spacing.md, gap: theme.spacing.sm },
  latestChatPreview: { color: theme.colors.soft, backgroundColor: "rgba(59,130,246,0.12)", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, fontWeight: "500", overflow: "hidden" },
  driverLiveCard: { backgroundColor: "rgba(27,94,72,0.18)", borderWidth: 1, borderColor: "rgba(88,214,154,0.48)", borderRadius: 14, padding: 11, gap: 9 },
  driverLiveHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  driverLiveCopy: { flex: 1, minWidth: 0 },
  driverLiveTitle: { color: "#82EDB1", fontSize: 13, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.45 },
  driverLiveMeta: { color: theme.colors.soft, fontSize: 12, fontWeight: "600", marginTop: 3 },
  driverLiveOpen: { color: "#9BEFC0", fontSize: 12, fontWeight: "900", paddingHorizontal: 5, paddingVertical: 5 },
  driverLiveStaleCopy: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  // The rider needs enough map context to recognise the driver's approach;
  // keep it dominant without turning the upcoming-trip card into a full map.
  driverLiveMap: { height: 190, borderRadius: 11, overflow: "hidden", backgroundColor: "#16231e" },
  driverLiveMapCaption: { position: "absolute", left: 8, bottom: 8, backgroundColor: "rgba(4,18,12,0.82)", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  driverLiveMapCaptionText: { color: "#E9FFF2", fontSize: 11, fontWeight: "800" },
  arrivedVehicleCard: { backgroundColor: "rgba(34,197,94,0.14)", borderWidth: 1, borderColor: "rgba(34,197,94,0.48)", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13, gap: 12 },
  arrivedVehicleLabel: { color: "#84E8B0", fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 },
  arrivedMapSection: { gap: 6 },
  arrivedSectionHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 10 },
  arrivedSectionTitle: { color: "#E9FFF2", fontSize: 12, fontWeight: "900", letterSpacing: 0.25 },
  arrivedSectionMeta: { color: "#AABCB4", fontSize: 11, fontWeight: "700", textAlign: "right", flexShrink: 1 },
  arrivedDriverMap: { height: 82, borderRadius: 10, overflow: "hidden", backgroundColor: "#16231e" },
  arrivedDriverMapFallback: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, borderRadius: 10, backgroundColor: "rgba(7,41,29,0.58)", paddingHorizontal: 12 },
  arrivedDriverMapFallbackTitle: { color: "#E9FFF2", fontSize: 12, fontWeight: "900" },
  arrivedDriverMapFallbackText: { color: "#AABCB4", fontSize: 11, fontWeight: "700", marginTop: 2 },
  arrivedDriverMapFallbackAction: { color: "#8FE6B5", fontSize: 12, fontWeight: "900" },
  licensePlateSection: { gap: 6 },
  licensePlate: { position: "relative", minHeight: 73, backgroundColor: "#FDFEFC", borderWidth: 2, borderColor: "#183B76", borderRadius: 11, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, paddingTop: 7, paddingBottom: 6, overflow: "hidden" },
  licensePlateBolt: { position: "absolute", top: 8, width: 12, height: 6, borderRadius: 4, backgroundColor: "#D7D9D6", borderWidth: 1, borderColor: "#A9ACA8" },
  licensePlateBoltLeft: { left: 22 },
  licensePlateBoltRight: { right: 22 },
  licensePlateState: { color: "#183B76", fontSize: 11, lineHeight: 13, fontWeight: "900", letterSpacing: 1.7, textTransform: "uppercase" },
  licensePlateRule: { width: "76%", height: 2, borderRadius: 2, backgroundColor: "#F5A623", marginTop: 3, marginBottom: 2 },
  licensePlateNumber: { width: "100%", color: "#123A79", fontSize: 27, lineHeight: 31, fontWeight: "900", letterSpacing: 2.2, textAlign: "center" },
  licensePlateFooter: { color: "#B87912", fontSize: 7, fontWeight: "900", letterSpacing: 0.8, marginTop: 1 },
  cardTitle: { color: theme.colors.text, ...theme.typography.cardTitle },
  routeText: { color: theme.colors.soft, fontSize: 16, fontWeight: "700", lineHeight: 22 },
  cardMeta: { color: theme.colors.muted, ...theme.typography.body },
  metricRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm },
  metricPill: { color: theme.colors.text, backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 7, fontWeight: "700", fontSize: 13, overflow: "hidden" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm, marginTop: 2 },
  primaryRideActionRow: { flexDirection: "row", gap: theme.spacing.sm, marginTop: 2 },
  ridePrimaryAction: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#16a34a", borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 10 },
  rideCancelAction: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#dc2626", borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 10 },
  rideDangerActionRow: { marginTop: theme.spacing.sm },
  rideUtilityRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm, marginTop: theme.spacing.sm },
  rideUtilityButton: { flexGrow: 1, flexBasis: "30%", minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(53, 60, 68, 0.9)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 10, shadowColor: "#000", shadowOpacity: 0.28, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  secondaryPill: { backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, paddingHorizontal: 16, paddingVertical: 10 },
  secondaryPillText: { color: theme.colors.text, fontWeight: "500", fontSize: 12, textAlign: "center", alignSelf: "center" },
  ratedPill: { backgroundColor: "rgba(245,166,35,0.15)", borderWidth: 1, borderColor: "rgba(245,166,35,0.45)", borderRadius: theme.radius.pill, paddingHorizontal: 14, paddingVertical: 10 },
  ratedPillText: { color: "#F5B942", fontWeight: "800", fontSize: 12 },
  ratingBackdrop: { flex: 1, backgroundColor: theme.colors.bg },
  ratingSheet: { flex: 1, backgroundColor: theme.colors.bg, paddingTop: Platform.OS === "ios" ? 52 : 18, paddingBottom: Platform.OS === "ios" ? 28 : 16 },
  ratingClose: { width: 48, height: 48, marginLeft: 18, alignItems: "center", justifyContent: "center" },
  ratingCloseText: { color: theme.colors.text, fontSize: 38, lineHeight: 40, fontWeight: "200" },
  ratingScroll: { flex: 1 },
  ratingContent: { paddingHorizontal: 22, paddingTop: 20, paddingBottom: 28 },
  ratingEyebrow: { color: theme.colors.green, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
  ratingTitle: { color: theme.colors.text, fontSize: 29, lineHeight: 36, fontWeight: "900", marginTop: 8 },
  ratingPersonRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 24 },
  ratingPersonAvatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: "#183B76", borderWidth: 2, borderColor: "#4E70A9", alignItems: "center", justifyContent: "center" },
  ratingPersonAvatarText: { color: "#fff", fontSize: 17, fontWeight: "900" },
  ratingPersonCopy: { flex: 1 },
  ratingPersonName: { color: theme.colors.text, fontSize: 19, fontWeight: "800" },
  ratingPersonRole: { color: theme.colors.muted, fontSize: 13, marginTop: 3 },
  ratingTripCard: { backgroundColor: theme.colors.panel, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.line, padding: 16, marginTop: 24 },
  ratingTripLabel: { color: theme.colors.muted, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 },
  ratingTripRoute: { color: theme.colors.text, fontSize: 16, lineHeight: 22, fontWeight: "800", marginTop: 7 },
  ratingTripMetaRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginTop: 12 },
  ratingTripMeta: { color: theme.colors.soft, fontSize: 12, fontWeight: "600" },
  ratingTripContribution: { color: theme.colors.green, fontSize: 12, fontWeight: "800" },
  ratingDivider: { height: 7, backgroundColor: theme.colors.panel2, marginHorizontal: -22, marginVertical: 28 },
  ratingSectionTitle: { color: theme.colors.text, fontSize: 24, fontWeight: "900" },
  ratingCopy: { color: theme.colors.muted, fontSize: 13, lineHeight: 19, marginTop: 7 },
  ratingStars: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 20 },
  ratingStarButton: { flex: 1, height: 62, alignItems: "center", justifyContent: "center" },
  ratingStar: { color: "#4B4F55", fontSize: 46 },
  ratingStarSelected: { color: "#F5B942" },
  ratingScoreLabel: { color: "#F5B942", fontSize: 14, fontWeight: "800", textAlign: "center", minHeight: 20, marginTop: 7 },
  ratingFeedbackLabel: { color: theme.colors.text, fontSize: 15, fontWeight: "800", marginTop: 25, marginBottom: 9 },
  ratingOptional: { color: theme.colors.muted, fontSize: 12, fontWeight: "600" },
  ratingComment: { minHeight: 104, maxHeight: 150, color: theme.colors.text, backgroundColor: theme.colors.panel, borderRadius: 14, borderWidth: 1, borderColor: theme.colors.line, paddingHorizontal: 13, paddingTop: 12, textAlignVertical: "top" },
  ratingSubmit: { minHeight: 56, borderRadius: 16, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center", marginHorizontal: 22 },
  ratingSubmitDisabled: { opacity: 0.42 },
  ratingSubmitText: { color: "#07120B", fontWeight: "900" },
  bookingCard: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.line, padding: theme.spacing.md, gap: 4 },
  moneyText: { color: theme.colors.green, fontSize: 18, fontWeight: "900" },
  driverCard: { backgroundColor: "#111827", borderRadius: theme.radius.lg, borderWidth: 1, borderColor: "rgba(59,130,246,0.55)", padding: theme.spacing.md, gap: theme.spacing.sm },
  requestCard: { backgroundColor: "#132018", borderRadius: theme.radius.lg, borderWidth: 1, borderColor: "rgba(34,197,94,0.45)", padding: theme.spacing.md, gap: theme.spacing.sm },
  carpoolHub: { ...theme.depth.card, padding: theme.spacing.md, gap: 12 },
  carpoolHubLight: { borderColor: "rgba(255,255,255,0.72)", borderRadius: 18, backgroundColor: "rgba(255,255,255,0.92)", shadowColor: "#101828", shadowOpacity: 0.14, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  carpoolHubHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.spacing.md },
  carpoolHubIntro: { flex: 1, minWidth: 0 },
  carpoolHubTitle: { color: theme.colors.text, ...theme.typography.sectionTitle },
  carpoolHubCopy: { color: theme.colors.muted, ...theme.typography.body, marginTop: 4 },
  carpoolCountBubble: { minWidth: 78, borderRadius: theme.radius.lg, backgroundColor: "rgba(34,197,94,0.16)", borderWidth: 1, borderColor: "rgba(34,197,94,0.38)", paddingHorizontal: 12, paddingVertical: 10, alignItems: "center" },
  carpoolCountText: { color: theme.colors.green, fontSize: 25, fontWeight: "900" },
  carpoolCountLabel: { color: theme.colors.soft, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
  activityGroupHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 5 },
  activityGroupTitleRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  carpoolGroupLabel: { color: theme.colors.soft, fontSize: 11, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.8 },
  viewRequestsText: { color: "#22e58a", fontWeight: "500", fontSize: 11 },
  activityGlyph: { fontSize: 22, lineHeight: 24, fontWeight: "900" },
  routeGlyph: { width: 33, height: 25, position: "relative" },
  routeDot: { position: "absolute", width: 7, height: 7, borderRadius: 4, borderWidth: 2 },
  routeDotStart: { left: 1, bottom: 2 },
  routeDotMiddle: { left: 14, top: 3 },
  routeDotEnd: { right: 0, bottom: 5 },
  routeLine: { position: "absolute", width: 14, height: 2, borderRadius: 1 },
  routeLineOne: { left: 5, top: 15, transform: [{ rotate: "-38deg" }] },
  routeLineTwo: { left: 18, top: 11, transform: [{ rotate: "29deg" }] },
  carpoolRequestRow: { backgroundColor: theme.colors.panel2, borderRadius: 15, borderWidth: 0, borderLeftWidth: 3, borderLeftColor: "#19b775", padding: 9, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 9 },
  requestRouteTitle: { color: theme.colors.text, fontSize: 14, fontWeight: "500", lineHeight: 18 },
  matchedListingText: { color: "#6ee7b7", fontSize: 11, lineHeight: 15, fontWeight: "400" },
  requestSide: { flexBasis: "100%", minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 1 },
  requestDateRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  requestDateText: { color: theme.colors.muted, fontWeight: "400", fontSize: 11 },
  iconMetricPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: theme.colors.panel, borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 5 },
  iconMetricText: { color: theme.colors.text, fontWeight: "500", fontSize: 11 },
  listingRouteCircle: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#30218c", alignItems: "center", justifyContent: "center", marginTop: 18 },
  listingBadge: { alignSelf: "flex-start", color: "#ddd6fe", backgroundColor: "rgba(109,70,230,0.5)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 3, overflow: "hidden", fontWeight: "500", fontSize: 10 },
  listingSchedule: { marginTop: 7, paddingTop: 7, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.line, gap: 4 },
  listingScheduleTitle: { color: theme.colors.soft, fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  listingScheduleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  listingScheduleName: { color: theme.colors.muted, fontSize: 11, flex: 1 },
  listingScheduleTime: { color: theme.colors.green, fontSize: 11, fontWeight: "700" },
  carpoolMiniMeta: { color: theme.colors.muted, fontSize: 11, lineHeight: 15, fontWeight: "400" },
  primarySmallPill: { minHeight: 34, backgroundColor: theme.colors.blue, borderRadius: theme.radius.pill, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 5 },
  primarySmallPillText: { color: "#fff", fontWeight: "500", fontSize: 12 },
  chitthiButtonIcon: { width: 17, height: 17, tintColor: "#fff" },
  detailsOutlinePill: { minHeight: 34, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: "rgba(108,125,158,0.52)", paddingHorizontal: 14, justifyContent: "center" },
  acceptPill: { backgroundColor: "#16a34a", borderRadius: theme.radius.pill, paddingHorizontal: 16, paddingVertical: 10 },
  declinePill: { backgroundColor: "#dc2626", borderRadius: theme.radius.pill, paddingHorizontal: 16, paddingVertical: 10 },
  requestActionText: { color: "#fff", fontWeight: "700", textAlign: "center", alignSelf: "center" },
  roleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.spacing.sm },
  roleBadge: { color: theme.colors.text, backgroundColor: "rgba(59,130,246,0.25)", borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 6, overflow: "hidden", fontWeight: "900", fontSize: 12 },
  requestBadge: { alignSelf: "flex-start", color: theme.colors.text, backgroundColor: "rgba(34,197,94,0.25)", borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 3, overflow: "hidden", fontWeight: "500", fontSize: 10 },
  expiredBadge: { backgroundColor: "rgba(148,163,184,0.18)", color: theme.colors.muted },
  syncNotice: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 4, paddingVertical: 3 },
  syncNoticeDot: { color: "#f3ad4f", fontSize: 20, lineHeight: 20 },
  syncNoticeText: { color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: "500", flex: 1 },
  pastFeature: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.lg, padding: theme.spacing.md, borderWidth: 1, borderColor: theme.colors.line, gap: 3 },
  rideDetailsScreen: { flex: 1, backgroundColor: "#171817" },
  rideDetailsHeader: { height: Platform.OS === "ios" ? 86 : 64, paddingTop: Platform.OS === "ios" ? 34 : 0, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#2C2F2D" },
  rideDetailsClose: { width: 42, height: 42, justifyContent: "center", alignItems: "flex-start" },
  rideDetailsCloseText: { color: "#F6F8F7", fontSize: 38, lineHeight: 40, fontWeight: "200" },
  rideDetailsHeaderTitle: { color: "#F6F8F7", fontSize: 21, fontWeight: "800" },
  rideDetailsHeaderSpacer: { width: 42 },
  rideDetailsContent: { paddingBottom: 42 },
  rideDetailsMap: { height: 205, overflow: "hidden", backgroundColor: "#263033" },
  rideDetailsMapFallback: { height: 150, alignItems: "center", justifyContent: "center", backgroundColor: "#222624" },
  rideDetailsMapFallbackText: { color: "#AAB3AD", fontSize: 14, fontWeight: "700" },
  rideDetailsSummary: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 22, borderBottomWidth: 1, borderColor: "#303330" },
  rideDetailsTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 18 },
  rideDetailsTitleCopy: { flex: 1 },
  rideDetailsEyebrow: { color: "#7CFFB2", textTransform: "uppercase", fontSize: 11, letterSpacing: 1.1, fontWeight: "900", marginBottom: 6 },
  rideDetailsTitle: { color: "#F7F9F8", fontSize: 29, lineHeight: 35, fontWeight: "800" },
  rideDetailsAvatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: "#686966", alignItems: "center", justifyContent: "center" },
  rideDetailsAvatarText: { color: "#F6F8F7", fontSize: 17, fontWeight: "900" },
  rideDetailsDate: { color: "#C8CDC9", fontSize: 16, fontWeight: "500", marginTop: 17 },
  rideDetailsPrice: { color: "#F6F8F7", fontSize: 17, fontWeight: "700", marginTop: 6 },
  rideDetailsTimeline: { marginHorizontal: 20, paddingVertical: 19, borderBottomWidth: 1, borderColor: "#303330" },
  rideDetailsTimelineRow: { flexDirection: "row", alignItems: "flex-start", gap: 17 },
  rideDetailsTimelineCopy: { flex: 1, paddingBottom: 2 },
  rideDetailsTimelineLabel: { color: "#A7B0AA", fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 4 },
  rideDetailsTimelineValue: { color: "#F2F4F3", fontSize: 16, lineHeight: 22, fontWeight: "600" },
  timelineStartDot: { width: 12, height: 12, marginTop: 5, borderRadius: 6, backgroundColor: "#F1F4F2", borderWidth: 3, borderColor: "#F1F4F2" },
  timelineEndDot: { width: 12, height: 12, marginTop: 5, borderRadius: 3, backgroundColor: "transparent", borderWidth: 2, borderColor: "#F1F4F2" },
  timelineConnector: { height: 23, width: 2, backgroundColor: "#929A95", marginLeft: 5, marginVertical: -1 },
  rideDetailsRow: { minHeight: 76, marginHorizontal: 20, paddingVertical: 15, flexDirection: "row", alignItems: "center", gap: 15, borderBottomWidth: 1, borderColor: "#303330" },
  rideDetailsRowIcon: { color: "#F2F4F3", fontSize: 27, width: 30, textAlign: "center", fontWeight: "600" },
  rideDetailsRowCopy: { flex: 1 },
  rideDetailsRowTitle: { color: "#F3F5F4", fontSize: 16, lineHeight: 21, fontWeight: "700" },
  rideDetailsRowText: { color: "#B3BBB5", fontSize: 13, lineHeight: 18, marginTop: 3, fontWeight: "500" },
  rideDetailsChevron: { color: "#D8DED9", fontSize: 30, fontWeight: "300" },
  rideDetailsReport: { marginTop: 8, borderRadius: 14, borderWidth: 1, borderColor: "rgba(248,113,113,0.35)", paddingHorizontal: 12, backgroundColor: "rgba(127,29,29,0.15)" },
  historyRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md, paddingVertical: theme.spacing.md, borderBottomWidth: 1, borderColor: theme.colors.line },
  listingRowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: theme.spacing.md },
  listingActions: { alignItems: "stretch", gap: 6 },
  listingAction: { minWidth: 72, alignItems: "center", borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: theme.colors.panel2 },
  listingActionText: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  rowIcon: { width: 48, height: 48, borderRadius: theme.radius.sm, backgroundColor: theme.colors.panel2, alignItems: "center", justifyContent: "center" },
  rowIconText: { fontSize: 23 },
  rowText: { flex: 1 },
  rowTitle: { color: theme.colors.text, ...theme.typography.cardTitle },
  rowMeta: { color: theme.colors.muted, marginTop: 3, ...theme.typography.body },
  rebookText: { color: theme.colors.soft, backgroundColor: theme.colors.panel2, borderRadius: theme.radius.pill, paddingHorizontal: 12, paddingVertical: 8, overflow: "hidden", fontWeight: "900" },
  emptyPast: { backgroundColor: theme.colors.panel, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.line, padding: theme.spacing.md },
});
