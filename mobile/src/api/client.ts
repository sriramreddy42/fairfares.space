import { liveTripStage, tripEta } from "../utils/tripEta";
import { removeChatMediaDraft } from "../utils/chatMediaDrafts";
import { BootstrapPayload, Car, ChatConversation, ChatGroupMember, ChatMessage, Community, CommunityPost, CommunityUserProfile, GasFuelType, GasPriceResponse, HousingActivityPost, HousingPost, RentalBooking, RentalCarListingInput, RentalQuote, RentalSearchInput, RentalServiceBooking, RideDispatchSummary, RideDriverProfile, RideInput, RidePost, RideType, ServiceItem, StaffPickupBooking } from "../types";
import Constants from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { NativeModules, Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import { Directory, File, Paths } from "expo-file-system";
import { sha256 } from "@noble/hashes/sha256";
import { md5 } from "@noble/hashes/legacy";
import * as naclUtil from "tweetnacl-util";
import { FairFaresCrypto } from "../../modules/fairfares-crypto/src";
import { logDevelopmentPerformance, startDevelopmentPerformanceOperation } from "../utils/performanceDiagnostics";
import { explicitUsState } from "../utils/locationRegion";
import { manipulateImageSafely } from "../utils/imageManipulation";

declare const process: {
  env: {
    EXPO_PUBLIC_FAIRFARES_API_URL?: string;
  };
};

const LOCAL_API_PORT = "8010";

function browserLocalApiUrl() {
  const locationLike = (globalThis as unknown as { location?: { hostname?: string } }).location;
  const host = locationLike?.hostname || "";
  if (host === "localhost" || host === "127.0.0.1") {
    return `http://127.0.0.1:${LOCAL_API_PORT}`;
  }
  return "";
}

function uniqueUrls(urls: string[]) {
  return urls.filter((url, index) => url && urls.indexOf(url) === index);
}

function normalizeExplicitApiUrl(value: string | undefined) {
  const clean = (value || "").replace(/\/$/, "").trim();
  if (!clean || clean.includes("something.loca.lt")) {
    return "";
  }
  return clean;
}

function isLocalApiUrl(value: string) {
  try {
    const hostname = new URL(value).hostname.toLocaleLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

const RAW_CONFIGURED_APP_API_URL = normalizeExplicitApiUrl(String(Constants.expoConfig?.extra?.apiUrl || ""));
// A previously installed development shell can retain an old localhost value
// in its native Expo manifest even after Metro serves the current JavaScript.
// Only an explicit environment override may opt a native app into a local API;
// otherwise use the configured public endpoint so stale shells still load data.
const CONFIGURED_APP_API_URL = Platform.OS !== "web" && isLocalApiUrl(RAW_CONFIGURED_APP_API_URL)
  ? ""
  : RAW_CONFIGURED_APP_API_URL;
// app.json always provides the production URL. Only an environment override
// is an explicit development endpoint; treating production as one inflated
// every GET to four 30-second attempts.
const EXPLICIT_API_URL = normalizeExplicitApiUrl(process.env.EXPO_PUBLIC_FAIRFARES_API_URL);
const WEB_LOCAL_API_URL = Platform.OS === "web" ? browserLocalApiUrl() : "";
const PRODUCTION_API_URL = "https://www.fairfare.space";
// A development client can occasionally start without the Expo manifest
// extras (for example after a native rebuild while Metro still has an older
// bundle). Falling back to localhost in that state makes production account
// login fail even though the device is online. Local API development remains
// available by setting EXPO_PUBLIC_FAIRFARES_API_URL explicitly.
const DEFAULT_API_URL = EXPLICIT_API_URL || CONFIGURED_APP_API_URL || WEB_LOCAL_API_URL || PRODUCTION_API_URL;

export const API_URL =
  DEFAULT_API_URL;

export type AppVersionPolicy = {
  ok: boolean;
  platform: "ios" | "android";
  latestVersion: string;
  minimumVersion: string;
  latestBuild: number;
  minimumBuild: number;
  storeUrl: string;
  message: string;
};

const API_CANDIDATES = uniqueUrls(
  EXPLICIT_API_URL
    ? [EXPLICIT_API_URL]
    : Platform.OS === "web"
      ? [WEB_LOCAL_API_URL, PRODUCTION_API_URL]
      : [CONFIGURED_APP_API_URL || PRODUCTION_API_URL]
);

const AUTH_TOKEN_STORAGE_KEY = "fairfares.mobile.authToken";
const COMMUNITY_GUEST_TOKEN_KEY = "fairfares.mobile.communityGuestToken";
const COMMUNITY_GUEST_INSTALLATION_KEY = "fairfares.mobile.communityGuestInstallation";
const PRODUCT_ANALYTICS_INSTALLATION_KEY = "fairfares.mobile.analyticsInstallation";
const PRODUCT_ANALYTICS_FIRST_OPEN_KEY = "fairfares.mobile.analyticsFirstOpenRecorded";
const PRODUCT_ANALYTICS_QUEUE_KEY = "fairfares.mobile.analyticsQueue.v1";
const PRODUCT_ANALYTICS_SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const API_REQUEST_TIMEOUT_MS = 10000;
const REMOTE_API_REQUEST_TIMEOUT_MS = 30000;

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function browserStorage() {
  return (globalThis as unknown as {
    localStorage?: {
      getItem: (key: string) => string | null;
      setItem: (key: string, value: string) => void;
      removeItem: (key: string) => void;
    };
  }).localStorage;
}

let authToken = browserStorage()?.getItem(AUTH_TOKEN_STORAGE_KEY) || "";
let communityGuestToken = browserStorage()?.getItem(COMMUNITY_GUEST_TOKEN_KEY) || "";
let authTokenGeneration = authToken ? 1 : 0;
const encryptedUploadSessionControllers = new Set<AbortController>();
let activeApiBase = API_URL;
const activityReadCache = new Map<string, { expiresAt: number; value?: unknown; inFlight?: Promise<unknown> }>();
// A request that began before a mutation must never repopulate the cache after
// that mutation completes. Keep a per-key generation so stale in-flight reads
// are ignored rather than briefly reviving deleted/updated activity cards.
const activityReadCacheGenerations = new Map<string, number>();
const ACTIVITY_READ_CACHE_MS = 8_000;
const chatDeviceRegistrationCache = new Map<string, { expiresAt: number; inFlight?: Promise<{ ok: boolean }> }>();
const CHAT_DEVICE_REGISTRATION_CACHE_MS = 5 * 60_000;

function cachedActivityRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const existing = activityReadCache.get(key);
  if (existing?.inFlight) return existing.inFlight as Promise<T>;
  if (existing && existing.expiresAt > Date.now()) return Promise.resolve(existing.value as T);
  const generation = activityReadCacheGenerations.get(key) || 0;
  const inFlight = load()
    .then((value) => {
      if ((activityReadCacheGenerations.get(key) || 0) === generation) {
        activityReadCache.set(key, { value, expiresAt: Date.now() + ACTIVITY_READ_CACHE_MS });
      }
      return value;
    })
    .catch((error) => {
      if ((activityReadCacheGenerations.get(key) || 0) === generation) {
        activityReadCache.delete(key);
      }
      throw error;
    });
  activityReadCache.set(key, { expiresAt: 0, inFlight });
  return inFlight;
}

function invalidateActivityRead(key: string) {
  for (const cacheKey of activityReadCache.keys()) {
    if (cacheKey === key || cacheKey.startsWith(`${key}:`)) {
      activityReadCacheGenerations.set(cacheKey, (activityReadCacheGenerations.get(cacheKey) || 0) + 1);
      activityReadCache.delete(cacheKey);
    }
  }
  activityReadCacheGenerations.set(key, (activityReadCacheGenerations.get(key) || 0) + 1);
  activityReadCache.delete(key);
}

function diagnosticReference() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function reportApiDiagnostic(kind: "api_5xx" | "network_failure", message: string, requestId = "") {
  const referenceId = requestId || diagnosticReference();
  const cleanMessage = String(message || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, "Bearer [redacted]")
    .slice(0, 500);
  // If browser networking/CORS is already unavailable, a second request to
  // the same API can only create another console error. Keep the local
  // reference and let the original GET retry instead.
  if (Platform.OS === "web" && kind === "network_failure") return referenceId;
  void fetch(`${API_URL}/api/mobile/diagnostics`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      reference_id: referenceId,
      kind,
      message: cleanMessage,
      request_id: requestId,
      platform: Platform.OS,
      app_version: String(Constants.expoConfig?.version || "unknown"),
      build_version: String(Platform.OS === "ios" ? Constants.expoConfig?.ios?.buildNumber || "unknown" : Constants.expoConfig?.android?.versionCode || "unknown")
    })
  }).catch(() => undefined);
  return referenceId;
}

function currentApiBase() {
  return activeApiBase || API_URL;
}

export async function setAuthToken(token: string) {
  if (authToken !== token) {
    authTokenGeneration += 1;
    androidTripToken = "";
    syncLockScreen([]);
    encryptedUploadSessionControllers.forEach((controller) => controller.abort());
    activityReadCache.clear();
    chatDeviceRegistrationCache.clear();
  }
  authToken = token;
  const storage = browserStorage();
  if (storage) {
    if (token) {
      storage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      storage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  }
  if (Platform.OS !== "web") {
    try {
      if (token) {
        await SecureStore.setItemAsync(AUTH_TOKEN_STORAGE_KEY, token);
      } else {
        await SecureStore.deleteItemAsync(AUTH_TOKEN_STORAGE_KEY);
      }
      if (__DEV__) await AsyncStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    } catch (error) {
      // Simulator/dev signing can omit the Keychain entitlement even when the
      // Xcode target declares it. Keep release builds Keychain-only, but allow
      // a development session to remain usable while that native build is
      // being regenerated.
      if (!__DEV__) throw error;
      if (token) await AsyncStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      else await AsyncStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  }
}

export async function hydrateAuthToken() {
  if (authToken || Platform.OS === "web") return authToken;
  let storedToken: string | null = null;
  try {
    storedToken = await SecureStore.getItemAsync(AUTH_TOKEN_STORAGE_KEY);
  } catch (error) {
    if (!__DEV__) throw error;
    storedToken = await AsyncStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  }
  if (authToken !== (storedToken || "")) authTokenGeneration += 1;
  authToken = storedToken || "";
  return authToken;
}

export function isAuthenticationRejection(error: unknown) {
  const status = Number((error as Error & { fairFaresHttpStatus?: number })?.fairFaresHttpStatus || 0);
  // A 403 means the signed-in member is authenticated but is not allowed to
  // use a particular staff/owner feature. Clearing SecureStore for that case
  // made the whole app appear logged out after a restart. Only a 401 is an
  // authentication rejection.
  return status === 401;
}

export function hasAuthToken() {
  return Boolean(authToken);
}

async function productAnalyticsInstallationId() {
  const existing = await AsyncStorage.getItem(PRODUCT_ANALYTICS_INSTALLATION_KEY).catch(() => null);
  if (existing) return existing;
  const created = `ff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  await AsyncStorage.setItem(PRODUCT_ANALYTICS_INSTALLATION_KEY, created).catch(() => undefined);
  return created;
}

type QueuedProductAnalyticsEvent = {
  eventName: ProductAnalyticsEventName;
  anonymousId: string;
  platform: string;
  appVersion: string;
  buildVersion: string;
  sessionId: string;
  eventId: string;
  occurredAt: string;
  metadata: ProductAnalyticsMetadata;
};

export type ProductAnalyticsEventName =
  | "app_first_open"
  | "app_open"
  | "signup_completed"
  | "housing_search"
  | "housing_listing_view"
  | "housing_need_place_posted"
  | "housing_need_roommates_posted"
  | "housing_have_place_listed"
  | "housing_message_sent"
  | "housing_connection_confirmed"
  | "chitthi_community_joined"
  | "carpool_search"
  | "rental_search"
  | "rental_car_view"
  | "message_sent"
  | "rental_booking_started"
  | "rental_booking_completed";

export type ProductAnalyticsMetadata = {
  carId?: string | number;
  resultCount?: number;
  source?: string;
};

let productAnalyticsQueueOperation: Promise<unknown> = Promise.resolve();

function withProductAnalyticsQueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = productAnalyticsQueueOperation.then(operation, operation);
  productAnalyticsQueueOperation = next.then(() => undefined, () => undefined);
  return next;
}

async function readProductAnalyticsQueue() {
  const stored = await AsyncStorage.getItem(PRODUCT_ANALYTICS_QUEUE_KEY).catch(() => null);
  if (!stored) return [] as QueuedProductAnalyticsEvent[];
  try {
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.slice(-100) as QueuedProductAnalyticsEvent[] : [];
  } catch {
    return [] as QueuedProductAnalyticsEvent[];
  }
}

export async function trackProductEvent(
  eventName: ProductAnalyticsEventName,
  metadata: ProductAnalyticsMetadata = {}
) {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const anonymousId = await productAnalyticsInstallationId();
  const event: QueuedProductAnalyticsEvent = {
    eventName, anonymousId, platform: Platform.OS,
    appVersion: String(Constants.nativeAppVersion || Constants.expoConfig?.version || ""),
    buildVersion: String(Constants.nativeBuildVersion || (Platform.OS === "ios" ? Constants.expoConfig?.ios?.buildNumber : Constants.expoConfig?.android?.versionCode) || ""),
    sessionId: PRODUCT_ANALYTICS_SESSION_ID,
    eventId: eventName === "app_first_open" ? `${anonymousId}-app-first-open` : `${PRODUCT_ANALYTICS_SESSION_ID}-${eventName}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    occurredAt: new Date().toISOString(),
    metadata
  };
  return withProductAnalyticsQueue(async () => {
    const queue = await readProductAnalyticsQueue();
    if (!queue.some((item) => item.eventId === event.eventId)) queue.push(event);
    let remaining = queue.slice(-100);
    await AsyncStorage.setItem(PRODUCT_ANALYTICS_QUEUE_KEY, JSON.stringify(remaining)).catch(() => undefined);
    for (const queued of remaining.slice(0, 20)) {
      const delivered = await request<{ ok: boolean }>("/api/mobile/analytics/events", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(queued)
      }, { silentNetworkFailure: true, silentServerFailure: true }).then(() => true).catch(() => false);
      if (!delivered) break;
      remaining = remaining.filter((item) => item.eventId !== queued.eventId);
      await AsyncStorage.setItem(PRODUCT_ANALYTICS_QUEUE_KEY, JSON.stringify(remaining)).catch(() => undefined);
    }
    return !remaining.some((item) => item.eventId === event.eventId);
  });
}

export async function trackAppLaunch() {
  const firstOpenRecorded = await AsyncStorage.getItem(PRODUCT_ANALYTICS_FIRST_OPEN_KEY).catch(() => null);
  if (!firstOpenRecorded) {
    const recorded = await trackProductEvent("app_first_open", { source: "native_launch" });
    if (recorded) await AsyncStorage.setItem(PRODUCT_ANALYTICS_FIRST_OPEN_KEY, "1").catch(() => undefined);
  }
  await trackProductEvent("app_open", { source: "native_launch" });
}

export async function getStaffPickupBookings(bookingId = "") {
  return request<{
    ok: boolean;
    pickups: StaffPickupBooking[];
    lookup?: { bookingId: string; found: boolean; status: string; paymentStatus: string; depositStatus: string; returnReviewStatus: string } | null;
    deposit: { configured: boolean; amount: number };
  }>(`/api/mobile/admin/pickups${bookingId ? `?bookingId=${encodeURIComponent(bookingId)}` : ""}`);
}

export function staffHandoffPhotoUrl(bookingId: number, phase: "pickup" | "return", field: "front" | "back" | "left" | "right" | "odometer" | "fuel" | "interiorFront" | "interiorRear") {
  return staffPrivateHandoffPhotoUrl(bookingId, `${phase}_${field}_image`.replace("interiorFront", "interior_front").replace("interiorRear", "interior_rear"));
}

export function staffPrivateHandoffPhotoUrl(bookingId: number, field: string) {
  return `/api/mobile/admin/handoff-photo?bookingId=${encodeURIComponent(String(bookingId))}&field=${encodeURIComponent(field)}`;
}

export function rentalPickupEvidencePhotoUrl(bookingId: string, field: string) {
  return `/api/mobile/rentals/pickup-evidence-photo?bookingId=${encodeURIComponent(bookingId)}&field=${encodeURIComponent(field)}`;
}

export async function startStaffIdentityVerification(bookingId: number, returnUrl = "") {
  return request<{
    ok: boolean;
    requested?: boolean;
    verified?: boolean;
    message: string;
  }>("/api/mobile/admin/identity/stripe-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, returnUrl })
  });
}

export async function submitStaffHandoffInspection(input: {
  bookingId: number;
  phase: "pickup" | "return";
  actualDate: string;
  actualTime: string;
  odometer: string;
  fuelLevel: string;
  customerSignature?: string;
  staffSignature: string;
  photos: Record<"front" | "back" | "left" | "right" | "odometer" | "fuel" | "interiorFront" | "interiorRear", string>;
  licensePhotos?: Record<"front" | "back", string>;
  existingDamageStatus?: "NONE" | "RECORDED";
  existingDamageNotes?: string;
  existingDamagePhotos?: string[];
  conditionStatus?: string;
  newDamageFound?: string;
  actualReturnLocation?: string;
  keysConfirmed?: "RETURNED" | "MISSING";
  cleanlinessStatus?: "CLEAN" | "NEEDS_CLEANING";
  smokingStatus?: "NO" | "YES";
  issueTypes?: string[];
  returnDamagePhotos?: string[];
  chargeAmount?: string;
  chargeNotes?: string;
}) {
  return request<{ ok: boolean; message: string }>("/api/mobile/admin/handoff-inspection", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input)
  });
}

export async function acceptRentalPickup(bookingId: string, signature: string) {
  return request<{ ok: boolean; message: string; booking?: RentalServiceBooking }>("/api/mobile/rentals/pickup-acceptance", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, signature, accepted: true })
  });
}

export async function reviewRentalHandoff(bookingId: number, action: "APPROVE_PICKUP" | "APPROVE_RETURN" | "HOLD_RETURN" | "RECONCILE_OFFLINE_RETURN" | "RETRY_DEPOSIT_RELEASE", staffSignature = "", reason = "") {
  return request<{ ok: boolean; message: string }>("/api/mobile/admin/handoff-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, action, staffSignature, reason })
  });
}

type RequestOptions = {
  singleAttempt?: boolean;
  silentNetworkFailure?: boolean;
  silentServerFailure?: boolean;
  attempts?: number;
  signal?: AbortSignal;
};

async function request<T>(path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init.headers as Record<string, string> | undefined)
  };
  if ((Platform.OS === "ios" || Platform.OS === "android") && !headers["X-FairFares-Install-ID"]) {
    const installationId = await productAnalyticsInstallationId().catch(() => "");
    if (installationId) headers["X-FairFares-Install-ID"] = installationId;
  }
  if (!headers["X-FairFares-Client-Platform"]) {
    headers["X-FairFares-Client-Platform"] = Platform.OS;
  }
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  let lastError = "";
  // Reference forwarding only writes a message row and reuses ciphertext that
  // is already in R2. Do not give it the two-minute transfer timeout (or the
  // upload-specific error copy) used by endpoints that move attachment bytes.
  const isAttachmentUpload = (path === "/api/chat/attachments" || path.startsWith("/api/chat/e2ee/attachments"))
    && path !== "/api/chat/e2ee/attachments/forward";
  // Direct community-video authorization, part signing, and completion can
  // each wait on R2. They are media operations just like the legacy upload,
  // not ordinary short JSON requests.
  const isCommunityVideoUpload = path === "/api/mobile/community/video"
    || path.startsWith("/api/mobile/community/video/");
  const isAvatarUpload = path === "/api/chat/groups/photo"
    || path === "/api/chat/communities"
    || path === "/api/mobile/profile";
  const isMediaUpload = isAttachmentUpload || isAvatarUpload || isCommunityVideoUpload;
  const candidateUrls = options.singleAttempt ? [activeApiBase] : isAttachmentUpload ? uniqueUrls([activeApiBase, API_URL]) : API_CANDIDATES;
  for (const baseUrl of candidateUrls) {
    const method = String(init.method || "GET").toUpperCase();
    // Render deploys and upstream gateways may briefly return a proxy-generated
    // 502 without application CORS headers. Browsers surface that as a network
    // TypeError, so remote idempotent GETs need a slightly longer retry window.
    const attempts = options.singleAttempt ? 1 : options.attempts || (method === "GET" ? (EXPLICIT_API_URL ? 4 : 2) : 1);
    const liveLocation = path.split("?", 1)[0] === "/api/mobile/rides/driver-location";
    const retryDelay = (attempt: number) => ([500, 1250, 2500][attempt] || 2500)
      + (liveLocation ? Math.floor(Math.random() * 750) : 0);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const attemptStartedAt = Date.now();
      const controller = new AbortController();
      // Multipart completion can legitimately spend time reconciling parts and
      // streaming the completed ciphertext through the backend checksum pass.
      // Avatar requests carry compressed base64 through the API and can spend
      // several seconds uploading plus waiting for durable object storage.
      // They must not inherit the short JSON timeout. Keep POST attempts at
      // one so an uncertain network result cannot duplicate a mutation.
      const timeoutMs = isMediaUpload ? 120000 : EXPLICIT_API_URL ? REMOTE_API_REQUEST_TIMEOUT_MS : API_REQUEST_TIMEOUT_MS;
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(`${baseUrl}${path}`, { ...init, headers, signal: options.signal || controller.signal });
        const text = await response.text();
        // A busy proxy may return HTML or no body. Retry before JSON parsing.
        if (liveLocation && [502, 503, 504].includes(response.status) && attempt + 1 < attempts) {
          await wait(retryDelay(attempt));
          continue;
        }
        const parseStartedAt = Date.now();
        let payload: T & { error?: string; message?: string };
        try {
          payload = JSON.parse(text) as T & { error?: string; message?: string };
        } catch {
          // An HTML 404/5xx from a proxy is an HTTP response, not a dropped
          // upload. Preserve its status so request() fails immediately instead
          // of retrying it with the long attachment timeout.
          const responseError = new Error(`FairFares server returned an unexpected response (HTTP ${response.status}).`) as Error & {
            fairFaresHttpStatus?: number;
          };
          responseError.fairFaresHttpStatus = response.status;
          throw responseError;
        }
        const parseMs = Date.now() - parseStartedAt;
        if (!response.ok) {
          const httpError = new Error(payload.error || payload.message || `FairFares request failed: ${response.status}`);
          const requestId = response.headers.get("X-Request-ID") || "";
          const enrichedError = httpError as Error & { fairFaresHttpStatus?: number; fairFaresRequestId?: string; fairFaresPayload?: unknown };
          enrichedError.fairFaresHttpStatus = response.status;
          enrichedError.fairFaresRequestId = requestId;
          enrichedError.fairFaresPayload = payload;
          if ([502, 503, 504].includes(response.status) && attempt + 1 < attempts) {
            lastError = httpError.message;
            await wait([500, 1250, 2500][attempt] || 2500);
            continue;
          }
          if (response.status >= 500 && !options.silentServerFailure) {
            const diagnosticReferenceId = reportApiDiagnostic("api_5xx", `${method} ${path}: ${httpError.message}`, requestId);
            const referenceId = requestId || diagnosticReferenceId;
            if (__DEV__) console.warn("[FairFares API failure]", {
              method,
              path: path.split("?", 1)[0],
              status: response.status,
              requestId: requestId || "missing",
              diagnosticReferenceId,
              message: httpError.message,
            });
            enrichedError.message = `FairFares is temporarily unavailable. Please try again. Reference: ${referenceId}`;
          }
          throw enrichedError;
        }
        activeApiBase = baseUrl;
        const durationMs = Date.now() - attemptStartedAt;
        if (__DEV__ && path.startsWith("/api/chat/messages?") && text.length >= 500_000) {
          const chatPayload = payload as unknown as {
            messages?: Array<{ id?: number; type?: string; text?: string; metadata?: unknown }>;
            envelopes?: Array<{ messageId?: number; ciphertext?: string }>;
          };
          const messageSizes = (chatPayload.messages || []).map((message) => ({
            id: Number(message.id || 0),
            type: String(message.type || ""),
            textBytes: String(message.text || "").length,
            metadataBytes: message.metadata ? JSON.stringify(message.metadata).length : 0,
          }));
          const envelopeSizes = (chatPayload.envelopes || []).map((envelope) => ({
            messageId: Number(envelope.messageId || 0),
            ciphertextBytes: String(envelope.ciphertext || "").length,
          }));
          logDevelopmentPerformance("oversized-chat-response", {
            responseKb: Math.round(text.length / 1024),
            messages: messageSizes.length,
            envelopes: envelopeSizes.length,
            messageMetadataKb: Math.round(messageSizes.reduce((total, item) => total + item.metadataBytes + item.textBytes, 0) / 1024),
            envelopeCiphertextKb: Math.round(envelopeSizes.reduce((total, item) => total + item.ciphertextBytes, 0) / 1024),
            largestMessageId: [...messageSizes].sort((left, right) => (right.metadataBytes + right.textBytes) - (left.metadataBytes + left.textBytes))[0]?.id || 0,
            largestEnvelopeMessageId: [...envelopeSizes].sort((left, right) => right.ciphertextBytes - left.ciphertextBytes)[0]?.messageId || 0,
          }, true);
        }
        const expectedLongPoll = path.startsWith("/api/chat/events?");
        const coreChatFetch = path.startsWith("/api/chat/conversations") || path.startsWith("/api/chat/messages?");
        const shouldLogRequestTiming = coreChatFetch || (expectedLongPoll
          ? durationMs >= 8000 || parseMs >= 100
          : durationMs >= 1000 || parseMs >= 100);
        if (__DEV__ && shouldLogRequestTiming) {
          logDevelopmentPerformance("api-request-complete", {
            method,
            path: path.split("?", 1)[0],
            status: response.status,
            durationMs,
            parseMs,
            responseKb: Math.round(text.length / 1024),
            attempt: attempt + 1,
          }, durationMs >= (expectedLongPoll ? 8000 : 5000) || parseMs >= 250);
        }
        return payload;
      } catch (error) {
        const status = (error as Error & { fairFaresHttpStatus?: number }).fairFaresHttpStatus;
        if (status) throw error;
        // Caller cancellation (for example, a stale ride-place typeahead
        // query) is intentional. Do not retry it or turn it into a timeout
        // diagnostic while a newer request is already in flight.
        if (options.signal?.aborted) throw error;
        // React Native reports our intentional timeout abort as only
        // "Aborted", which makes production diagnostics look like a user or
        // navigation cancellation. Record the actual timeout and duration.
        lastError = controller.signal.aborted
          ? `Request timed out after ${timeoutMs} ms`
          : error instanceof Error ? error.message : String(error);
        if (attempt + 1 < attempts) await wait(retryDelay(attempt));
      } finally {
        clearTimeout(timeout);
      }
    }
  }
  if (isAttachmentUpload) {
    throw new Error(`The attachment upload did not finish. Check your connection and try again. ${lastError}`.trim());
  }
  if (options.silentNetworkFailure) {
    throw new Error(lastError || "Background request did not finish.");
  }
  const referenceId = reportApiDiagnostic("network_failure", `${String(init.method || "GET").toUpperCase()} ${path}: ${lastError}`);
  if (!isLocalApiUrl(currentApiBase())) {
    throw new Error(`FairFares is temporarily unavailable. Check your internet connection and try again shortly. Reference: ${referenceId}`);
  }
  throw new Error(`Could not connect to the local FairFares API. Reference: ${referenceId}. Last error: ${lastError}. Start the backend with HOST=0.0.0.0 PORT=8010 python3 app.py, then restart Expo with --clear.`);
}

function fallbackBootstrap(city = ""): BootstrapPayload {
  return {
    ok: true,
    user: null,
    location: { city, selected: city, suggested: "", suggestedAreas: [] },
    housing: [],
    communities: [],
    chat: { unreadCount: 0, conversations: [], messagedPostIds: [], messagedRideIds: [] },
    features: { chitthi: { maxVideoSizeMb: 100, maxVideoSizeBytes: 100_000_000, enableMultipartUpload: true, cryptoThrottleMs: 0, rolloutCohort: "enabled" } },
    dashboard: { housingPosts: 0, messages: 0 },
    hasSubmittedHousingExperience: false,
    hasSubmittedMobileReview: false,
    testimonials: []
  };
}

export function absoluteAssetUrl(value: string) {
  if (!value) return "";
  if (/^(https?:\/\/|data:image\/)/i.test(value)) return value;
  if (value.startsWith("local://uploads/")) {
    const uploadPath = value.replace("local://", "/");
    return `${currentApiBase()}${uploadPath}`;
  }
  return `${currentApiBase()}${value.startsWith("/") ? value : `/${value}`}`;
}

export function authenticatedAssetSource(value: string) {
  const uri = absoluteAssetUrl(value);
  if (!authToken || !uri || uri.startsWith("data:") || uri.startsWith("file:")) return { uri };
  try {
    // Never send the FairFares bearer token to Google profile photos, CDNs, or
    // any other third-party host. Only same-origin application assets can
    // require the API session header.
    if (new URL(uri).origin !== new URL(currentApiBase()).origin) return { uri };
  } catch {
    return { uri };
  }
  return { uri, headers: { Authorization: `Bearer ${authToken}` } };
}

export async function getAuthenticatedAssetDataUrl(value: string) {
  const directUrl = absoluteAssetUrl(value);
  if (!directUrl || directUrl.startsWith("data:image/")) return directUrl;
  const headers: Record<string, string> = {};
  try {
    if (authToken && new URL(directUrl).origin === new URL(currentApiBase()).origin) {
      headers.Authorization = `Bearer ${authToken}`;
    }
  } catch {
    // A malformed URL will fail naturally below without exposing the token.
  }
  const response = await fetch(directUrl, { headers });
  if (!response.ok) throw new Error(`Could not load attachment: ${response.status}`);
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Could not decode attachment."));
    reader.readAsDataURL(blob);
  });
}

let authenticatedImagePreviewQueue = Promise.resolve();

export async function getAuthenticatedImagePreviewUri(value: string) {
  if (Platform.OS === "web") return getAuthenticatedAssetDataUrl(value);
  const directUrl = absoluteAssetUrl(value);
  if (!directUrl) throw new Error("Photo URL is missing.");
  if (directUrl.startsWith("data:image/") || directUrl.startsWith("file://")) return directUrl;
  const cacheRoot = FileSystem.cacheDirectory;
  if (!cacheRoot) throw new Error("Photo preview storage is unavailable.");
  const safeKey = value.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(-80) || String(Date.now());
  const authScope = authToken
    ? Array.from(sha256(naclUtil.decodeUTF8(authToken)).slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("")
    : "guest";
  // Never hand an original-resolution legacy upload directly to the chat
  // recycler. Several visible photos can otherwise decode concurrently and
  // cause an iOS jetsam termination with no JavaScript exception. Version the
  // cache name so old full-resolution `.img` previews are not reused.
  const destination = `${cacheRoot}chitthi-preview-v3-${authScope}-${safeKey}.jpg`;
  const existing = await FileSystem.getInfoAsync(destination);
  if (existing.exists && Number(existing.size || 0) > 0) return destination;
  const loadPreview = async () => {
    const alreadyCreated = await FileSystem.getInfoAsync(destination);
    if (alreadyCreated.exists && Number(alreadyCreated.size || 0) > 0) return destination;
    const temporary = `${cacheRoot}chitthi-preview-source-${Date.now()}-${Math.random().toString(36).slice(2)}.img`;
    try {
      const headers: Record<string, string> = {};
      try {
        if (authToken && new URL(directUrl).origin === new URL(currentApiBase()).origin) {
          headers.Authorization = `Bearer ${authToken}`;
        }
      } catch {
        // A malformed URL will fail naturally without exposing the token.
      }
      let result: Awaited<ReturnType<typeof FileSystem.downloadAsync>> | null = null;
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          result = await FileSystem.downloadAsync(directUrl, temporary, { headers });
          if (result.status >= 200 && result.status < 300) break;
          throw new Error(`Could not load photo preview (${result.status}).`);
        } catch (error) {
          lastError = error;
          result = null;
          await FileSystem.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
          if (attempt === 0) await wait(500);
        }
      }
      if (!result) throw lastError instanceof Error ? lastError : new Error("Could not load photo preview.");
      const resized = await manipulateImageSafely(temporary, 720, {
        compress: 0.72,
        format: ImageManipulator.SaveFormat.JPEG
      });
      await FileSystem.copyAsync({ from: resized.uri, to: destination });
      if (resized.uri !== temporary) await FileSystem.deleteAsync(resized.uri, { idempotent: true }).catch(() => undefined);
      return destination;
    } finally {
      await FileSystem.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
    }
  };
  // ImageManipulator must not decode several camera-sized sources in parallel.
  const queued = authenticatedImagePreviewQueue.then(loadPreview, loadPreview);
  authenticatedImagePreviewQueue = queued.then(() => undefined, () => undefined);
  return queued;
}

export async function downloadAuthenticatedAssetToFile(value: string, destination: string, onProgress?: (progress: number) => void, includeAuthorization = true) {
  if (Platform.OS === "web") throw new Error("Native attachment storage is unavailable on web.");
  const directUrl = absoluteAssetUrl(value);
  if (!directUrl) throw new Error("Attachment URL is missing.");
  const headers: Record<string, string> = {};
  if (includeAuthorization && authToken) headers.Authorization = `Bearer ${authToken}`;
  await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
  const download = FileSystem.createDownloadResumable(directUrl, destination, { headers }, (event) => {
    const expected = Number(event.totalBytesExpectedToWrite || 0);
    const written = Number(event.totalBytesWritten || 0);
    if (expected > 0) onProgress?.(Math.max(0, Math.min(1, written / expected)));
  });
  const result = await download.downloadAsync();
  if (!result) {
    await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
    throw new Error("The attachment download was interrupted.");
  }
  if (result.status < 200 || result.status >= 300) {
    await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
    throw new Error(`Could not download attachment (${result.status}).`);
  }
  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists || Number(info.size || 0) <= 0) {
    await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
    throw new Error("The downloaded attachment is empty.");
  }
  return result.uri;
}

export async function getAppVersionPolicy(platform: "ios" | "android") {
  return request<AppVersionPolicy>(`/api/mobile/app-version?platform=${encodeURIComponent(platform)}`, {}, {
    silentNetworkFailure: true,
  });
}

export async function getBootstrap(city = "") {
  return dedupeMobileRead(`bootstrap:${city}`, async () => {
    try {
      return await request<BootstrapPayload>(`/api/mobile/bootstrap?city=${encodeURIComponent(city)}`);
    } catch (error) {
      const status = Number((error as Error & { fairFaresHttpStatus?: number }).fairFaresHttpStatus || 0);
      // Authentication rejections must still reach App so it can clear a stale
      // token. Network outages and upstream 5xx responses should not block the
      // public guest experience with a modal alert.
      if (status === 401 || status === 403) throw error;
      return fallbackBootstrap(city);
    }
  });
}

export async function recordCurrentCityObservation(city: string) {
  return request<{ ok: boolean; location: { city: string; status: "CANDIDATE" | "CURRENT"; currentCity: string; daysObserved: number; daysUntilCurrent: number } }>("/api/mobile/location-observation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city }),
  }, { attempts: 1, silentNetworkFailure: true });
}

export async function getHousing(
  city: string,
  area: string,
  need: string,
  category = "",
  gender = "",
  budget = "",
  radius = "",
  coordinates: { lat?: number | null; lng?: number | null } = {},
  offset = 0
) {
  // Housing has no separate pagination control. Fetch the server's complete
  // bounded discovery page so active metro listings do not disappear after
  // the first 24 cards.
  const query = new URLSearchParams({ city, area, need, category, gender, budget, radius, limit: "50", offset: String(Math.max(0, offset)) });
  addFiniteParam(query, "lat", coordinates.lat);
  addFiniteParam(query, "lng", coordinates.lng);
  const payload = await dedupeMobileRead(`housing:${query.toString()}`, () =>
    request<{ ok: boolean; posts: HousingPost[] }>(`/api/mobile/housing?${query}`));
  // Defense in depth for ambiguous US city names. The server applies the same
  // rule, but a stale edge/app response must never combine a Denver, NE search
  // origin with an explicitly Denver, CO listing and then label it "4 mi away."
  const requestedState = explicitUsState(area) || explicitUsState(city);
  if (!requestedState) return payload.posts;
  return payload.posts.filter((post) => {
    const listingStates = [post.city, post.addressLabel, post.location]
      .map((value) => explicitUsState(value || ""))
      .filter(Boolean);
    return listingStates.every((state) => state === requestedState);
  });
}

export async function getHousingListing(postId: string) {
  const payload = await request<{ ok: boolean; posts: HousingPost[] }>(`/api/mobile/housing?postId=${encodeURIComponent(postId)}&limit=1`);
  return payload.posts[0] || null;
}

type RideSearchCoordinates = {
  originLat?: number | null;
  originLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  pickupDate?: string;
};

function addFiniteParam(params: URLSearchParams, key: string, value: number | null | undefined) {
  if (typeof value === "number" && Number.isFinite(value)) {
    params.set(key, String(value));
  }
}

export async function getRideAvailability(ids: string[], trip: Pick<RideInput, "originLat" | "originLng" | "destinationLat" | "destinationLng">) {
  const params = new URLSearchParams();
  ids.forEach(id => params.append("id", id));
  if (trip.originLat != null && trip.originLng != null && trip.destinationLat != null && trip.destinationLng != null) {
    params.set("origin_lat", String(trip.originLat));
    params.set("origin_lng", String(trip.originLng));
    params.set("destination_lat", String(trip.destinationLat));
    params.set("destination_lng", String(trip.destinationLng));
  }
  const result = await request<{ offers: Record<string, { availableSeats: number; bookingClosed: boolean; repeatDates?: RidePost["repeatDates"] }> }>(
    `/api/mobile/rides/availability?${params.toString()}`
  );
  return result.offers;
}

export async function getRides(city: string, origin = "", destination = "", rideType: RideType | "" = "", coordinates: RideSearchCoordinates = {}, offset = 0) {
  const params = new URLSearchParams({ city, origin, destination, limit: "30", offset: String(Math.max(0, offset)) });
  if (rideType) params.set("type", rideType);
  addFiniteParam(params, "originLat", coordinates.originLat);
  addFiniteParam(params, "originLng", coordinates.originLng);
  addFiniteParam(params, "destinationLat", coordinates.destinationLat);
  addFiniteParam(params, "destinationLng", coordinates.destinationLng);
  if (coordinates.pickupDate) params.set("pickupDate", coordinates.pickupDate);
  const payload = await request<{ ok: boolean; rides: RidePost[] }>(`/api/mobile/rides?${params.toString()}`);
  return payload.rides || [];
}

export async function getRideListing(rideId: string) {
  const payload = await request<{ ok: boolean; rides: RidePost[] }>(`/api/mobile/rides?rideId=${encodeURIComponent(rideId)}&limit=1`);
  return payload.rides[0] || null;
}

export async function getMemberActiveRideOffers(userId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0) return [] as RidePost[];
  const payload = await request<{ ok: boolean; rides: RidePost[] }>(`/api/mobile/rides?ownerUserId=${encodeURIComponent(String(userId))}&type=CARPOOL_OFFER&limit=20`);
  return (payload.rides || []).filter((ride) => ride.type === "CARPOOL_OFFER" && ride.status === "ACTIVE" && !ride.isExpired);
}

let lockTrip: { id: string; phase?: string; status?: string; label: string; eta?: number; expires: number; fetched?: number } | undefined;

let notificationLanguage: "en" | "te" = "en";
let currentTripRow: RidePost | undefined;
export function setNotificationLanguage(next: "en" | "te") {
  if (notificationLanguage === next) return;
  notificationLanguage = next;
  tripSubscription = "";
  tripRetryAfter = 0;
  if (lockTrip && currentTripRow) syncLockScreen([currentTripRow]);
}

let androidTripToken = "";
let tripSubscription = "";
let tripRetryAfter = 0;

function registerTripUpdates() {
  const trip = lockTrip;
  const bridge = NativeModules.FairFaresTripBridge;
  if (!trip || !bridge || !authToken || Date.now() < tripRetryAfter) return;
  const session = authTokenGeneration;
  const bind = (token: string, environment: string) => {
    if (!token || session !== authTokenGeneration || trip !== lockTrip) return;
    const key = trip.id + ":" + token + ":" + notificationLanguage;
    if (key === tripSubscription) return;
    tripSubscription = key;
    void request<{ enabled: boolean }>("/api/mobile/trip-push", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rideId: trip.id, platform: Platform.OS, token, environment, language: notificationLanguage })
    }).then(result => {
      if (!result.enabled && tripSubscription === key) {
        tripSubscription = "";
        tripRetryAfter = Date.now() + 300000;
      }
    }).catch(() => {
      if (tripSubscription === key) {
        tripSubscription = "";
        tripRetryAfter = Date.now() + 30000;
      }
    });
  };
  if (Platform.OS === "android") bind(androidTripToken, "");
  if (Platform.OS === "ios" && bridge.readPushToken) {
    // ActivityKit issues the token asynchronously and may rotate it later.
    bridge.readPushToken(trip.id, bind);
  }
}

function publishLockTrip() {
  if (!lockTrip) return;
  const eta = lockTrip.expires > Date.now() ? lockTrip.eta : undefined;
  NativeModules.FairFaresTripBridge?.sync(lockTrip.id, lockTrip.label, eta || 0, eta ? lockTrip.expires : 0);
  registerTripUpdates();
}

function syncLockScreen(rows: RidePost[]) {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const { active, stage } = liveTripStage(rows, notificationLanguage === "te");
  currentTripRow = active;
  if (!active) {
    lockTrip = undefined;
    tripSubscription = "";
    tripRetryAfter = 0;
    NativeModules.FairFaresTripBridge?.sync("", "", 0, 0);
    return;
  }
  if (lockTrip?.id !== active.id || lockTrip.phase !== active.dispatchPhase || lockTrip.status !== active.dispatchStatus || lockTrip.label !== stage) {
    lockTrip = { id: active.id, phase: active.dispatchPhase, status: active.dispatchStatus, label: stage, expires: 0 };
    if (Platform.OS === "ios") {
      const trip = lockTrip;
      for (const delay of [1000, 3000, 8000]) {
        setTimeout(() => { if (trip === lockTrip) registerTripUpdates(); }, delay);
      }
    }
  }
  publishLockTrip();
}

export async function getRideActivity(options: { force?: boolean; limit?: number; offset?: number } = {}) {
  // Mutations such as delete/edit must never be followed by the short-lived
  // activity cache. Callers performing a reconciliation can opt into a fresh
  // read while ordinary navigation remains fast.
  if (options.force) invalidateActivityRead("rides");
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(80, Math.floor(options.limit as number))) : 0;
  const offset = Number.isFinite(options.offset) ? Math.max(0, Math.floor(options.offset as number)) : 0;
  const pageKey = limit ? `rides:${limit}:${offset}` : "rides";
  return cachedActivityRead(pageKey, async () => {
    const session = authTokenGeneration;
    const generation = activityReadCacheGenerations.get(pageKey);
    const query = limit ? `?limit=${limit}&offset=${offset}` : "";
    const payload = await request<{ ok: boolean; rides: RidePost[] }>(`/api/mobile/rides/activity${query}`);
    if (session === authTokenGeneration && generation === activityReadCacheGenerations.get(pageKey)) {
      syncLockScreen(payload.rides || []);
    }
    return payload.rides || [];
  });
}

export async function getRideActivitySummary(limit = 20, offset = 0) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  return request<{ ok: boolean; rides: RidePost[]; pagination?: { hasMore: boolean; nextOffset: number } }>(
    `/api/mobile/rides/activity/summary?limit=${safeLimit}&offset=${safeOffset}`
  );
}

export async function getRideActivityDetail(rideId: string) {
  const payload = await request<{ ok: boolean; ride: RidePost }>(
    `/api/mobile/rides/activity/detail?rideId=${encodeURIComponent(rideId)}`
  );
  return payload.ride;
}

export async function getActiveRideState() {
  return request<{ ok: boolean; rides: Array<{
    rideId: string; driverRideId?: string; status: string; phase: string;
    origin?: string; destination?: string; originLat?: number; originLng?: number;
    destinationLat?: number; destinationLng?: number; driverLat?: number; driverLng?: number;
    driverLocationUpdatedAt?: string; pickupEtaAt?: string;
  }> }>("/api/mobile/rides/active-state");
}

export function recentRideActivity(): RidePost[] {
  return (activityReadCache.get("rides")?.value as RidePost[] | undefined) ?? [];
}

export type RidePlaceSuggestion = {
  privatePoint?: boolean;
  selectionToken?: string;
  lowConfidence?: boolean;
  label: string;
  main: string;
  secondary: string;
  distanceMiles: number | null;
  lat: number;
  lng: number;
  source: string;
  imageUrl?: string;
};

export async function recordPublicStopSelection(selectionToken: string) {
  return request<{ ok: boolean }>("/api/mobile/ride-places/selection", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selectionToken })
  }, { singleAttempt: true });
}

export async function getRidePlaceSuggestions(city: string, query = "", useCityBias = true, citiesOnly = false, resolveExact = false) {
  const payload = await ridePlaceSearch(city, query, useCityBias, citiesOnly, resolveExact);
  return payload.suggestions || [];
}

export async function ridePlaceSearch(city: string, query = "", useCityBias = true, citiesOnly = false, resolveExact = false, more = false, signal?: AbortSignal) {
  const params = new URLSearchParams({ city, q: query, limit: "12", cityBias: useCityBias ? "1" : "0" });
  if (citiesOnly) params.set("citiesOnly", "1");
  if (resolveExact) {
    params.set("resolve", "1");
    params.set("localOnly", "1");
  }
  if (more) params.set("more", "1");
  const queryString = params.toString();
  const load = () => request<{ ok: boolean; suggestions: RidePlaceSuggestion[]; moreAvailable?: boolean; popularStop?: RidePlaceSuggestion | null }>(
    `/api/mobile/ride-places?${queryString}`, {}, { singleAttempt: more, signal }
  );
  // An aborted typeahead request must not cancel a newer request sharing the
  // same query key, so only non-cancellable calls enter the shared map.
  return signal ? load() : dedupeMobileRead(`ride-places:${queryString}`, load);
}

export async function reverseGeocodeRideLocation(latitude: number, longitude: number) {
  const params = new URLSearchParams({ lat: String(latitude), lng: String(longitude) });
  const payload = await request<{ ok: boolean; label: string }>(`/api/mobile/reverse-geocode?${params.toString()}`);
  return payload.label || "";
}

export async function getNearbyGasPrices(latitude: number, longitude: number, radiusMiles = 10, fuel: GasFuelType = "regular") {
  // A roughly 110 m location cell is precise enough to discover nearby fuel
  // while avoiding exact device coordinates in request URLs and server logs.
  const coarseLatitude = Math.round(latitude * 1000) / 1000;
  const coarseLongitude = Math.round(longitude * 1000) / 1000;
  const params = new URLSearchParams({
    lat: String(coarseLatitude),
    lng: String(coarseLongitude),
    radiusMiles: String(radiusMiles),
    fuel,
  });
  return request<GasPriceResponse>(`/api/mobile/gas-prices?${params.toString()}`);
}

export function nearbyGasMapUrl(latitude: number, longitude: number, stations: Array<{ latitude: number; longitude: number }>) {
  const coarseLatitude = Math.round(latitude * 1000) / 1000;
  const coarseLongitude = Math.round(longitude * 1000) / 1000;
  const params = new URLSearchParams({
    lat: String(coarseLatitude),
    lng: String(coarseLongitude),
    stations: stations.slice(0, 20).map((station) => `${station.latitude.toFixed(5)},${station.longitude.toFixed(5)}`).join(";"),
  });
  return `${currentApiBase()}/api/mobile/gas-map?${params.toString()}`;
}

export function rideMapUrl(
  city: string,
  origin: string,
  destination: string,
  overlay?: { riderOrigin?: string; riderDestination?: string }
) {
  const params = new URLSearchParams({ city, origin, destination, v: "google-static-20260723-detour" });
  if (overlay?.riderOrigin) params.set("riderOrigin", overlay.riderOrigin);
  if (overlay?.riderDestination) params.set("riderDestination", overlay.riderDestination);
  return `${currentApiBase()}/api/mobile/ride-map?${params.toString()}`;
}

function validRideCoordinatePair(latitude: unknown, longitude: unknown) {
  return typeof latitude === "number"
    && Number.isFinite(latitude)
    && latitude >= -90
    && latitude <= 90
    && typeof longitude === "number"
    && Number.isFinite(longitude)
    && longitude >= -180
    && longitude <= 180
    && !(Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001);
}

function sanitizeRideInputForSubmit(input: RideInput): RideInput {
  const next: RideInput = { ...input };
  if (!validRideCoordinatePair(next.originLat, next.originLng)) {
    delete next.originLat;
    delete next.originLng;
  }
  if (!validRideCoordinatePair(next.destinationLat, next.destinationLng)) {
    delete next.destinationLat;
    delete next.destinationLng;
  }
  return next;
}

export async function createMobileRide(input: RideInput) {
  const payload = await request<{ ok: boolean; ride: RidePost; dispatch?: RideDispatchSummary }>("/api/mobile/rides", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sanitizeRideInputForSubmit(input))
  });
  return { ride: payload.ride, dispatch: payload.dispatch };
}

export async function submitRideDriverManualVerification(input: { licenseImage: string; selfieImage: string }) {
  return request<{ ok: boolean; status: "PENDING" | "VERIFIED" | "REJECTED"; message: string }>("/api/mobile/rides/manual-driver-verification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
}

export async function updateMobileRide(rideId: string, input: RideInput) {
  const payload = await request<{ ok: boolean; ride: RidePost }>("/api/mobile/rides", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...sanitizeRideInputForSubmit(input), rideId })
  });
  if (!payload.ok || !payload.ride) {
    throw new Error("Could not update this ride listing. Please try again.");
  }
  // Editing changes the same owner activity data used by the manage screen.
  // Clear it here as well as at the caller, so a later screen cannot redraw
  // the old listing from a short-lived cached response.
  invalidateActivityRead("rides");
  return payload.ride;
}

export async function deleteMobileRide(rideId: string) {
  const startedAt = Date.now();
  if (__DEV__) console.info("[carpool/delete] request", { rideId });
  try {
    const payload = await request<{ ok: boolean; deletedRideId?: string; alreadyDeleted?: boolean; error?: string; message?: string }>("/api/mobile/rides/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rideId })
    });
    if (!payload.ok) {
      throw new Error(payload.error || payload.message || "Could not delete this ride listing. Please try again.");
    }
    // The activity screen is cached briefly to make navigation feel instant.
    // A deletion is a terminal state change, so never allow a cached owner
    // activity response to put the deleted route back on screen.
    invalidateActivityRead("rides");
    if (__DEV__) {
      console.info("[carpool/delete] response", {
        rideId,
        deletedRideId: payload.deletedRideId || "",
        alreadyDeleted: Boolean(payload.alreadyDeleted),
        elapsedMs: Date.now() - startedAt
      });
    }
    return payload;
  } catch (error) {
    const requestError = error as Error & { fairFaresHttpStatus?: number; fairFaresRequestId?: string };
    if (__DEV__) {
      console.warn("[carpool/delete] failed", {
        rideId,
        status: requestError.fairFaresHttpStatus || 0,
        requestId: requestError.fairFaresRequestId || "",
        message: requestError.message,
        elapsedMs: Date.now() - startedAt
      });
    }
    throw error;
  }
}

export type RideDispatchAction = "ACCEPT" | "DECLINE" | "EN_ROUTE" | "ARRIVED" | "START_RIDE" | "COMPLETED" | "CANCELLED" | "RIDER_CANCELLED" | "RIDER_NO_SHOW" | "DRIVER_NO_SHOW";

export async function respondToRideDispatch(
  rideId: string,
  action: RideDispatchAction,
  options: { reason?: string; pickupPin?: string } = {}
) {
  const session = authTokenGeneration;
  const payload = await request<{ ok: boolean; ride: RidePost }>("/api/mobile/rides/dispatch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rideId, action, reason: options.reason, pickupPin: options.pickupPin })
  });
  if (Platform.OS === "android" && session === authTokenGeneration && (!lockTrip || lockTrip.id === rideId)) {
    syncLockScreen([payload.ride]);
  }
  // A dispatch action changes both the driver's and rider's active trip.
  // Never let the short activity cache rehydrate a just-updated card with an
  // earlier state after returning from Ask or Activity.
  invalidateActivityRead("rides");
  return payload.ride;
}

export async function reportMobileRideIssue(rideId: string, category: "SAFETY" | "DRIVER_BEHAVIOR" | "PICKUP" | "ROUTE" | "PAYMENT" | "OTHER", details: string) {
  return request<{ ok: boolean; message: string }>("/api/mobile/rides/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rideId, category, details })
  });
}

export async function updateRideDriverLocation(rideId: string, latitude: number, longitude: number, capturedAtMs: number) {
  // Retry once with the original capture time. The server ignores older fixes.
  const result = await request<{ ok: boolean; ignored?: boolean; location?: { latitude: number; longitude: number; status: string } }>("/api/mobile/rides/driver-location", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rideId, latitude, longitude, capturedAtMs })
  }, { attempts: 2 });
  // The OS can deliver driver fixes while the map screen is closed.
  if (lockTrip?.id === rideId && lockTrip.status === "EN_ROUTE" && Date.now() - (lockTrip.fetched || 0) >= 15000) {
    await getRideDriverLocation(rideId).catch(() => undefined);
  }
  return result;
}

export function manageTripShare(rideId: string, stop: boolean) {
  return request<{ ok: boolean; token?: string }>("/api/mobile/rides/share", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rideId, stop })
  });
}

export async function getRideDriverLocation(rideId: string) {
  const current = lockTrip;
  const started = Date.now();
  const result = await request<{
    ok: boolean;
    available: boolean;
    status: string;
    phase?: string;
    stale?: boolean;
    stopsBefore?: number | null;
    pickingUp?: boolean | null;
    ageSeconds?: number;
    location?: { latitude: number; longitude: number; updatedAt: string; ageSeconds: number };
    trip?: { distanceMiles: number; etaMinutes: number | null; source: "GEOAPIFY" | "GOOGLE_DIRECTIONS" | "ROUTED" | "STRAIGHT_LINE" } | null;
  }>(`/api/mobile/rides/driver-location?rideId=${encodeURIComponent(rideId)}`);
  if (current && current === lockTrip && current.id === rideId && current.status !== "ARRIVED"
      && started >= (current.fetched || 0)) {
    const eta = tripEta(current.status, current.phase, result, started);
    current.fetched = started;
    current.eta = eta?.minutes;
    current.expires = eta?.expires || 0;
    publishLockTrip();
  }
  return result;
}

export async function getActiveRideRoute(input: { rideId: string; phase: string; targetStop: { latitude: number; longitude: number }; driverLatitude: number; driverLongitude: number }) {
  return request<{ ok: boolean; phase: string; coordinates: Array<{ latitude: number; longitude: number }> }>("/api/mobile/ride-route", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export type RidePickupSequenceItem = {
  rideId: string;
  order: number;
  riderName: string;
  pickupLabel: string;
  pickupLatitude: number;
  pickupLongitude: number;
  status: "ACCEPTED" | "EN_ROUTE" | "ARRIVED";
  seats: number;
  distanceMiles: number | null;
  etaMinutes: number | null;
};

export async function getRidePickupSequence(rideId: string) {
  return request<{ ok: boolean; pickups: RidePickupSequenceItem[] }>(
    `/api/mobile/rides/pickup-sequence?rideId=${encodeURIComponent(rideId)}`
  );
}

export async function getRidePickupContact(rideId: string, peerId: number) {
  return request<{ ok: boolean; phone: string }>(
    `/api/mobile/rides/pickup-contact?rideId=${encodeURIComponent(rideId)}&peerId=${peerId}`
  );
}

export async function rateCompletedRide(rideId: string, score: number, comment = "", tags: string[] = [], publicComment = false, reviewedUserId?: number) {
  return request<{ ok: boolean; score: number }>("/api/mobile/rides/rating", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rideId, score, comment, tags, publicComment, reviewedUserId })
  });
}

export async function submitUserRating(input: { reviewedUserId: number; contextType: "CHAT" | "HOUSING" | "COMMUNITY"; contextId: string; score: number; comment?: string }) {
  return request<{ ok: boolean; score: number; summary?: { average: number; count: number; label: string } }>("/api/mobile/user-rating", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getRideDriverProfile() {
  const payload = await request<{ ok: boolean; profile: RideDriverProfile }>("/api/mobile/rides/driver-profile");
  return payload.profile;
}

export async function saveRideDriverProfile(input: Partial<RideDriverProfile>) {
  const payload = await request<{ ok: boolean; profile: RideDriverProfile }>("/api/mobile/rides/driver-profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
  return payload.profile;
}

export type AccommodationLocationLookup = {
  ok: boolean;
  metro: string;
  selectedLocation: string;
  rawLocation: string;
  suggestedLocation: string;
  lat: number;
  lng: number;
  source: string;
};

export type AccommodationLocationOptions = {
  cityResolved?: boolean;
  ok: boolean;
  metro: string;
  selectedLocation: string;
  cities: string[];
  suggested: string[];
  zips: string[];
  lat?: number;
  lng?: number;
  source: string;
};

export type HousingAreaStat = {
  name: string;
  averageRent: number;
  listingCount: number;
  currencySymbol: string;
};

type HousingAreaStatsCacheEntry = {
  savedAt: number;
  areas: HousingAreaStat[];
};

const HOUSING_AREA_STATS_CACHE_PREFIX = "fairfares.housing-area-stats.v1:";
const HOUSING_AREA_STATS_CACHE_MAX_AGE_MS = 30 * 60 * 1000;
const housingAreaStatsMemoryCache = new Map<string, HousingAreaStatsCacheEntry>();

function housingAreaStatsCacheKey(city: string, area = "") {
  return `${city.trim().toLocaleLowerCase()}|${area.trim().toLocaleLowerCase()}`;
}

function validHousingAreaStatsCacheEntry(value: unknown): HousingAreaStatsCacheEntry | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Partial<HousingAreaStatsCacheEntry>;
  if (!Array.isArray(entry.areas) || !Number.isFinite(Number(entry.savedAt)) || Date.now() - Number(entry.savedAt) > HOUSING_AREA_STATS_CACHE_MAX_AGE_MS) return null;
  return { savedAt: Number(entry.savedAt), areas: entry.areas as HousingAreaStat[] };
}

function rememberHousingAreaStats(city: string, area: string, areas: HousingAreaStat[]) {
  const key = housingAreaStatsCacheKey(city, area);
  if (!key || key === "|") return;
  const entry = { savedAt: Date.now(), areas };
  housingAreaStatsMemoryCache.set(key, entry);
  void AsyncStorage.setItem(`${HOUSING_AREA_STATS_CACHE_PREFIX}${key}`, JSON.stringify(entry)).catch(() => undefined);
}

export function getCachedHousingAreaStats(city: string, area = "") {
  const entry = validHousingAreaStatsCacheEntry(housingAreaStatsMemoryCache.get(housingAreaStatsCacheKey(city, area)));
  return entry?.areas || null;
}

export async function hydrateCachedHousingAreaStats(city: string, area = "") {
  const key = housingAreaStatsCacheKey(city, area);
  if (!key || key === "|") return null;
  const memoryEntry = validHousingAreaStatsCacheEntry(housingAreaStatsMemoryCache.get(key));
  if (memoryEntry) return memoryEntry.areas;
  try {
    const raw = await AsyncStorage.getItem(`${HOUSING_AREA_STATS_CACHE_PREFIX}${key}`);
    const entry = validHousingAreaStatsCacheEntry(raw ? JSON.parse(raw) : null);
    if (!entry) return null;
    housingAreaStatsMemoryCache.set(key, entry);
    return entry.areas;
  } catch {
    return null;
  }
}

export async function lookupAccommodationLocation(query: string) {
  const cleanQuery = query.trim();
  if (!cleanQuery) return null;
  try {
    return await request<AccommodationLocationLookup>(`/api/accommodations/locations?q=${encodeURIComponent(cleanQuery)}`);
  } catch {
    return null;
  }
}

export async function getAccommodationLocationOptions(city: string, area = "", enrich = false) {
  const cleanCity = city.trim();
  const cleanArea = area.trim();
  if (!cleanCity) return null;
  try {
    const params = new URLSearchParams({ city: cleanCity });
    if (cleanArea) params.set("area", cleanArea);
    if (enrich) params.set("enrich", "1");
    return await request<AccommodationLocationOptions>(`/api/mobile/location-options?${params.toString()}`);
  } catch {
    return null;
  }
}

export async function getHousingAreaStats(city: string, area = "") {
  const cleanCity = city.trim();
  const cleanArea = area.trim();
  const params = new URLSearchParams({ city: cleanCity });
  if (cleanArea) params.set("area", cleanArea);
  try {
    const payload = await request<{ ok: boolean; areas: HousingAreaStat[] }>(`/api/mobile/housing/area-stats?${params.toString()}`);
    const areas = payload.areas || [];
    rememberHousingAreaStats(cleanCity, cleanArea, areas);
    return areas;
  } catch {
    return getCachedHousingAreaStats(cleanCity, cleanArea) || [];
  }
}

export async function getCars(location = "", category = "", details?: Partial<RentalSearchInput>) {
  const params = new URLSearchParams();
  if (location) params.set("location", location);
  if (category) params.set("category", category);
  if (details?.pickupDate) params.set("pickupDate", details.pickupDate);
  if (details?.returnDate) params.set("returnDate", details.returnDate);
  if (details?.pickupTime) params.set("pickupTime", details.pickupTime);
  if (details?.returnTime) params.set("returnTime", details.returnTime);
  const query = params.toString();
  const payload = await request<{ cars: Car[]; cheapest?: Car | null }>(`/api/mobile/rentals${query ? `?${query}` : ""}`);
  return payload.cars || [];
}

export async function getMyRentalCarListings() {
  const payload = await request<{ ok: boolean; cars: Car[] }>("/api/mobile/rentals/owner-listings");
  return payload.cars || [];
}

export async function listRentalCar(details: RentalCarListingInput) {
  return request<{ ok: boolean; car: Car; message: string }>("/api/mobile/rentals/listing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(details)
  });
}

function rentalPayload(carId: number, details?: Partial<RentalSearchInput>) {
  const pickup = details?.pickupDate ? new Date(`${details.pickupDate}T00:00:00`) : null;
  const dropoff = details?.returnDate ? new Date(`${details.returnDate}T00:00:00`) : null;
  const calculatedDays =
    pickup && dropoff
      ? Math.ceil((dropoff.getTime() - pickup.getTime()) / 86400000)
      : 0;
  return {
    carId,
    pickupLocation: details?.pickupLocation || "",
    returnLocation: details?.returnLocation || details?.pickupLocation || "",
    pickupDate: details?.pickupDate || "",
    returnDate: details?.returnDate || "",
    pickupTime: details?.pickupTime || "10:00 AM",
    returnTime: details?.returnTime || "10:00 AM",
    renterAge: details?.renterAge || "25+",
    discountCode: details?.discountCode || "",
    days: calculatedDays > 0 ? calculatedDays : details?.days || 3,
    additionalDriverRequested: Boolean(details?.additionalDriverRequested),
    additionalDriverName: details?.additionalDriverName || "",
    additionalDriverAge: details?.additionalDriverAge || ""
  };
}

export async function quoteRentalCar(carId: number, details: Partial<RentalSearchInput>) {
  const payload = await request<{ ok: boolean; quote: RentalQuote }>("/api/mobile/rentals/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rentalPayload(carId, details))
  });
  return payload.quote;
}

export async function bookRentalCar(carId: number, details?: Partial<RentalSearchInput>) {
  return request<{ ok: boolean; booking: RentalBooking }>("/api/mobile/rentals/book", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rentalPayload(carId, details))
  });
}

export async function startRentalCheckout(
  paymentOption: "hold" | "full" | "extension" = "hold",
  bookingId = "",
  returnUrls?: { successUrl?: string; cancelUrl?: string }
) {
  let lastError = "";
  for (const baseUrl of API_CANDIDATES) {
    for (const endpoint of ["mobile", "web"] as const) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const path = endpoint === "mobile" ? "/api/mobile/rentals/checkout-session" : "/payment/stripe-session";
      const body = endpoint === "mobile"
        ? JSON.stringify({ paymentOption, bookingId, successUrl: returnUrls?.successUrl || "", cancelUrl: returnUrls?.cancelUrl || "" })
        : new URLSearchParams({ payment_option: paymentOption, booking_id: bookingId }).toString();
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": endpoint === "mobile" ? "application/json" : "application/x-www-form-urlencoded"
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      try {
        const response = await fetch(`${baseUrl}${path}`, { method: "POST", headers, body, signal: controller.signal });
        const text = await response.text();
        let payload: { ok?: boolean; url?: string; error?: string; message?: string; paymentOption?: string; amount?: number };
        try {
          payload = JSON.parse(text);
        } catch {
          lastError = `FairFares server at ${baseUrl}${path} returned a non-JSON response.`;
          continue;
        }
        if (!response.ok) {
          lastError = payload.error || payload.message || `FairFares checkout failed: ${response.status}`;
          continue;
        }
        if (payload.url) {
          return {
            ok: true,
            url: payload.url,
            paymentOption: payload.paymentOption || paymentOption,
            amount: Number(payload.amount || 0)
          };
        }
        lastError = payload.error || payload.message || "Stripe did not return a checkout link.";
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      } finally {
        clearTimeout(timeout);
      }
    }
  }
  throw new Error(lastError || "Unable to open Stripe checkout.");
}

export async function startRentalSecurityDeposit(
  bookingId: string,
  returnUrls?: { successUrl?: string; cancelUrl?: string }
) {
  return request<{ ok: boolean; url: string; amount: number; message?: string }>(
    "/api/mobile/rentals/security-deposit-session",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookingId,
        successUrl: returnUrls?.successUrl || "",
        cancelUrl: returnUrls?.cancelUrl || ""
      })
    }
  );
}

export async function getHousingActivity() {
  return cachedActivityRead("housing", async () => {
    const payload = await request<{ ok: boolean; posts: HousingActivityPost[] }>("/api/mobile/housing/activity");
    return payload.posts || [];
  });
}

export type CommunityFeedFilters = {
  q?: string;
  city?: string;
  category?: string;
  communityId?: string;
  saved?: boolean;
  layered?: boolean;
  offset?: number;
  localOffset?: number;
  nationalOffset?: number;
  includeLocal?: boolean;
  includeNational?: boolean;
  limit?: number;
};

export type CommunityFeedSection = {
  city?: string;
  label?: string;
  posts: CommunityPost[];
  hasMore: boolean;
};

const communityFeedRequests = new Map<string, Promise<{ ok: boolean; posts: CommunityPost[]; sections?: { local: CommunityFeedSection; national: CommunityFeedSection }; pagination: { hasMore: boolean } }>>();
const mobileReadRequests = new Map<string, Promise<unknown>>();

async function dedupeMobileRead<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const existing = mobileReadRequests.get(key);
  if (existing) return existing as Promise<T>;
  const pending = factory().finally(() => {
    if (mobileReadRequests.get(key) === pending) mobileReadRequests.delete(key);
  });
  mobileReadRequests.set(key, pending);
  return pending;
}

export async function getCommunityFeed(filters: CommunityFeedFilters = {}) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.city) params.set("city", filters.city);
  if (filters.category) params.set("category", filters.category);
  if (filters.communityId) params.set("communityId", filters.communityId);
  if (filters.saved) params.set("saved", "1");
  if (filters.layered) params.set("layered", "1");
  params.set("offset", String(Math.max(0, filters.offset || 0)));
  if (filters.localOffset !== undefined) params.set("localOffset", String(Math.max(0, filters.localOffset)));
  if (filters.nationalOffset !== undefined) params.set("nationalOffset", String(Math.max(0, filters.nationalOffset)));
  if (filters.includeLocal === false) params.set("includeLocal", "0");
  if (filters.includeNational === false) params.set("includeNational", "0");
  params.set("limit", String(Math.max(1, Math.min(50, filters.limit || 30))));
  const query = params.toString();
  const key = `${communityGuestToken || "auth"}|${query}`;
  const existing = communityFeedRequests.get(key);
  if (existing) return existing;
  const pending = request<{ ok: boolean; posts: CommunityPost[]; sections?: { local: CommunityFeedSection; national: CommunityFeedSection }; pagination: { hasMore: boolean } }>(
    `/api/mobile/community?${query}`,
    communityGuestToken ? { headers: { "X-FairFares-Guest-Token": communityGuestToken } } : undefined,
  ).finally(() => {
    if (communityFeedRequests.get(key) === pending) communityFeedRequests.delete(key);
  });
  communityFeedRequests.set(key, pending);
  return pending;
}

export async function getCommunityPost(postId: string) {
  const payload = await request<{ ok: boolean; posts: CommunityPost[] }>(`/api/mobile/community?postId=${encodeURIComponent(postId)}&limit=1`, communityGuestToken ? { headers: { "X-FairFares-Guest-Token": communityGuestToken } } : undefined);
  return payload.posts[0] || null;
}

export type CommunityPostInput = {
  housingLocation?: { currentCity: string; moving: boolean; moveMonth: string; showOnMap: boolean; showCurrentOnMap?: boolean };
  type: CommunityPost["type"];
  category: CommunityPost["category"];
  title: string;
  body: string;
  city: string;
  area: string;
  linkUrl: string;
  communityId: string;
  media: Array<{ url: string; type: "IMAGE" | "VIDEO" }>;
  details: Record<string, string>;
  expiresInDays: number;
  /** Metadata only. The bytes transfer directly to storage after the post card exists. */
  videoUpload?: { name: string; mimeType: string; size: number };
};

async function communityPostRequest<T>(path: string, body: Record<string, unknown>) {
  return request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export async function createCommunityPost(input: CommunityPostInput) {
  return communityPostRequest<{ ok: boolean; post: CommunityPost; user?: NonNullable<BootstrapPayload["user"]>; videoUpload?: CommunityVideoUploadAuthorization }>("/api/mobile/community", input);
}

export type CommunityVideoUploadAuthorization = {
  ok: boolean;
  direct?: boolean;
  uploadId?: string;
  partSize?: number;
  partCount?: number;
};

type CommunityVideoPartAuthorization = { ok: boolean; uploadUrl: string; headers: Record<string, string> };
type CommunityVideoUploadStatus = { ok: boolean; completed: boolean; media?: { url: string; type: "VIDEO" }; parts: Array<{ partNumber: number; etag: string; size: number }> };

type CommunityVideoUploadResult = { ok: boolean; media: { url: string; type: "VIDEO" }; uploadPath: "direct-r2" | "relay" };

type PendingCommunityVideoUpload = {
  version: 1;
  postId: string;
  upload: Required<Pick<CommunityVideoUploadAuthorization, "uploadId" | "partSize" | "partCount">>;
  file: { uri: string; name: string; mimeType: string };
  createdAt: number;
};

const COMMUNITY_VIDEO_OUTBOX_KEY = "fairfares.community-video-outbox.v1";
const communityVideoOutboxDirectory = `${FileSystem.documentDirectory}community-video-outbox/`;

async function readPendingCommunityVideoUploads(): Promise<PendingCommunityVideoUpload[]> {
  try {
    const raw = await AsyncStorage.getItem(COMMUNITY_VIDEO_OUTBOX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is PendingCommunityVideoUpload => item?.version === 1 && typeof item.postId === "string" && typeof item.upload?.uploadId === "string" && typeof item.file?.uri === "string") : [];
  } catch { return []; }
}

async function writePendingCommunityVideoUploads(jobs: PendingCommunityVideoUpload[]) {
  await AsyncStorage.setItem(COMMUNITY_VIDEO_OUTBOX_KEY, JSON.stringify(jobs));
}

async function removePendingCommunityVideoUpload(uploadId: string) {
  const jobs = await readPendingCommunityVideoUploads();
  const removed = jobs.filter((job) => job.upload.uploadId === uploadId);
  await writePendingCommunityVideoUploads(jobs.filter((job) => job.upload.uploadId !== uploadId));
  for (const job of removed) await FileSystem.deleteAsync(job.file.uri, { idempotent: true }).catch(() => undefined);
}

async function storeCommunityVideoForRecovery(file: { uri: string; name: string; mimeType: string }) {
  await FileSystem.makeDirectoryAsync(communityVideoOutboxDirectory, { intermediates: true });
  const extension = /\.(mp4|mov|webm)$/i.test(file.name) ? file.name.match(/\.(mp4|mov|webm)$/i)?.[0] || ".mp4" : ".mp4";
  const destination = `${communityVideoOutboxDirectory}${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`;
  await FileSystem.copyAsync({ from: file.uri, to: destination });
  const info = await FileSystem.getInfoAsync(destination);
  if (!info.exists || !info.size) throw new Error("Could not save the video for a reliable background upload.");
  return { uri: destination, name: file.name, mimeType: file.mimeType, size: Number(info.size) };
}

async function uploadCommunityVideoDirectToR2(
  file: { uri: string; name: string; mimeType: string },
  authorization: Required<Pick<CommunityVideoUploadAuthorization, "uploadId" | "partSize" | "partCount">>,
  source: File,
  onProgress?: (progress: number) => void,
): Promise<CommunityVideoUploadResult> {
  const sourceSize = source.size;
  const partNumbers = Array.from({ length: authorization.partCount }, (_, index) => index + 1);
  const status = await request<CommunityVideoUploadStatus>("/api/mobile/community/video/status", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId: authorization.uploadId }),
  });
  if (status.completed) {
    onProgress?.(1);
    return { ok: true, media: status.media || { url: "", type: "VIDEO" }, uploadPath: "direct-r2" };
  }
  const completedParts: Array<{ partNumber: number; etag: string }> = status.parts.filter((part) => {
    const expected = part.partNumber < authorization.partCount ? authorization.partSize : sourceSize - authorization.partSize * (authorization.partCount - 1);
    return part.partNumber >= 1 && part.partNumber <= authorization.partCount && part.size === expected && Boolean(part.etag);
  }).map((part) => ({ partNumber: part.partNumber, etag: part.etag }));
  const completedNumbers = new Set(completedParts.map((part) => part.partNumber));
  const pendingPartNumbers = partNumbers.filter((partNumber) => !completedNumbers.has(partNumber));
  let nextPartIndex = 0;
  let uploadedBytes = completedParts.reduce((total, part) => total + (part.partNumber < authorization.partCount ? authorization.partSize : sourceSize - authorization.partSize * (authorization.partCount - 1)), 0);
  const reportProgress = () => onProgress?.(Math.max(0, Math.min(0.99, uploadedBytes / sourceSize)));
  reportProgress();

  if (Platform.OS === "ios" && FairFaresCrypto.multipartStagingAvailable && FairFaresCrypto.backgroundTaskInspectionAvailable) {
    // Queue file-backed URLSession tasks before waiting for any of them. iOS
    // keeps those transfers alive after this React screen is gone (and may
    // relaunch the app for their completion), unlike an Expo JS upload task.
    for (let check = 0; check < 10; check += 1) {
      const active = await FairFaresCrypto.activeMultipartPartNumbers(authorization.uploadId);
      if (!active.length) break;
      if (check === 9) throw new Error("This video is still transferring in the background. It will resume when FairFares opens.");
      await wait(1000);
    }
    const scheduled: Array<Promise<void>> = [];
    try {
      for (const partNumber of pendingPartNumbers) {
        const size = partNumber < authorization.partCount
          ? authorization.partSize
          : sourceSize - authorization.partSize * (authorization.partCount - 1);
        const partFile = new File(Paths.cache, `community-video-${authorization.uploadId}-${partNumber}.part`);
        const staged = await FairFaresCrypto.stageMultipartPart(source.uri, partFile.uri, (partNumber - 1) * authorization.partSize, size);
        if (staged.size !== size || !staged.md5Base64) throw new Error("Video part could not be prepared.");
        let signed: CommunityVideoPartAuthorization;
        try {
          signed = await request<CommunityVideoPartAuthorization>("/api/mobile/community/video/part", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uploadId: authorization.uploadId, partNumber, partSize: size, partMd5: staged.md5Base64 }),
          });
        } catch (error) {
          if (partFile.exists) partFile.delete();
          throw error;
        }
        const transfer = (async () => {
          try {
            let uploaded: { status: number; etag: string } | undefined;
            for (let attempt = 0; attempt < 3; attempt += 1) {
              try {
                uploaded = await FairFaresCrypto.uploadMultipartPart(authorization.uploadId, partNumber, signed.uploadUrl, signed.headers, partFile.uri, size);
                if (uploaded.status >= 200 && uploaded.status < 300 && uploaded.etag) break;
              } catch (error) { if (attempt === 2) throw error; }
              if (attempt < 2) await wait([500, 1250][attempt]);
            }
            if (!uploaded || uploaded.status < 200 || uploaded.status >= 300 || !uploaded.etag) throw new Error("A direct video part did not finish uploading.");
            completedParts.push({ partNumber, etag: uploaded.etag });
            uploadedBytes += size;
            reportProgress();
          } finally {
            // The native delegate removes a completed part. A failed task
            // leaves no durable secret data; recovery re-stages it from the
            // Documents copy owned by the outbox.
            if (partFile.exists) partFile.delete();
          }
        })();
        void transfer.catch(() => undefined);
        scheduled.push(transfer);
      }
      await Promise.all(scheduled);
    } catch (error) {
      await Promise.allSettled(scheduled);
      throw error;
    }
    const result = await request<Omit<CommunityVideoUploadResult, "uploadPath">>("/api/mobile/community/video/complete", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId: authorization.uploadId, parts: completedParts.sort((a, b) => a.partNumber - b.partNumber) }),
    });
    onProgress?.(1);
    return { ...result, uploadPath: "direct-r2" };
  }

  const uploadNextPart = async () => {
    while (nextPartIndex < pendingPartNumbers.length) {
      const partNumber = pendingPartNumbers[nextPartIndex++];
      const size = partNumber < authorization.partCount
        ? authorization.partSize
        : sourceSize - authorization.partSize * (authorization.partCount - 1);
      const partFile = new File(Paths.cache, `community-video-${authorization.uploadId}-${partNumber}.part`);
      let bytes: Uint8Array | null = null;
      try {
        let partMd5 = "";
        if (FairFaresCrypto.multipartStagingAvailable) {
          const staged = await FairFaresCrypto.stageMultipartPart(source.uri, partFile.uri, (partNumber - 1) * authorization.partSize, size);
          if (staged.size !== size || !staged.md5Base64) throw new Error("Video part could not be prepared.");
          partMd5 = staged.md5Base64;
        } else {
          const reader = source.open();
          reader.offset = (partNumber - 1) * authorization.partSize;
          try { bytes = reader.readBytes(size); } finally { reader.close(); }
          if (bytes.byteLength !== size) throw new Error("Video ended before upload preparation finished.");
          partMd5 = naclUtil.encodeBase64(md5(bytes));
          partFile.create({ overwrite: true, intermediates: true });
          partFile.write(bytes);
        }
        const signed = await request<CommunityVideoPartAuthorization>("/api/mobile/community/video/part", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uploadId: authorization.uploadId, partNumber, partSize: size, partMd5 }),
        });
        let upload: FileSystem.FileSystemUploadResult | undefined;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          upload = await FileSystem.uploadAsync(signed.uploadUrl, partFile.uri, {
            httpMethod: "PUT", headers: signed.headers,
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
          });
          if (upload.status >= 200 && upload.status < 300) break;
          if (attempt < 2) await wait([500, 1250][attempt]);
        }
        const etag = String(upload?.headers?.etag || upload?.headers?.ETag || upload?.headers?.Etag || "");
        if (!upload || upload.status < 200 || upload.status >= 300 || !etag) throw new Error("A direct video part did not finish uploading.");
        completedParts.push({ partNumber, etag });
        uploadedBytes += size;
        reportProgress();
      } finally {
        bytes?.fill(0);
        if (partFile.exists) partFile.delete();
      }
    }
  };

  // Two parts transfer at once: enough to use a phone's uplink without making
  // video playback, messaging, or the compositor contend with a large burst.
    await Promise.all(Array.from({ length: Math.min(2, pendingPartNumbers.length) }, () => uploadNextPart()));
  const result = await request<Omit<CommunityVideoUploadResult, "uploadPath">>("/api/mobile/community/video/complete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId: authorization.uploadId, parts: completedParts.sort((a, b) => a.partNumber - b.partNumber) }),
  });
  onProgress?.(1);
  return { ...result, uploadPath: "direct-r2" };
}

async function finishPendingCommunityVideoUpload(job: PendingCommunityVideoUpload, onProgress?: (progress: number) => void) {
  const source = new File(job.file.uri);
  if (!source.exists || source.size <= 0) throw new Error("The saved video is no longer on this device. Open the draft and choose it again.");
  await uploadCommunityVideoDirectToR2(job.file, job.upload, source, onProgress);
  await removePendingCommunityVideoUpload(job.upload.uploadId);
  return await getCommunityPost(job.postId);
}

/**
 * Create the author-visible post before its video bytes move. The manifest and
 * source video live in Documents so a later app launch can resume the same R2
 * multipart upload instead of asking the member to start over.
 */
export async function createCommunityVideoPost(
  input: Omit<CommunityPostInput, "videoUpload">,
  video: { uri: string; name: string; mimeType: string },
  onProgress?: (progress: number) => void,
) {
  const saved = await storeCommunityVideoForRecovery(video);
  let result: Awaited<ReturnType<typeof createCommunityPost>>;
  try {
    result = await createCommunityPost({ ...input, videoUpload: { name: saved.name, mimeType: saved.mimeType, size: saved.size } });
  } catch (error) {
    await FileSystem.deleteAsync(saved.uri, { idempotent: true }).catch(() => undefined);
    throw error;
  }
  const authorization = result.videoUpload;
  if (!authorization?.direct || !authorization.uploadId || !authorization.partSize || !authorization.partCount) {
    await FileSystem.deleteAsync(saved.uri, { idempotent: true }).catch(() => undefined);
    throw new Error("Secure video storage was not prepared. Your post is still private while we retry.");
  }
  const job: PendingCommunityVideoUpload = {
    version: 1, postId: result.post.id,
    upload: { uploadId: authorization.uploadId, partSize: authorization.partSize, partCount: authorization.partCount },
    file: { uri: saved.uri, name: saved.name, mimeType: saved.mimeType }, createdAt: Date.now(),
  };
  const jobs = await readPendingCommunityVideoUploads();
  await writePendingCommunityVideoUploads([...jobs.filter((item) => item.postId !== job.postId), job]);
  return { post: result.post, completion: finishPendingCommunityVideoUpload(job, onProgress) };
}

/** Resume author-only video posts after a reload or an iOS background transfer. */
export async function resumePendingCommunityVideoUploads(onProgress?: (postId: string, progress: number) => void) {
  const jobs = await readPendingCommunityVideoUploads();
  const completed: CommunityPost[] = [];
  for (const job of jobs) {
    try {
      const post = await finishPendingCommunityVideoUpload(job, (progress) => onProgress?.(job.postId, progress));
      if (post) completed.push(post);
    } catch {
      // Keep the manifest and durable source. The next foreground/network
      // recovery retries the same multipart session while it remains valid.
    }
  }
  return completed;
}

export async function uploadCommunityVideo(
  file: { uri: string; name: string; mimeType: string },
  onProgress?: (progress: number) => void,
  onUploadPath?: (path: CommunityVideoUploadResult["uploadPath"]) => void,
) {
  if (Platform.OS !== "web") {
    const source = new File(file.uri);
    if (source.exists && source.size > 0) {
      try {
        const authorization = await request<CommunityVideoUploadAuthorization>("/api/mobile/community/video/authorize", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, mimeType: file.mimeType, size: source.size }),
        });
        if (authorization.direct && authorization.uploadId && authorization.partSize && authorization.partCount) {
          onUploadPath?.("direct-r2");
          return await uploadCommunityVideoDirectToR2(file, {
            uploadId: authorization.uploadId, partSize: authorization.partSize, partCount: authorization.partCount,
          }, source, onProgress);
        }
        // The authorization endpoint exists but direct storage is unavailable.
        // Never stream a video through the legacy Render relay: its proxy has
        // a lower body-size limit and would replace this actionable error with
        // a misleading HTTP 413.
        throw new Error("Secure video storage is unavailable. Your post is still a draft. Please try again shortly.");
      } catch (error) {
        const status = (error as Error & { fairFaresHttpStatus?: number }).fairFaresHttpStatus;
        const payload = (error as Error & { fairFaresPayload?: { error?: unknown } }).fairFaresPayload;
        // request() intentionally makes ordinary 5xx responses generic. For
        // this upload authorization, the API exposes only a scrubbed storage
        // code, which is safe and gives support a concrete failed stage.
        if (status === 503 && typeof payload?.error === "string") throw new Error(payload.error);
        // Only an older server lacks this route. A storage-signing failure must
        // reach the member unchanged: retrying the large file through Render's
        // legacy relay hides the actual cause behind a proxy 413 response.
        if (status !== 404) throw error;
      }
    }
  }
  onUploadPath?.("relay");
  const uploaded = await uploadCommunityVideoViaApi(file, onProgress);
  return { ...uploaded, uploadPath: "relay" as const };
}

async function uploadCommunityVideoViaApi(file: { uri: string; name: string; mimeType: string }, onProgress?: (progress: number) => void) {
  if (Platform.OS !== "web") {
    // Expo FileSystem's LocalUploadTask has been observed to lose the iOS
    // connection (NSURLErrorDomain -1005) after it reports partial progress.
    // React Native's multipart XMLHttpRequest uses the platform networking
    // stack directly and exposes byte progress without that task lifecycle.
    return new Promise<{ ok: boolean; media: { url: string; type: "VIDEO" } }>((resolve, reject) => {
      const body = new FormData();
      body.append("video", { uri: file.uri, name: file.name, type: file.mimeType } as never);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${currentApiBase()}/api/mobile/community/video`);
      xhr.timeout = 120_000;
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("X-FairFares-Client-Platform", Platform.OS);
      if (authToken) xhr.setRequestHeader("Authorization", `Bearer ${authToken}`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress?.(Math.max(0, Math.min(1, event.loaded / event.total)));
        }
      };
      xhr.onerror = () => reject(new Error("Video upload lost its connection. Check your internet and try again."));
      xhr.ontimeout = () => reject(new Error("Video upload took too long. Check your internet and try again."));
      xhr.onload = () => {
        let payload: { ok?: boolean; error?: string; media?: { url: string; type: "VIDEO" } } = {};
        try { payload = JSON.parse(xhr.responseText || "{}") as typeof payload; } catch { /* Preserve the HTTP error below. */ }
        if (xhr.status < 200 || xhr.status >= 300 || !payload.ok || !payload.media) {
          reject(new Error(payload.error || `Video upload failed (${xhr.status || "network error"}).`));
          return;
        }
        onProgress?.(1);
        resolve({ ok: true, media: payload.media });
      };
      xhr.send(body);
    });
  }
  const body = new FormData();
  if (Platform.OS === "web") {
    const videoBlob = await fetch(file.uri).then((response) => response.blob());
    body.append("video", videoBlob, file.name);
  } else {
    body.append("video", { uri: file.uri, name: file.name, type: file.mimeType } as never);
  }
  return request<{ ok: boolean; media: { url: string; type: "VIDEO" } }>("/api/mobile/community/video", { method: "POST", body });
}

export async function updateCommunityPost(postId: string, input: Pick<CommunityPostInput, "title" | "body" | "linkUrl" | "details" | "media">) {
  return communityPostRequest<{ ok: boolean }>("/api/mobile/community/update", { postId, ...input });
}

export async function deleteCommunityPost(postId: string) {
  return communityPostRequest<{ ok: boolean }>("/api/mobile/community/delete", { postId });
}

export async function updateCommunityPostStatus(postId: string, status: CommunityPost["fulfillmentStatus"]) {
  return communityPostRequest<{ ok: boolean; status: CommunityPost["fulfillmentStatus"] }>("/api/mobile/community/status", { postId, status });
}

export async function answerCommunityPost(postId: string, body: string, parentAnswerId = "") {
  let guest: CommunityGuestSession | null = null;
  if (!authToken) guest = await ensureCommunityGuestSession();
  const result = await request<{ ok: boolean; answerId: string; conversationId?: string; guestRemaining?: number }>("/api/mobile/community/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
    body: JSON.stringify({ postId, body, parentAnswerId })
  });
  return { ...result, guestId: guest?.guestId || "" };
}

export async function updateCommunityAnswer(answerId: string, body: string) {
  if (!authToken) await ensureCommunityGuestSession();
  return request<{ ok: boolean; answerId: string; body: string }>("/api/mobile/community/answer/update", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
    body: JSON.stringify({ answerId, body })
  });
}

export type CommunityGuestSession = { ok: boolean; token: string; guestId: string; remaining: number; registered?: boolean };

async function guestStorageGet(key: string) {
  if (Platform.OS === "web") return browserStorage()?.getItem(key) || "";
  try { return await SecureStore.getItemAsync(key) || ""; }
  catch { return await AsyncStorage.getItem(key) || ""; }
}

async function guestStorageSet(key: string, value: string) {
  if (Platform.OS === "web") { browserStorage()?.setItem(key, value); return; }
  try { await SecureStore.setItemAsync(key, value); }
  catch { await AsyncStorage.setItem(key, value); }
}

function newGuestInstallationId() {
  return `${Date.now().toString(36)}-${Array.from({ length: 5 }, () => Math.random().toString(36).slice(2)).join("")}`;
}

export async function ensureCommunityGuestSession(): Promise<CommunityGuestSession> {
  if (authToken) return { ok: true, token: "", guestId: "", remaining: 0, registered: true };
  if (!communityGuestToken) communityGuestToken = await guestStorageGet(COMMUNITY_GUEST_TOKEN_KEY);
  let installationId = await guestStorageGet(COMMUNITY_GUEST_INSTALLATION_KEY);
  if (!installationId) {
    installationId = newGuestInstallationId();
    await guestStorageSet(COMMUNITY_GUEST_INSTALLATION_KEY, installationId);
  }
  // Asking the server for the same installation rotates an expired/lost token
  // while preserving the lifetime six-message allowance.
  const session = await request<CommunityGuestSession>("/api/mobile/community/guest-session", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ installationId })
  });
  communityGuestToken = session.token || communityGuestToken;
  if (communityGuestToken) await guestStorageSet(COMMUNITY_GUEST_TOKEN_KEY, communityGuestToken);
  return { ...session, token: communityGuestToken };
}

export async function getCommunityGuestInbox() {
  const guest = await ensureCommunityGuestSession();
  const payload = await request<{ ok: boolean; guestId: string; guestUserId: number; remaining: number; threads: CommunityPost[] }>(
    "/api/mobile/community/guest-inbox",
    { headers: { "X-FairFares-Guest-Token": communityGuestToken || guest.token } },
  );
  return payload;
}

export async function sendCommunityGuestMessage(conversationId: string, body: string, replyToMessageId = 0) {
  await ensureCommunityGuestSession();
  return request<{ ok: boolean; messageId: number; guestRemaining: number }>("/api/mobile/community/guest-message", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
    body: JSON.stringify({ conversationId, body, replyToMessageId })
  });
}

export async function reactToCommunityContent(target: { postId?: string; answerId?: string }, reaction = "HELPFUL") {
  if (!authToken) await ensureCommunityGuestSession();
  return request<{ ok: boolean; active: boolean; reaction: string; count: number; counts: Record<string, number> }>("/api/mobile/community/react", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
    body: JSON.stringify({ ...target, reaction })
  });
}

export async function saveCommunityPost(postId: string) {
  return communityPostRequest<{ ok: boolean; saved: boolean }>("/api/mobile/community/save", { postId });
}

export async function reportCommunityContent(target: { postId?: string; answerId?: string }, reason: string, details = "") {
  return communityPostRequest<{ ok: boolean; message: string }>("/api/mobile/community/report", { ...target, reason, details });
}

export async function acceptCommunityAnswer(postId: string, answerId: string) {
  return communityPostRequest<{ ok: boolean; acceptedAnswerId: string }>("/api/mobile/community/accept-answer", { postId, answerId });
}

export async function getRentalBookings() {
  return cachedActivityRead("rentals", async () => {
    const payload = await request<{ ok: boolean; bookings: RentalServiceBooking[] }>("/api/mobile/rentals/bookings");
    const visiblePaymentStatuses = new Set(["HOLD_PAID", "PAID", "REFUND_REVIEW", "REFUNDED"]);
    return (payload.bookings || []).filter((booking) => visiblePaymentStatuses.has(String(booking.paymentStatus || "").toUpperCase()));
  });
}

export async function startRentalIdentityVerification(bookingId: string) {
  return request<{
    ok: boolean;
    url?: string;
    verified?: boolean;
    message: string;
  }>("/api/mobile/rentals/identity-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId })
  });
}

export async function requestRentalCancellation(
  bookingId: string,
  reason = "Customer cancellation request",
  note = "",
  refundMethod = "Original payment method"
) {
  return request<{ ok: boolean; message: string; booking?: RentalServiceBooking }>("/api/mobile/rentals/cancel-request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, reason, note, refundMethod })
  });
}

export async function requestRentalModification(
  bookingId: string,
  changes: {
    pickupLocation?: string;
    returnLocation?: string;
    pickupDate?: string;
    returnDate?: string;
    pickupTime?: string;
    returnTime?: string;
    vehicleId?: number;
    additionalDriverRequested?: boolean;
    additionalDriverName?: string;
    additionalDriverAge?: string;
    note?: string;
  }
) {
  return request<{ ok: boolean; message: string; booking?: RentalServiceBooking }>("/api/mobile/rentals/modify-request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, ...changes })
  });
}

export async function emailRentalDocuments(bookingId: string, email = "") {
  return request<{ ok: boolean; message: string }>("/api/mobile/rentals/documents-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, email })
  });
}

export async function updateMobileStudentVerification(studentEmail: string, studentId: string) {
  return request<{ ok: boolean; message: string; user?: BootstrapPayload["user"] }>("/api/mobile/student-verification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ studentEmail, studentId })
  });
}

export async function createSupportTicket(
  bookingId: string | null,
  topic: string,
  message: string,
  urgent = false
) {
  return request<{ ok: boolean; message: string; ticketId: string; priority: string; sla: string }>("/api/mobile/rentals/support-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId: bookingId || "", topic, message, urgent, preferredContact: "FairFares app" })
  });
}

export type AccountDeletionRequest = {
  requestId: string;
  status: string;
  requestedAt: string;
  deletionDueAt: string;
  completedAt?: string;
  retainedDataSummary?: string;
};

export async function requestAccountDeletion(confirmation: string) {
  return request<{ ok: boolean; message: string; request: AccountDeletionRequest }>("/api/mobile/account-deletion", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmation })
  });
}

export async function getAccountDeletionStatus() {
  return request<{ ok: boolean; request: AccountDeletionRequest | null }>("/api/mobile/account-deletion");
}

export async function createRentalSupportTicket(bookingId: string, topic: string, message: string, urgent = false) {
  return createSupportTicket(bookingId, topic, message, urgent);
}

export async function submitAppFeedback(rating: number, message: string, page = "mobile") {
  const body = new URLSearchParams();
  body.set("rating", String(rating));
  body.set("message", message);
  body.set("page", page);
  return request<{ ok: boolean; message: string }>("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: body.toString()
  });
}

export async function getSiteServices() {
  try {
    const payload = await request<{ services: ServiceItem[] }>("/api/site");
    return payload.services || [];
  } catch {
    return [];
  }
}

function formBody(values: Record<string, string>) {
  const body = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => body.set(key, value));
  return body.toString();
}

export async function getChatConversations(offset = 0) {
  return (await getChatConversationsPage("", offset)).conversations;
}

type ChatConversationPage = {
  conversations: ChatConversation[];
  hasMore: boolean;
  nextCursor: string;
};

const chatConversationPageRequests = new Map<string, Promise<ChatConversationPage>>();

export async function getChatConversationsPage(cursor = "", offset = 0, query = "") {
  const params = new URLSearchParams({ limit: "30", offset: String(Math.max(0, offset)), compact_senders: "1" });
  if (cursor) params.set("cursor", cursor);
  if (query.trim()) params.set("q", query.trim());
  const requestKey = `${authTokenGeneration}:${params.toString()}`;
  const existing = chatConversationPageRequests.get(requestKey);
  if (existing) return existing;
  const pending = (async (): Promise<ChatConversationPage> => {
    // A conversation fetch is read-only. Give a momentary mobile-network drop
    // one extra retry before an otherwise healthy inbox looks unavailable.
    const payload = await request<{ ok: boolean; conversations: ChatConversation[]; pagination?: { hasMore?: boolean; nextCursor?: string } }>(`/api/chat/conversations?${params.toString()}`, {}, { attempts: 3 });
    const conversations = payload.conversations || [];
    return {
      conversations,
      hasMore: payload.pagination?.hasMore ?? conversations.length >= 30,
      nextCursor: String(payload.pagination?.nextCursor || ""),
    };
  })();
  chatConversationPageRequests.set(requestKey, pending);
  try {
    return await pending;
  } finally {
    if (chatConversationPageRequests.get(requestKey) === pending) chatConversationPageRequests.delete(requestKey);
  }
}

export async function registerMobilePushToken(token: string, platform: string, deviceLabel: string, enabled = true, deviceId = "", notificationSchema = 4) {
  const session = authTokenGeneration;
  const result = await request<{ ok: boolean; enabled: boolean }>("/api/mobile/push-token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, platform, deviceLabel, enabled, deviceId, notificationSchema, language: notificationLanguage })
  }, { attempts: 3 });
  if (platform === "android" && session === authTokenGeneration) {
    androidTripToken = enabled && result.enabled ? token : "";
    registerTripUpdates();
  }
  return result;
}

// Guests only register the device after they choose to participate in Ask
// Community. The server binds this token to the installation-scoped guest
// session, so it can alert them about replies without turning a guest profile
// into a generally messageable Chitthi account.
export async function registerCommunityGuestPushToken(token: string, platform: string, deviceLabel: string, notificationSchema = 4) {
  const guest = await ensureCommunityGuestSession();
  return request<{ ok: boolean; enabled: boolean }>("/api/mobile/push-token", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken || guest.token ? { "X-FairFares-Guest-Token": communityGuestToken || guest.token } : {}) },
    body: JSON.stringify({ token, platform, deviceLabel, enabled: true, notificationSchema, language: notificationLanguage })
  }, { attempts: 3 });
}

export type MobileNotificationPreferences = {
  chitthi: boolean;
  carpool: boolean;
  rentals: boolean;
  housing: boolean;
  support: boolean;
  marketing: boolean;
};

export async function getMobileNotificationPreferences() {
  return request<{ ok: boolean; preferences: MobileNotificationPreferences }>("/api/mobile/notification-preferences");
}

export async function updateMobileNotificationPreferences(preferences: Partial<MobileNotificationPreferences>) {
  return request<{ ok: boolean; preferences: MobileNotificationPreferences }>("/api/mobile/notification-preferences", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(preferences)
  });
}

export async function sendMobileNotificationTest(category = "general", platform = Platform.OS, token = "") {
  return request<{
    ok: boolean;
    diagnosticId: string;
    queuedDevices: number;
    registeredDevices: number;
    devices: Array<{ platform: string; label: string; lastSeenAt?: string }>;
    deliveries?: Array<{ platform: string; label: string; status: string; error?: string }>;
    message?: string;
  }>("/api/mobile/notification-test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, platform, token })
  });
}

// Expo accepts a message before APNs/FCM has actually received it. Poll this
// short-lived diagnostic record after a test so the settings screen can report
// a real provider rejection (for example InvalidCredentials) rather than a
// misleading "sent" message.
export async function getMobileNotificationTestStatus(diagnosticId: string) {
  return request<{
    ok: boolean;
    diagnosticId: string;
    devices: Array<{
      platform: string;
      label: string;
      status: string;
      attempts: number;
      error?: string;
      queuedAt?: string;
      acceptedAt?: string;
      deliveredAt?: string;
    }>;
    message?: string;
  }>(`/api/mobile/notification-test/status?diagnostic_id=${encodeURIComponent(diagnosticId)}`, undefined, { attempts: 2 });
}

export async function getChatCommunities(city = "") {
  const query = city.trim() ? `?city=${encodeURIComponent(city.trim())}` : "";
  const payload = await dedupeMobileRead(`chat-communities:${city.trim().toLowerCase()}`, () =>
    request<{ ok: boolean; communities: Community[] }>(`/api/chat/communities${query}`));
  return payload.communities || [];
}

export async function getChatCommunity(communityId: string) {
  const payload = await request<{ ok: boolean; communities: Community[] }>(
    `/api/chat/communities?community_id=${encodeURIComponent(communityId.trim())}`
  );
  return payload.communities?.[0] || null;
}

export async function getChatMessages(conversationId: string, beforeMessageId = 0, limit = 30, deviceId = "") {
  // Capability negotiation lets the backend coexist with installed old apps.
  const params = new URLSearchParams({
    receipts: "explicit",
    conversation_id: conversationId,
    limit: String(Math.max(1, Math.min(50, Math.floor(limit || 30)))),
    compact_senders: "1",
  });
  if (beforeMessageId > 0) params.set("before", String(Math.floor(beforeMessageId)));
  if (deviceId) params.set("device_id", deviceId);
  const payload = await request<{ ok: boolean; conversation: ChatConversation; messages: ChatMessage[]; senders?: Record<string, { name?: string; photoUrl?: string }>; envelopes: Array<{ messageId: number; senderPublicKey: string; nonce: string; ciphertext: string }>; hasMore: boolean; nextBefore: number }>(
    `/api/chat/messages?${params.toString()}`
  );
  const senders = payload.senders || {};
  return {
    ...payload,
    messages: (payload.messages || []).map((message) => {
      const sender = senders[String(message.senderId)] || {};
      return {
        ...message,
        senderName: message.senderName || sender.name || "",
        senderPhotoUrl: message.senderPhotoUrl || sender.photoUrl || "",
      };
    }),
  };
}

export type ChatLinkPreview = {
  url: string;
  host: string;
  title: string;
  description: string;
  imageUrl: string;
  faviconUrl: string;
  siteName: string;
};

export async function getChatLinkPreview(url: string) {
  return request<{ ok: boolean; preview: ChatLinkPreview }>(`/api/chat/link-preview?url=${encodeURIComponent(url)}`, {}, {
    silentNetworkFailure: true,
    silentServerFailure: true,
    attempts: 1
  });
}

export async function registerChatDeviceKey(deviceId: string, publicKey: string, signingPublicKey = "") {
  const registrationKey = `${authTokenGeneration}:${deviceId}:${publicKey}:${signingPublicKey}`;
  const cached = chatDeviceRegistrationCache.get(registrationKey);
  if (cached?.inFlight) return cached.inFlight;
  if (cached && cached.expiresAt > Date.now()) return { ok: true };
  const inFlight = request<{ ok: boolean }>("/api/chat/e2ee/keys", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formBody({ deviceId, publicKey, signingPublicKey })
  }, {
    // Registration is an idempotent upsert and is retried by the Chitthi
    // initialization loop. Backend deploys and mobile handoffs can briefly
    // return a gateway error, which must not create a diagnostic storm.
    attempts: 4,
    silentNetworkFailure: true,
    silentServerFailure: true
  }).then((result) => {
    chatDeviceRegistrationCache.set(registrationKey, { expiresAt: Date.now() + CHAT_DEVICE_REGISTRATION_CACHE_MS });
    while (chatDeviceRegistrationCache.size > 16) {
      const oldestKey = chatDeviceRegistrationCache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      chatDeviceRegistrationCache.delete(oldestKey);
    }
    return result;
  }).catch((error) => {
    chatDeviceRegistrationCache.delete(registrationKey);
    throw error;
  });
  chatDeviceRegistrationCache.set(registrationKey, { expiresAt: 0, inFlight });
  return inFlight;
}

export async function relayEncryptedChatMessage(bundle: Record<string, unknown>) {
  return request<{ ok: boolean; messageId: number }>("/api/chat/e2ee/relay", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle)
  });
}

export async function getChatDeviceKeys(conversationId: string) {
  return dedupeMobileRead(`chat-device-keys:${conversationId}`, () =>
    request<{ ok: boolean; keys: Array<{ userId: number; deviceId: string; publicKey: string }>; ready: boolean; canSend?: boolean; warning: string }>(`/api/chat/e2ee/keys?conversation_id=${encodeURIComponent(conversationId)}`));
}

export async function getChatEncryptedEnvelopes(conversationId: string, deviceId: string) {
  return dedupeMobileRead(`chat-envelopes:${conversationId}:${deviceId}`, () =>
    request<{ ok: boolean; envelopes: Array<{ messageId: number; senderPublicKey: string; nonce: string; ciphertext: string }> }>(`/api/chat/e2ee/envelopes?conversation_id=${encodeURIComponent(conversationId)}&device_id=${encodeURIComponent(deviceId)}`));
}

export async function getChatEncryptedPreviewEnvelopes(messageIds: number[], deviceId: string) {
  const uniqueIds = [...new Set(messageIds.filter((messageId) => Number.isInteger(messageId) && messageId > 0))].slice(0, 50);
  const params = new URLSearchParams({
    message_ids: uniqueIds.join(","),
    device_id: deviceId
  });
  return dedupeMobileRead(`chat-preview:${deviceId}:${[...uniqueIds].sort((a, b) => a - b).join(",")}`, () =>
    request<{ ok: boolean; envelopes: Array<{ messageId: number; senderPublicKey: string; nonce: string; ciphertext: string }> }>(`/api/chat/e2ee/preview-envelopes?${params.toString()}`));
}

export async function sendEncryptedChatMessage(conversationId: string, envelopes: Array<Record<string, unknown>>, clientMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`, silent = false, replyToMessageId = 0, contextPostId = "", mentionedUserIds: number[] = []) {
  const result = await request<{ ok: boolean; message: ChatMessage }>("/api/chat/e2ee/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, envelopes, clientMessageId, silent, replyToMessageId, contextPostId, mentionedUserIds })
  });
  void trackProductEvent("message_sent", { source: "chitthi" });
  // A post id is present only for the first message started from a housing
  // listing. Do not send the post id, listing title, or message text.
  if (contextPostId) void trackProductEvent("housing_message_sent", { source: "housing_listing" });
  return result;
}

// Guest Ask Community conversations use a short-lived, scoped reply channel.
// A guest has no account-held device key, so this intentionally does not enter
// the end-to-end encrypted member-to-member transport.
export async function sendGuestCommunityChatMessage(conversationId: string, message: string, clientMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`) {
  return request<{ ok: boolean; message: ChatMessage }>("/api/chat/messages", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ conversation_id: conversationId, message, client_message_id: clientMessageId })
  });
}

export async function reactToChatMessage(conversationId: string, messageId: number, emoji: string) {
  return request<{ ok: boolean; message: ChatMessage }>("/api/chat/messages/react", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, messageId, emoji })
  });
}

export async function sendEncryptedChatAttachment(conversationId: string, ciphertextBase64: string, envelopes: Array<Record<string, unknown>>, silent = false) {
  const result = await request<{ ok: boolean; message: ChatMessage }>("/api/chat/e2ee/attachments", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, ciphertextBase64, envelopes, clientMessageId: `${Date.now()}-${Math.random().toString(36).slice(2)}`, silent })
  });
  void trackProductEvent("message_sent", { source: "chitthi_attachment" });
  return result;
}

type EncryptedUploadAuthorization = {
  ok: boolean;
  uploadId: string;
  transferMode: "SINGLE" | "MULTIPART";
  uploadUrl?: string;
  headers?: Record<string, string>;
  expiresIn: number;
  partSize?: number;
  partCount?: number;
};

export async function authorizeEncryptedChatAttachment(conversationId: string, encryptedSize: number, ciphertextSha256: string, mediaMimeType: string) {
  return request<EncryptedUploadAuthorization>("/api/chat/e2ee/attachments/authorize", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, encryptedSize, ciphertextSha256, mediaMimeType })
  }, { attempts: 3 });
}

type CompletedMultipartPart = { partNumber: number; etag: string; size?: number };

async function authorizeEncryptedMultipartPart(uploadId: string, partNumber: number, partSize: number, partMd5: string) {
  return request<{ ok: boolean; uploadUrl: string; headers: Record<string, string> }>("/api/chat/e2ee/attachments/multipart/part", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId, partNumber, partSize, partMd5 })
  }, { attempts: 3 });
}

async function getEncryptedMultipartStatus(uploadId: string) {
  return request<{ ok: boolean; parts: CompletedMultipartPart[]; completed?: boolean; restarted?: boolean }>("/api/chat/e2ee/attachments/multipart/status", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId })
  }, { attempts: 3 });
}

async function completeEncryptedMultipartUpload(uploadId: string, parts: CompletedMultipartPart[]) {
  return request<{ ok: boolean; completed: boolean }>("/api/chat/e2ee/attachments/multipart/complete", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId, parts })
  }, { attempts: 3 });
}

const multipartStatePrefix = "fairfares.chitthi.multipart.v1.";

type PendingMultipartUpload = {
  ownerUserId: number;
  managedByOutbox?: boolean;
  createdAt: number;
  authorization?: EncryptedUploadAuthorization;
  authorizedAt?: number;
  recoveryDraftId?: string;
  conversationId: string;
  encryptedUri: string;
  encryptedSize: number;
  ciphertextSha256: string;
  envelopes: Array<Record<string, unknown>>;
  mediaMimeType: string;
  silent: boolean;
  clientMessageId: string;
  uploaded?: boolean;
  cancelled?: boolean;
  finalizing?: boolean;
  receipt?: Awaited<ReturnType<typeof finalizeEncryptedChatAttachment>>;
};

function multipartStateKey(ownerUserId: number, ciphertextSha256: string, conversationId = "") {
  // Keep the owner prefix for existing multipart records, but isolate new
  // transfers to different conversations even when they reuse ciphertext.
  return `${multipartStatePrefix}${ownerUserId}.${conversationId ? `${encodeURIComponent(conversationId)}.` : ""}${encodeURIComponent(ciphertextSha256)}`;
}

function multipartStateOwnerPrefix(ownerUserId: number) {
  return `${multipartStatePrefix}${ownerUserId}.`;
}

function attachmentUploadCancelledError() {
  const error = new Error("Video sending was cancelled.");
  error.name = "AbortError";
  return error;
}

function throwIfAttachmentUploadCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw attachmentUploadCancelledError();
}

async function uploadEncryptedMultipartFile(authorization: EncryptedUploadAuthorization, encryptedUri: string, signal?: AbortSignal, onProgress?: (progress: number) => void) {
  throwIfAttachmentUploadCancelled(signal);
  const cancelNativeUpload = () => { void FairFaresCrypto.cancelMultipartUpload(authorization.uploadId); };
  signal?.addEventListener("abort", cancelNativeUpload, { once: true });
  try {
  const source = new File(encryptedUri);
  const partSize = Number(authorization.partSize || 0);
  const partCount = Number(authorization.partCount || 0);
  if (!source.exists || source.size <= 0 || partSize <= 0 || partCount <= 0) throw new Error("Encrypted multipart upload data is invalid.");
  if (Platform.OS === "ios") {
    if (!FairFaresCrypto.backgroundTaskInspectionAvailable) {
      throw new Error("This encrypted upload requires the current FairFares development build to resume safely.");
    }
    for (let check = 0; check < 10; check += 1) {
      throwIfAttachmentUploadCancelled(signal);
      const activeParts = await FairFaresCrypto.activeMultipartPartNumbers(authorization.uploadId);
      if (!activeParts.length) break;
      if (check === 9) throw new Error("This encrypted upload is still continuing in the background.");
      await wait(1000);
    }
  }
  throwIfAttachmentUploadCancelled(signal);
  const remote = await getEncryptedMultipartStatus(authorization.uploadId);
  if (remote.completed) {
    onProgress?.(1);
    return;
  }
  const completed = new Map(remote.parts.map((part) => [part.partNumber, part]));
  const pendingPartNumbers = Array.from({ length: partCount }, (_, index) => index + 1).filter((partNumber) => {
    const expectedSize = partNumber < partCount ? partSize : source.size - partSize * (partCount - 1);
    const existing = completed.get(partNumber);
    return !existing?.etag || existing.size !== expectedSize;
  });
  const metric = startDevelopmentPerformanceOperation("multipart-upload", {
    sizeMb: Math.round(source.size / 1024 / 1024 * 10) / 10,
    parts: partCount,
    resumedParts: completed.size,
    pendingParts: pendingPartNumbers.length,
    nativeStaging: FairFaresCrypto.multipartStagingAvailable,
  });
  const reportCompleted = () => {
    const progress = completed.size / partCount;
    metric.progress(progress, { completedParts: completed.size });
    onProgress?.(progress);
  };
  reportCompleted();

  if (Platform.OS === "ios" && pendingPartNumbers.length) {
    try {
      // Reading and hashing an 8 MiB part through expo-file-system runs on the
      // JavaScript thread in Expo Go/older clients and can freeze the entire app
      // for 20+ seconds. Durable iOS multipart recovery is therefore native-only.
      // Keep its state/ciphertext intact until a current development or release
      // build provides the staging worker.
      if (!FairFaresCrypto.multipartStagingAvailable) {
        throw new Error("This encrypted upload requires the current FairFares development build to resume safely.");
      }
    // Stage and submit every remaining file-backed task before awaiting any of
    // them. iOS then owns all tasks in its background URLSession and can keep
    // transferring them after JavaScript is suspended. Staging is sequential,
    // so only one 8 MiB buffer enters JS memory at a time.
    const pendingBytes = pendingPartNumbers.reduce((total, partNumber) => total + (partNumber < partCount ? partSize : source.size - partSize * (partCount - 1)), 0);
    try {
      const freeBytes = await FileSystem.getFreeDiskStorageAsync();
      if (Number.isFinite(freeBytes) && freeBytes < pendingBytes + 32 * 1024 * 1024) {
        throw new Error("Not enough free storage to prepare this attachment for a reliable background upload.");
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Not enough free storage")) throw error;
      // Storage reporting is advisory and can be unavailable on some iOS builds.
    }
    const scheduled: Array<Promise<void>> = [];
    try {
      for (const partNumber of pendingPartNumbers) {
        throwIfAttachmentUploadCancelled(signal);
        const expectedSize = partNumber < partCount ? partSize : source.size - partSize * (partCount - 1);
        const partFile = new File(Paths.cache, `chitthi-upload-${authorization.uploadId}-${partNumber}.part`);
        let partAuthorization: Awaited<ReturnType<typeof authorizeEncryptedMultipartPart>>;
        try {
          let partMd5 = "";
          const staged = await FairFaresCrypto.stageMultipartPart(
            encryptedUri,
            partFile.uri,
            (partNumber - 1) * partSize,
            expectedSize
          );
          if (staged.size !== expectedSize || !staged.md5Base64) throw new Error(`Encrypted upload part ${partNumber} could not be staged completely.`);
          partMd5 = staged.md5Base64;
          throwIfAttachmentUploadCancelled(signal);
          partAuthorization = await authorizeEncryptedMultipartPart(authorization.uploadId, partNumber, expectedSize, partMd5);
        } catch (error) {
          if (partFile.exists) partFile.delete();
          throw error;
        }
        const scheduledPart = (async () => {
          try {
            let uploaded: { status: number; headers: Record<string, string> } | undefined;
            for (let attempt = 0; attempt < 3; attempt += 1) {
              throwIfAttachmentUploadCancelled(signal);
              try {
                const nativeResult = await FairFaresCrypto.uploadMultipartPart(
                  authorization.uploadId,
                  partNumber,
                  partAuthorization.uploadUrl,
                  partAuthorization.headers,
                  partFile.uri,
                  expectedSize
                );
                uploaded = { status: nativeResult.status, headers: { etag: nativeResult.etag } };
                if (uploaded.status >= 200 && uploaded.status < 300) break;
              } catch (error) {
                throwIfAttachmentUploadCancelled(signal);
                if (attempt === 2) throw error;
              }
              if (attempt < 2) await wait([500, 1250][attempt]);
            }
            if (!uploaded || uploaded.status < 200 || uploaded.status >= 300) throw new Error(`Encrypted upload part ${partNumber} failed (${uploaded?.status || 0}).`);
            const responseHeaders = uploaded.headers || {};
            const etag = String(responseHeaders.etag || responseHeaders.ETag || responseHeaders.Etag || "");
            if (!etag) throw new Error(`Encrypted upload part ${partNumber} did not return an ETag.`);
            completed.set(partNumber, { partNumber, etag, size: expectedSize });
            reportCompleted();
          } finally {
            if (partFile.exists) partFile.delete();
          }
        })();
        // Observe early failures while later parts are still being staged.
        void scheduledPart.catch(() => undefined);
        scheduled.push(scheduledPart);
      }
    } catch (error) {
      await Promise.allSettled(scheduled);
      throw error;
    }
    await Promise.all(scheduled);
    throwIfAttachmentUploadCancelled(signal);
    const parts = [...completed.values()].sort((left, right) => left.partNumber - right.partNumber);
    try {
      await completeEncryptedMultipartUpload(authorization.uploadId, parts);
      metric.complete({ completedParts: parts.length });
    } catch (error) {
      metric.fail(error, { completedParts: parts.length });
      throw error;
    }
      return;
    } catch (error) {
      metric.fail(error, { completedParts: completed.size });
      throw error;
    }
  }
  try {
    let nextPendingIndex = 0;

    async function uploadNextPart() {
      while (nextPendingIndex < pendingPartNumbers.length) {
        throwIfAttachmentUploadCancelled(signal);
        const partNumber = pendingPartNumbers[nextPendingIndex];
        nextPendingIndex += 1;
      const expectedSize = partNumber < partCount ? partSize : source.size - partSize * (partCount - 1);
      const partFile = new File(Paths.cache, `chitthi-upload-${authorization.uploadId}-${partNumber}.part`);
      let partMd5 = "";
      let bytes: Uint8Array | null = null;
      let partAuthorization: Awaited<ReturnType<typeof authorizeEncryptedMultipartPart>>;
      try {
        if (FairFaresCrypto.multipartStagingAvailable) {
          const staged = await FairFaresCrypto.stageMultipartPart(
            encryptedUri,
            partFile.uri,
            (partNumber - 1) * partSize,
            expectedSize
          );
          if (staged.size !== expectedSize || !staged.md5Base64) throw new Error(`Encrypted upload part ${partNumber} could not be staged completely.`);
          partMd5 = staged.md5Base64;
        } else {
          // Each worker owns its file handle and closes it before network I/O.
          // This is a fallback for runtimes without native staging; current
          // Android/iOS builds stage and checksum parts off the JS thread.
          const reader = source.open();
          reader.offset = (partNumber - 1) * partSize;
          try {
            bytes = reader.readBytes(expectedSize);
          } finally {
            reader.close();
          }
          if (bytes.byteLength !== expectedSize) throw new Error(`Encrypted upload part ${partNumber} could not be read completely.`);
          partMd5 = naclUtil.encodeBase64(md5(bytes));
          partFile.create({ overwrite: true, intermediates: true });
          partFile.write(bytes);
        }
        throwIfAttachmentUploadCancelled(signal);
        partAuthorization = await authorizeEncryptedMultipartPart(authorization.uploadId, partNumber, expectedSize, partMd5);
      } catch (error) {
        if (partFile.exists) partFile.delete();
        throw error;
      } finally {
        bytes?.fill(0);
      }
      try {
        let uploaded: FileSystem.FileSystemUploadResult | undefined;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          throwIfAttachmentUploadCancelled(signal);
          uploaded = await FileSystem.uploadAsync(partAuthorization.uploadUrl, partFile.uri, {
            httpMethod: "PUT", headers: partAuthorization.headers,
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            sessionType: FileSystem.FileSystemSessionType.BACKGROUND
          });
          if (uploaded.status >= 200 && uploaded.status < 300) break;
          if (attempt < 2) await wait([500, 1250][attempt]);
        }
        if (!uploaded || uploaded.status < 200 || uploaded.status >= 300) throw new Error(`Encrypted upload part ${partNumber} failed (${uploaded?.status || 0}).`);
        const responseHeaders = uploaded.headers || {};
        const etag = String(responseHeaders.etag || responseHeaders.ETag || responseHeaders.Etag || "");
        if (!etag) throw new Error(`Encrypted upload part ${partNumber} did not return an ETag.`);
        completed.set(partNumber, { partNumber, etag, size: expectedSize });
        reportCompleted();
      } finally {
        if (partFile.exists) partFile.delete();
      }
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, pendingPartNumbers.length) }, () => uploadNextPart()));
    throwIfAttachmentUploadCancelled(signal);
    const parts = [...completed.values()].sort((left, right) => left.partNumber - right.partNumber);
    await completeEncryptedMultipartUpload(authorization.uploadId, parts);
    metric.complete({ completedParts: parts.length });
  } catch (error) {
    metric.fail(error, { completedParts: completed.size });
    throw error;
  }
  } finally {
    signal?.removeEventListener("abort", cancelNativeUpload);
  }
}

export async function uploadEncryptedBinary(uploadUrl: string, headers: Record<string, string>, ciphertextBase64: string) {
  if (Platform.OS === "web") {
    const binary = atob(ciphertextBase64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    let response: Response | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await fetch(uploadUrl, { method: "PUT", headers, body: bytes });
        if (response.ok) break;
      } catch {
        response = undefined;
      }
      if (attempt < 2) await wait([500, 1250][attempt]);
    }
    bytes.fill(0);
    if (!response?.ok) throw new Error(`Encrypted upload failed (${response?.status || 0}).`);
    return;
  }
  if (!FileSystem.cacheDirectory) throw new Error("Encrypted upload storage is unavailable.");
  const temporaryPath = `${FileSystem.cacheDirectory}chitthi-upload-${Date.now()}-${Math.random().toString(36).slice(2)}.ffenc`;
  try {
    await FileSystem.writeAsStringAsync(temporaryPath, ciphertextBase64, { encoding: FileSystem.EncodingType.Base64 });
    await uploadEncryptedFile(uploadUrl, headers, temporaryPath);
  } finally {
    await FileSystem.deleteAsync(temporaryPath, { idempotent: true }).catch(() => undefined);
  }
}

export async function uploadEncryptedFile(
  uploadUrl: string,
  headers: Record<string, string>,
  encryptedUri: string,
  signal?: AbortSignal,
  onProgress?: (progress: number) => void
) {
  if (Platform.OS === "web") throw new Error("Native encrypted-file upload is unavailable on web.");
  let result: FileSystem.FileSystemUploadResult | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    throwIfAttachmentUploadCancelled(signal);
    const task = FileSystem.createUploadTask(uploadUrl, encryptedUri, {
      httpMethod: "PUT", headers, uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystem.FileSystemSessionType.BACKGROUND
    }, ({ totalBytesSent, totalBytesExpectedToSend }) => {
      if (totalBytesExpectedToSend > 0) onProgress?.(Math.max(0, Math.min(1, totalBytesSent / totalBytesExpectedToSend)));
    });
    const cancel = () => { void task.cancelAsync(); };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      result = await task.uploadAsync() || undefined;
      throwIfAttachmentUploadCancelled(signal);
      if (result && result.status >= 200 && result.status < 300) return;
    } catch {
      result = undefined;
      throwIfAttachmentUploadCancelled(signal);
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
    if (attempt < 2) await wait([500, 1250][attempt]);
  }
  throw new Error(`Encrypted upload failed (${result?.status || 0}).`);
}

export async function finalizeEncryptedChatAttachment(uploadId: string, envelopes: Array<Record<string, unknown>>, silent = false, clientMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`) {
  const result = await request<{ ok: boolean; message: ChatMessage }>("/api/chat/e2ee/attachments/finalize", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId, envelopes, clientMessageId, silent })
  }, { attempts: 3 });
  void trackProductEvent("message_sent", { source: "chitthi_attachment" });
  return result;
}

async function abortEncryptedChatAttachmentMultipart(uploadId: string) {
  return request<{ ok: boolean; aborted: boolean }>("/api/chat/e2ee/attachments/multipart/abort", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId })
  }, { attempts: 1 });
}

export async function forwardEncryptedChatAttachment(
  sourceMessageId: number,
  conversationId: string,
  envelopes: Array<Record<string, unknown>>,
  silent = false,
  clientMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
) {
  const result = await request<{ ok: boolean; message: ChatMessage }>("/api/chat/e2ee/attachments/forward", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceMessageId,
      conversationId,
      envelopes,
      silent,
      clientMessageId
    })
  }, { attempts: 3 });
  void trackProductEvent("message_sent", { source: "chitthi_forward" });
  return result;
}

type EncryptedAttachmentUpload = { ciphertextBase64?: string; encryptedUri?: string; ciphertextSha256: string; encryptedSize: number; envelopes: Array<Record<string, unknown>> };
type RefreshAttachmentEnvelopes = (conversationId: string, envelopes: Array<Record<string, unknown>>) => Promise<Array<Record<string, unknown>>>;
type AttachmentReceipt = Awaited<ReturnType<typeof finalizeEncryptedChatAttachment>>;
const encryptedUploadLocks = new Map<string, Promise<unknown>>();
const activeEncryptedUploads = new Map<string, AbortController>();
const completedEncryptedUploads = new Map<string, { receipt: AttachmentReceipt; clientMessageId: string }>();

function withEncryptedUploadLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = encryptedUploadLocks.get(key) || Promise.resolve();
  const operation = previous.catch(() => undefined).then(work);
  encryptedUploadLocks.set(key, operation);
  return operation.finally(() => {
    if (encryptedUploadLocks.get(key) === operation) encryptedUploadLocks.delete(key);
  });
}

function assertUploadSession(generation: number) {
  if (generation !== authTokenGeneration) throw new Error("Attachment sending paused because the account changed.");
}

function rememberCompletedUpload(key: string, pending: PendingMultipartUpload, receipt: AttachmentReceipt) {
  completedEncryptedUploads.set(key, { receipt, clientMessageId: pending.clientMessageId });
  // These entries only bridge overlapping live callers; durable receipts in
  // AsyncStorage cover a crash while local cleanup is unfinished.
  if (completedEncryptedUploads.size > 100) completedEncryptedUploads.delete(completedEncryptedUploads.keys().next().value!);
}

async function cleanupCompletedUpload(key: string, pending: PendingMultipartUpload) {
  // If any metadata write fails, retain the ciphertext and receipt for retry.
  // Never report an accepted server message as a failed send.
  try {
    if (pending.recoveryDraftId) await removeChatMediaDraft(pending.ownerUserId, {
      recoveryDraftId: pending.recoveryDraftId,
    }, true);
    await AsyncStorage.removeItem(key);
    const file = new File(pending.encryptedUri);
    if (file.exists) file.delete();
  } catch { /* Recovery retries cleanup using the same server receipt. */ }
}

// Commit a complete ciphertext file before its queue record. An interrupted
// copy leaves only a .part file, which the next attempt safely replaces.
export async function queueEncryptedChatAttachment(
  ownerUserId: number, conversationId: string, encrypted: EncryptedAttachmentUpload,
  mediaMimeType: string, silent = false, recoveryDraftId?: string, clientMessageId?: string
) {
  if (!Number.isSafeInteger(ownerUserId) || ownerUserId <= 0) throw new Error("A signed-in account is required to upload an encrypted attachment.");
  if (Platform.OS === "web" || !encrypted.encryptedUri) return;
  const key = multipartStateKey(ownerUserId, encrypted.ciphertextSha256, conversationId);
  return withEncryptedUploadLock(key, async () => {
    const completed = completedEncryptedUploads.get(key);
    if (completed) return completed.clientMessageId;
    const existing = await AsyncStorage.getItem(key);
    if (existing) {
      const pending = JSON.parse(existing) as PendingMultipartUpload;
      if (pending.cancelled) throw attachmentUploadCancelledError();
      return pending.clientMessageId;
    }
    const directory = new Directory(Paths.document, "chitthi-outgoing");
    directory.create({ intermediates: true, idempotent: true });
    const destination = new File(directory, `${ownerUserId}-${encodeURIComponent(conversationId)}-${encodeURIComponent(encrypted.ciphertextSha256)}.ffenc2`);
    if (!destination.exists || destination.size !== encrypted.encryptedSize) {
      const temporaryUri = `${destination.uri}.part`;
      await FileSystem.deleteAsync(temporaryUri, { idempotent: true });
      await FileSystem.copyAsync({ from: encrypted.encryptedUri!, to: temporaryUri });
      const temporary = new File(temporaryUri);
      if (!temporary.exists || temporary.size !== encrypted.encryptedSize) throw new Error("Could not save the encrypted attachment for sending.");
      if (FairFaresCrypto.available) await FairFaresCrypto.commitProtectedFile(temporaryUri, destination.uri);
      else {
        if (destination.exists) destination.delete();
        await FileSystem.moveAsync({ from: temporaryUri, to: destination.uri });
      }
    }
    const pending: PendingMultipartUpload = {
      ownerUserId, createdAt: Date.now(), conversationId, recoveryDraftId, encryptedUri: destination.uri,
      encryptedSize: encrypted.encryptedSize, ciphertextSha256: encrypted.ciphertextSha256,
      envelopes: encrypted.envelopes, mediaMimeType, silent,
      clientMessageId: clientMessageId || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      managedByOutbox: Boolean(clientMessageId),
    };
    await AsyncStorage.setItem(key, JSON.stringify(pending));
    return pending.clientMessageId;
  });
}

async function discardPendingEncryptedUpload(key: string, pending: PendingMultipartUpload) {
  // Tombstone first: failed cleanup must never resurrect a cancelled send.
  pending.cancelled = true;
  await AsyncStorage.setItem(key, JSON.stringify(pending));
  const file = new File(pending.encryptedUri);
  if (file.exists) file.delete();
  if (pending.recoveryDraftId) await removeChatMediaDraft(pending.ownerUserId, {
    recoveryDraftId: pending.recoveryDraftId,
  });
  await AsyncStorage.removeItem(key);
}

export async function discardQueuedEncryptedChatAttachment(ownerUserId: number, ciphertextSha256: string, conversationId: string) {
  const key = multipartStateKey(ownerUserId, ciphertextSha256, conversationId);
  activeEncryptedUploads.get(key)?.abort();
  return withEncryptedUploadLock(key, async () => {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return false;
    const pending = JSON.parse(raw) as PendingMultipartUpload;
    if (pending.receipt) { await cleanupCompletedUpload(key, pending); return false; }
    if (pending.finalizing) return false; // Server acceptance may already have happened.
    await discardPendingEncryptedUpload(key, pending);
    return true;
  });
}

function expiredUploadAuthorization(error: unknown) {
  const status = Number((error as { fairFaresHttpStatus?: number })?.fairFaresHttpStatus || 0);
  const message = error instanceof Error ? error.message : String(error);
  return (status === 404 || status === 409) && /upload.*(?:not found|expired)/i.test(message);
}

async function deliverPendingEncryptedUpload(key: string, generation: number, signal?: AbortSignal, onProgress?: (progress: number) => void, refreshEnvelopes?: RefreshAttachmentEnvelopes): Promise<AttachmentReceipt | null> {
  return withEncryptedUploadLock(key, async () => {
    assertUploadSession(generation);
    const completed = completedEncryptedUploads.get(key);
    if (completed) {
      const leftover = await AsyncStorage.getItem(key);
      if (leftover) await cleanupCompletedUpload(key, { ...JSON.parse(leftover), receipt: completed.receipt });
      return completed.receipt;
    }
    // Re-read after acquiring ownership. A stale recovery snapshot must not
    // re-upload a file a live sender already finished or cancelled.
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const pending = JSON.parse(raw) as PendingMultipartUpload;
    if (pending.cancelled) {
      await discardPendingEncryptedUpload(key, pending);
      return null;
    }
    if (pending.receipt) {
      rememberCompletedUpload(key, pending, pending.receipt);
      await cleanupCompletedUpload(key, pending);
      return pending.receipt;
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) controller.abort();
    encryptedUploadSessionControllers.add(controller);
    activeEncryptedUploads.set(key, controller);
    let finalizeAttempted = false;
    const check = () => {
      assertUploadSession(generation);
      throwIfAttachmentUploadCancelled(controller.signal);
    };
    try {
      let refreshedKeys = false;
      let renewedAuthorization = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          check();
          const expiredSingleUrl = pending.authorization?.transferMode === "SINGLE"
            && Date.now() - (pending.authorizedAt || pending.createdAt) >= Math.max(0, pending.authorization.expiresIn - 60) * 1000;
          if (!pending.authorization || (!pending.uploaded && expiredSingleUrl)) {
            pending.authorization = await authorizeEncryptedChatAttachment(pending.conversationId, pending.encryptedSize, pending.ciphertextSha256, pending.mediaMimeType);
            pending.authorizedAt = Date.now();
            await AsyncStorage.setItem(key, JSON.stringify(pending));
          }
          check();
          const authorization = pending.authorization;
          if (!pending.uploaded) {
            if (authorization.transferMode === "MULTIPART") {
              await uploadEncryptedMultipartFile(authorization, pending.encryptedUri, controller.signal, onProgress);
            } else if (authorization.uploadUrl && authorization.headers) {
              await uploadEncryptedFile(authorization.uploadUrl, authorization.headers, pending.encryptedUri, controller.signal, onProgress);
            } else throw new Error("Encrypted upload authorization is incomplete.");
            pending.uploaded = true;
            await AsyncStorage.setItem(key, JSON.stringify(pending));
          }
          check();
          finalizeAttempted = true;
          pending.finalizing = true;
          await AsyncStorage.setItem(key, JSON.stringify(pending));
          const receipt = await finalizeEncryptedChatAttachment(authorization.uploadId, pending.envelopes, pending.silent, pending.clientMessageId);
          pending.receipt = receipt;
          rememberCompletedUpload(key, pending, receipt);
          // Keep the previous uploaded record if writing the receipt fails;
          // finalization is idempotent for this authorization/client ID.
          await AsyncStorage.setItem(key, JSON.stringify(pending)).catch(() => undefined);
          await cleanupCompletedUpload(key, pending);
          return receipt;
        } catch (error) {
          const status = Number((error as { fairFaresHttpStatus?: number })?.fairFaresHttpStatus || 0);
          if (!refreshedKeys && refreshEnvelopes && status === 409 && /encryption keys changed/i.test(error instanceof Error ? error.message : String(error))) {
            check();
            pending.envelopes = await refreshEnvelopes(pending.conversationId, pending.envelopes);
            check();
            refreshedKeys = true;
            pending.finalizing = false;
            finalizeAttempted = false;
            await AsyncStorage.setItem(key, JSON.stringify(pending));
            continue;
          }
          if (!renewedAuthorization && expiredUploadAuthorization(error)) {
            renewedAuthorization = true;
            check();
            pending.authorization = undefined;
            pending.uploaded = false;
            finalizeAttempted = false;
            pending.finalizing = false;
            await AsyncStorage.setItem(key, JSON.stringify(pending));
            continue;
          }
          if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
            // An explicit rejection is not an ambiguous acceptance. Keeping
            // finalizing set here would prevent safe cancellation indefinitely.
            pending.finalizing = false;
            finalizeAttempted = false;
            await AsyncStorage.setItem(key, JSON.stringify(pending));
          }
          throw error;
        }
      }
      return null;
    } catch (error) {
      if (controller.signal.aborted && generation === authTokenGeneration && !finalizeAttempted) {
        if (pending.authorization?.transferMode === "MULTIPART") {
          await FairFaresCrypto.cancelMultipartUpload(pending.authorization.uploadId).catch(() => undefined);
          await abortEncryptedChatAttachmentMultipart(pending.authorization.uploadId).catch(() => undefined);
        }
        await discardPendingEncryptedUpload(key, pending);
        throw attachmentUploadCancelledError();
      }
      // Session changes and ambiguous finalize responses retain the record.
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      encryptedUploadSessionControllers.delete(controller);
      activeEncryptedUploads.delete(key);
    }
  });
}

export async function sendDirectEncryptedChatAttachment(
  ownerUserId: number, conversationId: string, encrypted: EncryptedAttachmentUpload,
  mediaMimeType: string, silent = false, signal?: AbortSignal, onProgress?: (progress: number) => void, refreshEnvelopes?: RefreshAttachmentEnvelopes, clientMessageId?: string
) {
  const generation = authTokenGeneration;
  throwIfAttachmentUploadCancelled(signal);
  await queueEncryptedChatAttachment(ownerUserId, conversationId, encrypted, mediaMimeType, silent, undefined, clientMessageId);
  assertUploadSession(generation);
  if (Platform.OS !== "web" && encrypted.encryptedUri) {
    const result = await deliverPendingEncryptedUpload(multipartStateKey(ownerUserId, encrypted.ciphertextSha256, conversationId), generation, signal, onProgress, refreshEnvelopes);
    if (!result) throw new Error("The saved encrypted attachment is missing or was cancelled.");
    return result;
  }
  const authorization = await authorizeEncryptedChatAttachment(conversationId, encrypted.encryptedSize, encrypted.ciphertextSha256, mediaMimeType);
  assertUploadSession(generation);
  if (!encrypted.ciphertextBase64 || !authorization.uploadUrl || !authorization.headers) throw new Error("Encrypted attachment data is missing.");
  await uploadEncryptedBinary(authorization.uploadUrl, authorization.headers, encrypted.ciphertextBase64);
  assertUploadSession(generation);
  throwIfAttachmentUploadCancelled(signal);
  return finalizeEncryptedChatAttachment(authorization.uploadId, encrypted.envelopes, silent, clientMessageId || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
}

export async function resumePendingEncryptedChatUploads(ownerUserId: number, shouldContinue: () => boolean = () => true, refreshEnvelopes?: RefreshAttachmentEnvelopes) {
  if (Platform.OS === "web" || !Number.isSafeInteger(ownerUserId) || ownerUserId <= 0) return [] as Array<ChatMessage & { recoveredConversationId: string }>;
  const generation = authTokenGeneration;
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(multipartStateOwnerPrefix(ownerUserId)));
  const records: Array<{ key: string; pending: PendingMultipartUpload }> = [];
  for (const [key, raw] of await AsyncStorage.multiGet(keys)) {
    try {
      if (!raw) continue;
      const pending = JSON.parse(raw) as PendingMultipartUpload;
      if (pending.ownerUserId === ownerUserId) records.push({ key, pending });
    } catch { /* A malformed record must not hide the other files. */ }
  }
  records.sort((left, right) => left.pending.createdAt - right.pending.createdAt);
  const finalized: Array<ChatMessage & { recoveredConversationId: string }> = [];
  for (const { key, pending } of records) {
    if (generation !== authTokenGeneration || !shouldContinue()) break;
    if ((pending.managedByOutbox && !pending.receipt) || activeEncryptedUploads.has(key)) continue;
    try {
      const result = await deliverPendingEncryptedUpload(key, generation, undefined, undefined, refreshEnvelopes);
      if (!result) continue;
      finalized.push({ ...result.message, localClientMessageId: pending.clientMessageId, recoveredConversationId: pending.conversationId });
      if (pending.recoveryDraftId) await removeChatMediaDraft(pending.ownerUserId, { recoveryDraftId: pending.recoveryDraftId });
    } catch { /* One failed attachment must not block the remaining batch. */ }
  }
  await cleanupOrphanedEncryptedChatFiles().catch(() => undefined);
  return finalized;
}

export async function pendingEncryptedChatUploadSummary(ownerUserId: number, conversationId = "") {
  if (Platform.OS === "web" || !Number.isSafeInteger(ownerUserId) || ownerUserId <= 0) return { count: 0, validCount: 0, encryptedBytes: 0, uploadedCount: 0 };
  const ownerPrefix = multipartStateOwnerPrefix(ownerUserId);
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ownerPrefix));
  let count = 0;
  let validCount = 0;
  let encryptedBytes = 0;
  let uploadedCount = 0;
  for (const [key, raw] of await AsyncStorage.multiGet(keys)) {
    if (!raw) continue;
    try {
      const pending = JSON.parse(raw) as PendingMultipartUpload;
      if (pending.managedByOutbox || pending.ownerUserId !== ownerUserId || (conversationId && pending.conversationId !== conversationId)) continue;
      const file = new File(pending.encryptedUri);
      if (!pending.receipt && !pending.uploaded && !pending.cancelled && (!file.exists || file.size !== pending.encryptedSize)) continue;
      count += 1;
      validCount += 1;
      encryptedBytes += Number(file.size || 0);
      if (pending.uploaded) uploadedCount += 1;
    } catch {
      // Summary is diagnostic only; recovery performs authoritative cleanup.
    }
  }
  return { count, validCount, encryptedBytes, uploadedCount };
}

async function cleanupOrphanedEncryptedChatFiles() {
  if (Platform.OS === "web") return;
  const allKeys = await AsyncStorage.getAllKeys();
  const stateKeys = allKeys.filter((key) => key.startsWith(multipartStatePrefix));
  const retainedUris = new Set<string>();
  for (const key of allKeys) {
    const match = /^fairfares\.chitthi\.media-draft\.v1\.(\d+)\.([a-zA-Z0-9_-]+)$/.exec(key);
    if (match) retainedUris.add(new File(Paths.document, "chitthi-pending-media", `${match[1]}-${match[2]}`).uri);
  }
  for (const [, raw] of await AsyncStorage.multiGet(stateKeys)) {
    if (!raw) continue;
    try {
      const pending = JSON.parse(raw) as PendingMultipartUpload;
      if (pending.encryptedUri) retainedUris.add(pending.encryptedUri);
      if (pending.ownerUserId > 0 && pending.recoveryDraftId && /^[a-zA-Z0-9_-]+$/.test(pending.recoveryDraftId)) {
        retainedUris.add(new File(Paths.document, "chitthi-pending-media", `${pending.ownerUserId}-${pending.recoveryDraftId}`).uri);
      }
    } catch {
      // Malformed state cannot authorize or safely retain an encrypted file.
    }
  }
  const now = Date.now();
  const boundedPreviews: Array<{ file: File; modifiedAt: number; size: number }> = [];
  const cleanupEntries = [...Paths.cache.list()];
  const preparedVideoDirectory = new Directory(Paths.cache, "chitthi-prepared");
  if (preparedVideoDirectory.exists) cleanupEntries.push(...preparedVideoDirectory.list());
  for (const name of ["chitthi-outgoing", "chitthi-pending-media"]) {
    const directory = new Directory(Paths.document, name);
    if (directory.exists) cleanupEntries.push(...directory.list());
  }
  for (const entry of cleanupEntries) {
    if (!(entry instanceof File) || retainedUris.has(entry.uri)) continue;
    const isOutgoingOrphan = /\/(?:chitthi-outgoing|chitthi-pending-media)\/[^/]+$/.test(entry.uri);
    const isPartial = /\/chitthi-[^/]+\.ffenc2\.part$/.test(entry.uri) || (isOutgoingOrphan && entry.uri.endsWith(".part"));
    const isEncrypted = /\/chitthi-[^/]+\.ffenc2$/.test(entry.uri);
    const isUploadPart = /\/chitthi-upload-[^/]+\.part$/.test(entry.uri);
    const isUploadPartial = /\/chitthi-upload-[^/]+\.part\.partial$/.test(entry.uri);
    const isPreparedVideo = /\/chitthi-prepared\/video-[^/]+\.mp4$/.test(entry.uri);
    const isInterruptedDownload = /\/chitthi-download-[^/]+(?:\.ffenc|\.ffenc\.range-\d+|\.ffenc\.resume\.json)$/.test(entry.uri);
    const isPreview = /\/chitthi-(?:preview|decrypted)-[^/]+\.(?:img|jpg|jpeg|png|webp)$/.test(entry.uri);
    if (!isOutgoingOrphan && !isPartial && !isEncrypted && !isUploadPart && !isUploadPartial && !isPreparedVideo && !isInterruptedDownload && !isPreview) continue;
    const modifiedAt = Number(entry.modificationTime || now);
    const age = now - modifiedAt;
    // A background URLSession may still own an upload part while the app is
    // suspended, so never reap those until the server's 24-hour upload window.
    const staleAfter = isPartial ? 60 * 60 * 1000 : isPreview ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    if (age >= staleAfter && entry.exists) entry.delete();
    else if (isPreview) boundedPreviews.push({ file: entry, modifiedAt, size: Number(entry.size || 0) });
  }
  // Cache storage is disposable. Bound both item count and bytes so a long-
  // lived chat account cannot grow previews indefinitely between iOS purges.
  let previewBytes = boundedPreviews.reduce((total, item) => total + item.size, 0);
  let previewCount = boundedPreviews.length;
  for (const item of boundedPreviews.sort((left, right) => left.modifiedAt - right.modifiedAt)) {
    if (previewCount <= 100 && previewBytes <= 100_000_000) break;
    if (item.file.exists) item.file.delete();
    previewCount -= 1;
    previewBytes -= item.size;
  }
}

export async function getEncryptedChatAttachmentDownloadUrl(messageId: number, deviceId: string) {
  return request<{ ok: boolean; downloadUrl: string; encryptedSize: number; ciphertextSha256: string; mediaMimeType: string }>("/api/chat/e2ee/attachments/download-url", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId, deviceId })
  });
}

export async function downloadEncryptedAssetResumably(
  downloadUrl: string,
  destination: string,
  encryptedSize: number,
  ciphertextSha256: string,
  onProgress?: (progress: number) => void,
  allowCleanRestart = true
) {
  const metric = startDevelopmentPerformanceOperation("media-download", {
    sizeMb: Math.round(encryptedSize / 1024 / 1024 * 10) / 10,
    nativeAssembly: FairFaresCrypto.nativeFileAssemblyAvailable,
    cleanRestartAllowed: allowCleanRestart,
  });
  try {
    const result = await downloadEncryptedAssetResumablyInternal(
      downloadUrl, destination, encryptedSize, ciphertextSha256,
      (progress) => {
        metric.progress(progress);
        onProgress?.(progress);
      },
      allowCleanRestart
    );
    metric.complete();
    return result;
  } catch (error) {
    metric.fail(error);
    throw error;
  }
}

async function downloadEncryptedAssetResumablyInternal(
  downloadUrl: string,
  destination: string,
  encryptedSize: number,
  ciphertextSha256: string,
  onProgress?: (progress: number) => void,
  allowCleanRestart = true
) {
  // 100 MB plaintext plus authenticated chunk tags stays well below 120 MB.
  // Reject malformed authorization sizes before creating files or allocating
  // range work; never trust remote metadata as a storage bound.
  if (Platform.OS === "web" || !Number.isSafeInteger(encryptedSize) || encryptedSize <= 0 || encryptedSize > 120_000_000) {
    throw new Error("Resumable encrypted download authorization is invalid.");
  }
  const legacyMissingChecksum = !ciphertextSha256;
  if (!legacyMissingChecksum) {
    let expectedChecksumBytes: Uint8Array;
    try {
      expectedChecksumBytes = naclUtil.decodeBase64(ciphertextSha256);
    } catch {
      throw new Error("Encrypted download authorization has an invalid checksum.");
    }
    if (expectedChecksumBytes.byteLength !== 32) throw new Error("Encrypted download authorization has an invalid checksum.");
    expectedChecksumBytes.fill(0);
  }
  const target = new File(destination);
  const resumeMetadataUri = `${destination}.resume.json`;
  const expectedResumeMetadata = JSON.stringify({ encryptedSize, ciphertextSha256 });
  target.parentDirectory.create({ idempotent: true, intermediates: true });
  const existingResumeMetadata = await FileSystem.readAsStringAsync(resumeMetadataUri).catch(() => "");
  if (legacyMissingChecksum || existingResumeMetadata !== expectedResumeMetadata) {
    if (target.exists) target.delete();
    await FileSystem.deleteAsync(resumeMetadataUri, { idempotent: true }).catch(() => undefined);
  }
  if (!legacyMissingChecksum) await FileSystem.writeAsStringAsync(resumeMetadataUri, expectedResumeMetadata);
  if (!target.exists) target.create({ overwrite: false, intermediates: true });
  if (target.size > encryptedSize) target.create({ overwrite: true, intermediates: true });
  const nativeAssembly = FairFaresCrypto.nativeFileAssemblyAvailable;
  const digest = nativeAssembly ? null : sha256.create();
  if (!nativeAssembly && target.size > 0) {
    const existingReader = target.open();
    try {
      while (existingReader.offset !== null && existingReader.offset < target.size) {
        // Expo File handles and Noble hashing are synchronous. Keep each turn
        // bounded and yield to the native event loop so navigation/back/media
        // controls remain responsive while validating a resumed video.
        digest!.update(existingReader.readBytes(Math.min(256 * 1024, target.size - existingReader.offset)));
        if (existingReader.offset !== null && existingReader.offset < target.size) await wait(0);
      }
    } finally {
      existingReader.close();
    }
  }
  const writer = nativeAssembly ? null : target.open();
  if (writer) writer.offset = target.size;
  let assembledSize = target.size;
  const rangeBytes = 8 * 1024 * 1024;
  type DownloadedRange = { start: number; end: number; uri: string };

  async function downloadRange(start: number, end: number): Promise<DownloadedRange> {
    const partUri = `${destination}.range-${start}`;
    let result: FileSystem.FileSystemDownloadResult | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => undefined);
      try {
        result = await FileSystem.downloadAsync(downloadUrl, partUri, { headers: { Range: `bytes=${start}-${end}` } });
      } catch {
        result = undefined;
      }
      if (result?.status === 206 || (start === 0 && end + 1 === encryptedSize && result?.status === 200)) break;
      if (attempt < 2) await wait([500, 1250][attempt]);
    }
    if (!result || ![200, 206].includes(result.status)) {
      await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => undefined);
      throw new Error(`Encrypted range download failed (${result?.status || 0}).`);
    }
    if (result.status === 206) {
      const contentRange = (Object.entries(result.headers || {}).find(([name]) => name.toLowerCase() === "content-range")?.[1] || "").trim();
      if (contentRange !== `bytes ${start}-${end}/${encryptedSize}`) {
        await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => undefined);
        throw new Error("Encrypted range response did not match the requested bytes.");
      }
    }
    const part = new File(partUri);
    if (!part.exists || part.size !== end - start + 1) {
      await FileSystem.deleteAsync(partUri, { idempotent: true }).catch(() => undefined);
      throw new Error("Encrypted range download was incomplete.");
    }
    return { start, end, uri: partUri };
  }

  try {
    while (assembledSize < encryptedSize) {
      const batchStart = assembledSize;
      const ranges = Array.from({ length: 2 }, (_, index) => {
        const start = batchStart + index * rangeBytes;
        return start < encryptedSize ? { start, end: Math.min(encryptedSize - 1, start + rangeBytes - 1) } : null;
      }).filter((range): range is { start: number; end: number } => Boolean(range));
      try {
        const settled = await Promise.allSettled(ranges.map(({ start, end }) => downloadRange(start, end)));
        const failed = settled.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
        const downloaded = settled
          .filter((result): result is PromiseFulfilledResult<DownloadedRange> => result.status === "fulfilled")
          .map((result) => result.value);
        downloaded.sort((left, right) => left.start - right.start);
        for (const range of downloaded) {
          const part = new File(range.uri);
          if (nativeAssembly) {
            const result = await FairFaresCrypto.appendFile(range.uri, destination, assembledSize, part.size);
            assembledSize = Number(result.outputSize || 0);
          } else {
            const reader = part.open();
            try {
              while (reader.offset !== null && reader.offset < part.size) {
                const bytes = reader.readBytes(Math.min(256 * 1024, part.size - reader.offset));
                writer!.writeBytes(bytes);
                digest!.update(bytes);
                bytes.fill(0);
                if (reader.offset !== null && reader.offset < part.size) await wait(0);
              }
              assembledSize = writer!.offset || assembledSize;
            } finally {
              reader.close();
            }
          }
          onProgress?.(Math.max(0, Math.min(1, assembledSize / encryptedSize)));
        }
      } finally {
        await Promise.all(ranges.map(({ start }) => FileSystem.deleteAsync(`${destination}.range-${start}`, { idempotent: true }).catch(() => undefined)));
      }
    }
  } finally {
    writer?.close();
  }
  const actualChecksum = nativeAssembly
    ? (await FairFaresCrypto.sha256File(destination, encryptedSize)).sha256Base64
    : naclUtil.encodeBase64(digest!.digest());
  if (target.size !== encryptedSize || (!legacyMissingChecksum && actualChecksum !== ciphertextSha256)) {
    target.delete();
    await FileSystem.deleteAsync(resumeMetadataUri, { idempotent: true }).catch(() => undefined);
    if (!legacyMissingChecksum && allowCleanRestart) {
      onProgress?.(0);
      return downloadEncryptedAssetResumablyInternal(downloadUrl, destination, encryptedSize, ciphertextSha256, onProgress, false);
    }
    throw new Error("Encrypted download checksum verification failed.");
  }
  await FileSystem.deleteAsync(resumeMetadataUri, { idempotent: true }).catch(() => undefined);
  return target.uri;
}

export async function confirmChatAttachmentDownloaded(messageId: number, deviceId: string) {
  return request<{ ok: boolean; recorded: boolean; deleted: boolean }>("/api/chat/attachments/downloaded", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId, deviceId })
  }, { silentServerFailure: true, attempts: 2 });
}

export async function saveChatKeyBackup(encryptedPayload: string) {
  return request<{ ok: boolean }>("/api/chat/e2ee/backup", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ encryptedPayload })
  });
}

export async function getChatKeyBackup() {
  return request<{ ok: boolean; encryptedPayload: string; updatedAt: string }>("/api/chat/e2ee/backup");
}

export async function pollChatEvents(conversationId: string, afterMessageId: number, deviceId = "") {
  const query = new URLSearchParams({
    receipts: "explicit",
    conversation_id: conversationId,
    after: String(Math.max(0, Math.floor(afterMessageId || 0))),
    compact_senders: "1",
    // Keep the hold comfortably below common mobile/proxy idle thresholds.
    // A completed empty response immediately starts the next poll.
    wait: "5"
  });
  if (deviceId) query.set("device_id", deviceId);
  const payload = await request<{
    ok: boolean;
    messages: ChatMessage[];
    senders?: Record<string, { name?: string; photoUrl?: string }>;
    receipts: Array<{ id: number; deliveredAt: string; readAt: string; status: ChatMessage["status"] }>;
    typing: Array<{ userId: number; name: string }>;
    reactionUpdates: Array<{ messageId: number; reactions: Array<{ emoji: string; count: number; mine: boolean }> }>;
    deletedMessageIds?: number[];
    envelopes?: Array<{ messageId: number; senderPublicKey: string; nonce: string; ciphertext: string }>;
    cursor: number;
  }>(`/api/chat/events?${query}`, {}, {
    // Long polls are background transport. The messenger loop reconnects after
    // transient gateway/network failures, so do not create a critical mobile
    // diagnostic for a recoverable 502/503/504 or brief connection drop.
    silentNetworkFailure: true,
    silentServerFailure: true,
    attempts: 2
  });
  const senders = payload.senders || {};
  return {
    ...payload,
    messages: (payload.messages || []).map((message) => {
      const sender = senders[String(message.senderId)] || {};
      return {
        ...message,
        senderName: message.senderName || sender.name || "",
        senderPhotoUrl: message.senderPhotoUrl || sender.photoUrl || "",
      };
    }),
  };
}

export type ChatMessageInfoPerson = { id: number; name: string; photoUrl: string; readAt: string };

export async function getChatMessageInfo(messageId: number) {
  return request<{
    ok: boolean;
    messageId: number;
    sentAt: string;
    readBy: ChatMessageInfoPerson[];
    notReadBy: ChatMessageInfoPerson[];
  }>(`/api/chat/messages/info?message_id=${encodeURIComponent(String(messageId))}`);
}

export async function getCommunityUserProfile(userId: number) {
  const payload = await request<{ ok: boolean; profile: CommunityUserProfile }>(`/api/mobile/community/user?user_id=${encodeURIComponent(String(userId))}`);
  return payload.profile;
}

export type MemberRatingDetails = {
  summary: { average: number; count: number; label: string };
  breakdown: Record<string, number>;
  reviews: Array<{ score: number; comment: string; createdAt: string; context: string }>;
};

export async function getMemberRatingDetails(userId: number, offset = 0) {
  const payload = await request<{ ok: boolean } & MemberRatingDetails>(`/api/mobile/member-ratings?user_id=${encodeURIComponent(String(userId))}&offset=${offset}`);
  return { summary: payload.summary, breakdown: payload.breakdown, reviews: payload.reviews };
}

export async function updateChatTyping(conversationId: string, active: boolean) {
  return request<{ ok: boolean; active: boolean }>("/api/chat/typing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, active })
  });
}

export async function startChatForPost(postId: string, message: string) {
  return request<{ ok: boolean; conversation: ChatConversation; message: ChatMessage | null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ post_id: postId, message, client_message_id: `${Date.now()}-${Math.random().toString(36).slice(2)}` })
  });
}

export async function openChatForPost(postId: string) {
  return request<{ ok: boolean; conversation: ChatConversation; message: null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ post_id: postId, open_only: "1" })
  });
}

export async function startChatForRide(rideId: string, message: string) {
  return request<{ ok: boolean; conversation: ChatConversation; message: ChatMessage | null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ ride_id: rideId, message, client_message_id: `${Date.now()}-${Math.random().toString(36).slice(2)}` })
  });
}

export async function openChatForRide(rideId: string) {
  return request<{ ok: boolean; conversation: ChatConversation; message: null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ ride_id: rideId, open_only: "1" })
  });
}

export async function openCommunityChat(communityId: string) {
  return request<{ ok: boolean; conversation: ChatConversation; message: ChatMessage | null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId })
  });
}

export async function sendChatRichMessage(conversationId: string, type: "POLL" | "EVENT" | "CONTACT", metadata: Record<string, unknown>) {
  const result = await request<{ ok: boolean; message: ChatMessage }>("/api/chat/rich-messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, type, metadata, clientMessageId: `${Date.now()}-${Math.random().toString(36).slice(2)}` })
  });
  void trackProductEvent("message_sent", { source: `chitthi_${type.toLowerCase()}` });
  return result;
}

export async function voteChatPoll(messageId: number, optionIndex: number) {
  return request<{ ok: boolean; message: ChatMessage }>("/api/chat/polls/vote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId, optionIndex })
  });
}

export async function editChatMessage(conversationId: string, messageId: number, envelopes: Array<Record<string, unknown>>) {
  return request<{ ok: boolean; message: ChatMessage }>("/api/chat/messages/edit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, messageId, envelopes })
  });
}

export async function deleteChatMessage(conversationId: string, messageId: number) {
  return request<{ ok: boolean; messageId: number }>("/api/chat/messages/delete", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ conversation_id: conversationId, message_id: String(messageId) })
  });
}

export type ChatReportReason = "SPAM_SCAM" | "HARASSMENT" | "HATE_OR_VULGAR_LANGUAGE" | "THREATS_OR_VIOLENCE" | "THEFT_OR_PROPERTY_DAMAGE" | "IMPERSONATION" | "PRIVACY" | "OTHER";

export async function reportChatMessage(input: {
  conversationId: string;
  messageId?: number;
  reportedUserId?: number;
  reason: ChatReportReason;
  details: string;
}) {
  return request<{ ok: boolean; reportId: number; priority: "NORMAL" | "HIGH"; message: string }>("/api/chat/messages/report", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      conversation_id: input.conversationId,
      message_id: String(input.messageId || ""),
      reported_user_id: String(input.reportedUserId || ""),
      reason: input.reason,
      details: input.details
    })
  });
}

export async function acknowledgeChatMessages(conversationId: string, messageIds: number[], state: "delivered" | "read") {
  return request<{ ok: boolean }>("/api/chat/receipts", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, messageIds, state })
  });
}

export async function markChatRead(conversationId: string, lastMessageId = "") {
  return request<{ ok: boolean }>("/api/chat/read", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ conversation_id: conversationId, last_message_id: lastMessageId })
  });
}

export async function muteChatConversation(conversationId: string, muted: boolean) {
  return request<{ ok: boolean; muted: boolean }>("/api/chat/mute", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ conversation_id: conversationId, muted: muted ? "1" : "0" })
  });
}

export async function blockChatUser(conversationId: string, targetUserId: number, blocked: boolean) {
  return request<{ ok: boolean; blocked: boolean; targetUserId: number }>("/api/chat/block", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ conversation_id: conversationId, target_user_id: targetUserId ? String(targetUserId) : "", blocked: blocked ? "1" : "0" })
  });
}

export async function createChatCommunity(name: string, kind: "GROUP" | "COMMUNITY", description: string, area: string, photo = "") {
  return request<{ ok: boolean; community: Community }>("/api/chat/communities", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ name, kind, description, area, photo })
  });
}

export async function updateChatGroupPhoto(communityId: string, photo: string) {
  return request<{ ok: boolean; community: Community }>("/api/chat/groups/photo", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, photo })
  });
}

export async function updateChatGroupDetails(communityId: string, name: string, description: string, area: string) {
  return request<{ ok: boolean; community: Community }>("/api/chat/groups/details", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, name, description, area })
  });
}

export async function joinChatCommunity(communityId: string, suggestionCity = "", suggestionPurpose = "") {
  const result = await request<{ ok: boolean; community: Community }>("/api/chat/communities/join", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, suggestion_city: suggestionCity, suggestion_purpose: suggestionPurpose })
  });
  // Do not attach a community name, city, or member data to product analytics.
  // The event only records that a member completed a Chitthi community join.
  void trackProductEvent("chitthi_community_joined", { source: "community_join" });
  return result;
}

export async function createChatGroupInvite(communityId: string) {
  return request<{ ok: boolean; inviteUrl: string; expiresInDays: number }>("/api/chat/groups/invites", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, expires_days: "7" })
  }, { attempts: 2 });
}

function groupInviteToken(value: string) {
  const raw = value.trim();
  try {
    const parsed = new URL(raw);
    const fromQuery = parsed.searchParams.get("group_invite") || parsed.searchParams.get("token");
    if (fromQuery) return fromQuery;
    const match = parsed.pathname.match(/\/(?:chitthi|fchat)\/invite\/([^/]+)/i);
    if (match?.[1]) return decodeURIComponent(match[1]);
  } catch {
    // A raw invitation token is also accepted.
  }
  return raw;
}

export async function joinChatGroupInvite(value: string) {
  const token = groupInviteToken(value);
  return request<{ ok: boolean; community: Community }>("/api/chat/groups/join-invite", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formBody({ token })
  });
}

export async function previewChatGroupInvite(value: string) {
  let communityId = "";
  try {
    communityId = new URL(value.trim()).searchParams.get("community_id") || "";
  } catch {
    // Raw invitation tokens and custom-scheme values continue below.
  }
  const token = groupInviteToken(value);
  const query = communityId
    ? `community_id=${encodeURIComponent(communityId)}`
    : `token=${encodeURIComponent(token)}`;
  return request<{ ok: boolean; group: { id: string; name: string; description: string; area: string; photoUrl: string; memberCount: number; alreadyMember: boolean } }>(
    `/api/chat/groups/invite-preview?${query}`
  );
}

export async function getChatGroupMembers(communityId: string) {
  return request<{ ok: boolean; members: ChatGroupMember[] }>(`/api/chat/groups/members?community_id=${encodeURIComponent(communityId)}`);
}

export async function updateChatGroupMemberRole(communityId: string, targetUserId: number, role: "ADMIN" | "MEMBER") {
  return request<{ ok: boolean }>("/api/chat/groups/members/role", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, target_user_id: String(targetUserId), role })
  });
}

export async function addChatGroupMember(communityId: string, targetUserId: number) {
  return request<{ ok: boolean }>("/api/chat/groups/members/add", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, target_user_id: String(targetUserId) })
  });
}

export async function removeChatGroupMember(communityId: string, targetUserId: number) {
  return request<{ ok: boolean }>("/api/chat/groups/members/remove", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, target_user_id: String(targetUserId) })
  });
}

export async function transferChatGroupOwnership(communityId: string, targetUserId: number) {
  return request<{ ok: boolean }>("/api/chat/groups/ownership/transfer", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ community_id: communityId, target_user_id: String(targetUserId) })
  });
}

export async function leaveChatGroup(communityId: string) {
  return request<{ ok: boolean }>("/api/chat/groups/leave", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formBody({ community_id: communityId })
  });
}

export async function findChatPersonByPhone(phone: string) {
  return request<{ ok: boolean; person: { id: number; name: string } }>(`/api/chat/people/by-phone?phone=${encodeURIComponent(phone)}`);
}

export type FairFaresContact = {
  id: number;
  name: string;
  photoUrl: string;
  companyName?: string;
  housingIntent?: "HAVE_PLACE" | "NEED_PLACE" | "NEED_ROOMMATE" | "";
  city: string;
  latitude: number;
  longitude: number;
};

export type PeopleSearchResult = {
  id: number;
  name: string;
  photoUrl: string;
  context: string;
  connectionState: "NONE" | "OUTGOING_PENDING" | "INCOMING_PENDING" | "CONNECTED";
};

export async function findChatPeopleByContactHashes(phoneHashes: string[]) {
  return request<{ ok: boolean; people: Array<FairFaresContact & { phoneHash: string }> }>("/api/chat/people/by-contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneHashes })
  }, { attempts: 3 });
}

export async function getPeopleContactPool() {
  const payload = await request<{ ok: boolean; people: FairFaresContact[] }>("/api/mobile/people/contact-pool");
  return payload.people || [];
}

export async function openChatWithPerson(targetUserId: number) {
  return request<{ ok: boolean; conversation: ChatConversation; message?: ChatMessage | null }>("/api/chat/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ target_user_id: String(targetUserId), open_only: "1" })
  });
}

export async function openIssuesAndSuggestionsChat() {
  return request<{ ok: boolean; conversation: ChatConversation }>("/api/chat/feedback-conversation", {
    method: "POST"
  });
}

export async function mobileLogin(identifier: string, password: string) {
  const payload = await request<{ ok: boolean; token: string; user: BootstrapPayload["user"] }>(
    "/api/mobile/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password })
    }
  );
  await setAuthToken(payload.token);
  return payload;
}

export type MobileSocialAuthPayload = {
  ok: boolean;
  token?: string;
  user?: BootstrapPayload["user"];
  phoneRequired?: boolean;
  consentOnly?: boolean;
  continuationToken?: string;
  accountCreated?: boolean;
};

export async function mobileSocialLogin(provider: "google" | "apple", identityToken: string, name = "", consentAccepted = false) {
  if (!communityGuestToken) communityGuestToken = await guestStorageGet(COMMUNITY_GUEST_TOKEN_KEY);
  const payload = await request<MobileSocialAuthPayload>("/api/mobile/auth/oauth", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
    body: JSON.stringify({ provider, identityToken, name, consentAccepted, consentUiPresented: true, supportsConsentOnly: true })
  });
  if (payload.token) await setAuthToken(payload.token);
  return payload;
}

export async function completeSocialPhone(continuationToken: string, phone: string, countryCode: string, consentAccepted: boolean, consentOnly = false) {
  const payload = await request<{ ok: boolean; token: string; user: BootstrapPayload["user"] }>("/api/mobile/auth/phone/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ continuationToken, ...(consentOnly ? { consentOnly } : { phone, countryCode }), consentAccepted, consentUiPresented: true })
  });
  await setAuthToken(payload.token);
  return payload;
}

export async function mobileSignup(name: string, email: string, phone: string, password: string, countryCode = "", consentAccepted = false, relocationCompany = "") {
  if (!communityGuestToken) communityGuestToken = await guestStorageGet(COMMUNITY_GUEST_TOKEN_KEY);
  const payload = await request<{ ok: boolean; activationRequired: boolean; message: string; activationLink?: string; token?: string; user?: BootstrapPayload["user"] }>(
    "/api/mobile/signup",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(communityGuestToken ? { "X-FairFares-Guest-Token": communityGuestToken } : {}) },
      body: JSON.stringify({ name, email, phone, countryCode, password, consentAccepted, relocationCompany })
    }
  );
  if (payload.token) {
    await setAuthToken(payload.token);
  }
  return payload;
}

export type MobileHousingPostInput = {
  housingLocation?: CommunityPostInput["housingLocation"];
  listingId?: string;
  postMode: "HAVE_PLACE" | "NEED_PLACE";
  category: string;
  title: string;
  description: string;
  city: string;
  streetAddress: string;
  zipCode: string;
  area: string;
  primaryNeighborhood: string;
  apartmentName: string;
  workSchoolLocation: string;
  radiusMiles: string;
  moveInDate: string;
  rentMin: string;
  rentMax: string;
  rentPeriod: string;
  accommodates: string;
  roommateCount: string;
  aboutYou: string;
  bathroomType: string;
  genderPreference: string;
  commutePreference: string;
  leaseTerm: string;
  deposit: string;
  daysAvailable: string;
  vegetarianPreference: string;
  smokingPolicy: string;
  petFriendly: string;
  amenities: string;
  furnished: boolean;
  privateBath: boolean;
  parking: boolean;
  utilitiesIncluded: boolean;
  socialFacebook: string;
  socialX: string;
  socialInstagram: string;
  socialYoutube: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  roommateIntent?: boolean;
  images?: string[];
};

export async function createMobileHousingPost(input: MobileHousingPostInput) {
  return request<{ ok: boolean; post: HousingPost; user?: NonNullable<BootstrapPayload["user"]> }>("/api/mobile/housing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
}

export async function completeHousingConnection(postId: string) {
  const result = await request<{ ok: boolean; status: string; message: string }>("/api/mobile/housing/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postId })
  });
  void trackProductEvent("housing_connection_confirmed", { source: "housing_activity" });
  return result;
}

export async function mobileLogout() {
  try {
    await request<{ ok: boolean }>("/api/mobile/logout", { method: "POST" });
  } catch {
    // Local logout should still clear the device session if the network is down.
  } finally {
    await setAuthToken("");
  }
}

export type MobileProfileInput = {
  confirmCurrentCity?: boolean;
  name?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  chatPhoneDiscoverable?: boolean;
  peopleDiscoverable?: boolean;
  peopleMatchMutuals?: boolean;
  peopleMatchGroups?: boolean;
  shareMutualConnectionCount?: boolean;
  localCity?: string;
  relocationCity?: string;
  relocationMonth?: string;
  relocationCompany?: string;
  relocationReason?: "NEW_JOB" | "SCHOOL_COLLEGE" | "FAMILY" | "OTHER" | "";
  relocationDiscoverable?: boolean;
  localConnectionDiscoverable?: boolean;
  profilePhoto?: string;
  currentPassword?: string;
};

export async function updateMobileProfile(input: MobileProfileInput) {
  return request<{ ok: boolean; user: BootstrapPayload["user"]; message: string; activationRequired?: boolean; activationLink?: string }>("/api/mobile/profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
}

export type RelocationSuggestion = {
  id: number;
  name: string;
  photoUrl: string;
  relationship: "LOCAL" | "SAME_DESTINATION" | "INCOMING";
  reason: string;
  month: string;
  ratingSummary: { average: number; count: number; label: string };
};

export type PeopleSuggestion = {
  id: number;
  name: string;
  photoUrl: string;
  companyName?: string;
  reason: string;
  ratingSummary: { average: number; count: number; label: string };
  city: string;
  latitude: number;
  longitude: number;
  housingIntent?: "HAVE_PLACE" | "NEED_PLACE" | "NEED_ROOMMATE" | "";
  mutualCount?: number;
  sharedCount?: number;
  leadKind?: "WORK" | "SCHOOL";
};

export type PeopleMapCityPool = {
  nextOffset?: number | null;
  city: string;
  latitude: number;
  longitude: number;
  total: number;
  companyMatches: number;
  people: Array<{
    id: number;
    isViewer?: boolean;
    name: string;
    photoUrl: string;
    city: string;
    latitude: number;
    longitude: number;
    companyMatch: boolean;
    companyName?: string;
    moving?: boolean;
    fromCity?: string;
    housingIntent?: "HAVE_PLACE" | "NEED_PLACE" | "NEED_ROOMMATE" | "";
    housingBudget?: number;
  }>;
};

export async function getRelocationSuggestions() {
  const payload = await request<{ ok: boolean; suggestions: RelocationSuggestion[] }>("/api/mobile/relocation/suggestions");
  return payload.suggestions || [];
}

export async function getPeopleSuggestions() {
  const payload = await request<{ ok: boolean; suggestions: PeopleSuggestion[] }>("/api/mobile/people/suggestions");
  return payload.suggestions || [];
}

export async function getReferralLeadSuggestions() {
  const payload = await request<{ ok: boolean; suggestions: PeopleSuggestion[] }>("/api/mobile/people/referral-leads");
  return payload.suggestions || [];
}

export async function getPeopleConnections() {
  const payload = await request<{ ok: boolean; people: FairFaresContact[] }>("/api/mobile/people/connections");
  return payload.people || [];
}

export async function searchPeople(query: string) {
  const payload = await request<{ ok: boolean; people: PeopleSearchResult[] }>(`/api/mobile/people/search?q=${encodeURIComponent(query.trim())}`);
  return payload.people || [];
}

export async function getPeopleMapCityPool(city: string, company = "", offset = 0) {
  const params = new URLSearchParams({ city, offset: String(offset) });
  if (company.trim()) params.set("company", company.trim());
  const payload = await request<{ ok: boolean; area: PeopleMapCityPool }>(`/api/mobile/people/map?${params.toString()}`);
  const area = payload.area;
  if (!payload.ok || !area || !Array.isArray(area.people)) {
    throw new Error("City results are unavailable. Please try again.");
  }
  const isCompanyOnlySearch = !city.trim() && Boolean(company.trim());
  if (!isCompanyOnlySearch && (!Number.isFinite(area.latitude) || !Number.isFinite(area.longitude)
      || Math.abs(area.latitude) > 90 || Math.abs(area.longitude) > 180
      || (area.latitude === 0 && area.longitude === 0))) {
    throw new Error("City not found. Choose a city and state from the suggestions.");
  }
  return area;
}

export async function getPeopleMapOverview() {
  const payload = await request<{ ok: boolean; area: PeopleMapCityPool }>("/api/mobile/people/map?overview=1");
  const area = payload.area;
  if (!payload.ok || !area || !Array.isArray(area.people)) {
    throw new Error("People map results are unavailable. Please try again.");
  }
  return area;
}

export async function getPeopleMapAffiliationOptions(query: string, city = "") {
  const params = new URLSearchParams({ q: query.trim() });
  if (city.trim()) params.set("city", city.trim());
  const payload = await request<{ ok: boolean; options: string[] }>(`/api/mobile/people/map-affiliations?${params.toString()}`);
  return payload.options || [];
}

export async function hidePeopleSuggestion(suggestedUserId: number) {
  return request<{ ok: boolean }>("/api/mobile/people/suggestions/hide", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ suggestedUserId }),
  });
}

export async function updateMemberConnection(targetUserId: number, action: "request" | "accept" | "decline" | "remove" | "block") {
  return request<{ ok: boolean; connectionState: "NONE" | "OUTGOING_PENDING" | "INCOMING_PENDING" | "CONNECTED" | "BLOCKED"; error?: string }>("/api/mobile/connections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetUserId, action }),
  });
}

export async function updateDiceBearAvatar(input: { seed: string; backgroundColor?: string }) {
  return request<{ ok: boolean; user: BootstrapPayload["user"]; error?: string }>("/api/mobile/profile/avatar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
}

export async function acceptCurrentPolicies() {
  return request<{ ok: boolean; user: BootstrapPayload["user"] }>("/api/mobile/profile/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ consentAccepted: true })
  });
}

export async function decideRepeatRides(requestGroup: string, rideIds: string[], action: "ACCEPT" | "DECLINE" | "CANCELLED" | "RIDER_CANCELLED") {
  return request<{updated: string[]; failed: string[]}>("/api/mobile/rides/dispatch", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({ requestGroup, rideIds, action })
  });
}
