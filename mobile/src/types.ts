export type HousingPost = {
  localityMatch?: "exact" | "nearby";
  id: string;
  title: string;
  description: string;
  mode: string;
  modeLabel: string;
  category: string;
  categoryLabel: string;
  location: string;
  addressLabel?: string;
  country?: string;
  area: string;
  photoUrl?: string;
  workLocation: string;
  moveIn: string;
  rent: string;
  rentValue: number;
  currencyCode?: string;
  currencySymbol?: string;
  radiusMiles: number;
  distanceMiles: number | null;
  lat: number;
  lng: number;
  locationApproximate?: boolean;
  imageUrl: string;
  images: string[];
  posterName?: string;
  posterUserId?: number;
  ratingSummary?: UserRatingSummary;
  daysLeft: number;
  expiryLabel: string;
  roommateIntent: boolean;
  genderPreference: string;
  leaseTerm: string;
  bathroomType: string;
  accommodates: number;
  roommateCount: number;
  amenities: string[];
  city?: string;
  streetAddress?: string;
  zipCode?: string;
  primaryNeighborhood?: string;
  apartmentName?: string;
  rentMin?: number;
  rentMax?: number;
  rentPeriod?: string;
  aboutYou?: string;
  commutePreference?: string;
  deposit?: number;
  daysAvailable?: string;
  vegetarianPreference?: string;
  smokingPolicy?: string;
  petFriendly?: string;
  furnished?: boolean;
  privateBath?: boolean;
  parking?: boolean;
  utilitiesIncluded?: boolean;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  socialFacebook?: string;
  socialX?: string;
  socialInstagram?: string;
  socialYoutube?: string;
  bathroomTypeValue?: string;
  genderPreferenceValue?: string;
  leaseTermValue?: string;
  /** A lightweight public Ask offer rendered inside Housing discovery. */
  sourceKind?: "ASK_COMMUNITY";
  sourceId?: string;
  sample?: boolean;
};

export type FairFaresUser = {
  id: number;
  name: string;
  email: string;
  emailIsApplePrivateRelay?: boolean;
  phone: string;
  dateOfBirth?: string;
  role: string;
  isAdmin: boolean;
  isStaff?: boolean;
  isVerified: boolean;
  phonePending?: boolean;
  consentPending?: boolean;
  promotionalNotificationsEnabled?: boolean;
  profilePhotoUrl?: string;
  avatarMode?: "PHOTO" | "DICEBEAR";
  avatarSeed?: string;
  avatarStyle?: string;
  /** Lets this member appear only in phone-contact discovery. */
  chatPhoneDiscoverable?: boolean;
  peopleDiscoverable?: boolean;
  peopleMatchMutuals?: boolean;
  peopleMatchGroups?: boolean;
  shareMutualConnectionCount?: boolean;
  /** Current city is confirmed from foreground device-location observations. */
  localCity?: string;
  /** Optional city the member plans to move to. */
  relocationCity?: string;
  relocationMonth?: string;
  relocationCompany?: string;
  relocationReason?: "NEW_JOB" | "SCHOOL_COLLEGE" | "FAMILY" | "OTHER" | "";
  relocationDiscoverable?: boolean;
  localConnectionDiscoverable?: boolean;
};

export type StaffPickupBooking = {
  id: number;
  bookingId: string;
  customerName: string;
  customerEmail: string;
  carName: string;
  pickupDate: string;
  pickupTime: string;
  pickupLocation: string;
  returnLocation?: string;
  returnDate?: string;
  returnTime?: string;
  bookingStatus: "CONFIRMED" | "PICKUP_SUBMITTED" | "PICKED_UP" | "RETURN_SUBMITTED" | "RETURNED";
  paymentStatus: "HOLD_PAID" | "PAID";
  depositStatus: string;
  depositAmount: number;
  returnReviewStatus?: string;
  actualReturnLocation?: string;
  returnConditionStatus?: string;
  returnKeysConfirmed?: string;
  returnCleanlinessStatus?: string;
  returnSmokingStatus?: string;
  returnIssueTypes?: string[];
  returnIssueNotes?: string;
  returnDamagePhotoCount?: number;
  offlineReturnEligible?: boolean;
  canReconcileOfflineReturn?: boolean;
  canRetryDepositRelease?: boolean;
  identityStatus?: string;
  identityTitle?: string;
  identityMessage?: string;
  pickupEvidenceComplete?: boolean;
  pickupAcceptanceStatus?: "NOT_REQUESTED" | "PENDING" | "ACCEPTED";
  pickupLicenseCaptured?: boolean;
  pickupExistingDamageStatus?: string;
  pickupExistingDamageNotes?: string;
  pickupExistingDamagePhotoCount?: number;
  returnEvidenceComplete?: boolean;
};

export type ChatConversation = {
  id: string;
  communityId?: string;
  postId?: string;
  rideId?: string;
  kind?: "DIRECT" | "GROUP" | "HOST_GUEST" | "BOOKING" | "SUPPORT" | "RIDE";
  status?: string;
  subject: string;
  postTitle?: string;
  postCategory?: string;
  rideTitle?: string;
  rideType?: string;
  rideRoute?: string;
  otherName: string;
  otherUserId?: number;
  otherIsGuest?: boolean;
  otherPhone?: string;
  rideContactOnly?: boolean;
  otherPhotoUrl?: string;
  otherRatingSummary?: UserRatingSummary;
  canRateOtherUser?: boolean;
  otherOnline?: boolean;
  otherLastSeenAt?: string;
  lastMessageId?: number;
  historyStartMessageId?: number;
  lastMessage: string;
  lastMessageAt: string;
  mutedAt?: string;
  blockedAt?: string;
  unread: number;
};

export type UserRatingSummary = {
  average: number;
  count: number;
  label: string;
};

export type ChatMessage = {
  id: number;
  senderId: number;
  senderName: string;
  senderPhotoUrl?: string;
  mine: boolean;
  type: string;
  text: string;
  attachmentUrl: string;
  metadata?: {
    fileName?: string;
    mimeType?: string;
    size?: number;
    question?: string;
    options?: string[];
    voteCounts?: number[];
    selectedOption?: number;
    selectedOptions?: number[];
    allowMultiple?: boolean;
    anonymous?: boolean;
    closed?: boolean;
    totalVotes?: number;
    title?: string;
    date?: string;
    time?: string;
    location?: string;
    name?: string;
    phone?: string;
    email?: string;
    encrypted?: boolean;
    forwarded?: boolean;
    uploading?: boolean;
    outboxId?: string;
    outboxState?: string;
    kind?: "IMAGE" | "VIDEO" | "FILE";
    decryptedDataUrl?: string;
    thumbnailDataUrl?: string;
    imageWidth?: number;
    imageHeight?: number;
    encryptedKeyPayload?: string;
    encryptedRecipientDeviceId?: string;
    caption?: string;
    mediaGroupId?: string;
    mediaGroupIndex?: number;
    mediaGroupCount?: number;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    expiresAt?: string;
    live?: boolean;
    stopped?: boolean;
    locating?: boolean;
    mediaExpired?: boolean;
    expiredAt?: string;
    deletedFromStorage?: boolean;
    privateReply?: {
      senderName: string;
      text: string;
      messageType: string;
      groupName: string;
    };
    retentionDays?: number;
  };
  contextType?: "HOUSING" | "CARPOOL" | string;
  contextId?: string;
  contextTitle?: string;
  contextSubtitle?: string;
  contextOwnerUserId?: number;
  contextOwnerName?: string;
  replyToMessageId?: number;
  reactions?: Array<{ emoji: string; count: number; mine: boolean }>;
  createdAt: string;
  deliveredAt: string;
  readAt: string;
  editedAt: string;
  deletedAt: string;
  canEdit: boolean;
  canDelete?: boolean;
  status: "pending" | "relayed" | "failed" | "sent" | "delivered" | "seen" | "";
  localClientMessageId?: string;
};

export type Community = {
  id: string;
  kind: "GROUP" | "COMMUNITY";
  name: string;
  description: string;
  area: string;
  photoUrl?: string;
  memberCount: number;
  joined: boolean;
  joinUrl?: string;
  visibility: "PUBLIC" | "PRIVATE";
  memberRole: "OWNER" | "ADMIN" | "MEMBER" | "";
  canManageMembers: boolean;
  virtual?: boolean;
  suggestionCity?: string;
  suggestionPurpose?: "HOUSING" | "RIDES" | "COMMUNITY" | "";
};

export type CommunityAuthor = {
  id: number;
  name: string;
  photoUrl: string;
  isGuest?: boolean;
  ratingSummary?: UserRatingSummary;
};

export type CommunityUserProfile = {
  id: number;
  name: string;
  photoUrl: string;
  companyOrSchool?: string;
  affiliationType?: "WORK" | "SCHOOL";
  isGuest?: boolean;
  ratingSummary?: UserRatingSummary;
  connectionState?: "NONE" | "OUTGOING_PENDING" | "INCOMING_PENDING" | "CONNECTED" | "BLOCKED";
  listings: HousingPost[];
};

export type CommunityAnswer = {
  id: string;
  body: string;
  parentAnswerId: string;
  replyToMessageId?: number;
  author: CommunityAuthor;
  reactionCount: number;
  reactionCounts?: Record<string, number>;
  viewerReaction: string;
  accepted: boolean;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CommunityPost = {
  id: string;
  type: "QUESTION" | "UPDATE" | "RECOMMENDATION" | "REQUEST";
  title: string;
  body: string;
  category: "GENERAL" | "NEED_ROOMMATE" | "NEED_PLACE" | "HAVE_PLACE" | "CARPOOL_RIDE" | "HOUSING" | "RIDES" | "LOCAL" | "STUDENT" | "SERVICES" | "SAFETY";
  city: string;
  area: string;
  linkUrl: string;
  images: string[];
  media: Array<{ url: string; type: "IMAGE" | "VIDEO" }>;
  status: "PUBLISHED" | "LOCKED";
  /** A video post is visible only to its author until R2 has verified its media. */
  uploadState?: "READY" | "UPLOADING";
  fulfillmentStatus: "OPEN" | "RESOLVED" | "FOUND" | "FILLED" | "ARRANGED";
  expiresAt: string;
  details: Record<string, string>;
  author: CommunityAuthor;
  community: { id: string; name: string; visibility: "PUBLIC" | "PRIVATE" } | null;
  answerCount: number;
  latestAnswer?: Pick<CommunityAnswer, "id" | "body" | "author" | "createdAt"> | null;
  reactionCount: number;
  reactionCounts?: Record<string, number>;
  viewerReaction: string;
  reacted: boolean;
  saved: boolean;
  acceptedAnswerId: string;
  canEdit: boolean;
  canAnswer: boolean;
  createdAt: string;
  updatedAt: string;
  sourceKind?: "HOUSING" | "";
  sourceId?: string;
  answers?: CommunityAnswer[];
  guestConversationId?: string;
  guestMessages?: CommunityAnswer[];
};

export type ChatGroupMember = {
  id: number;
  name: string;
  photoUrl: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  joinedAt: string;
  isCurrentUser: boolean;
};

export type ServiceItem = {
  title: string;
  body: string;
  icon: string;
  sort_order?: number;
};

export type RideType = "SCHEDULED_REQUEST" | "GENERAL_REQUEST" | "CARPOOL_REQUEST" | "CARPOOL_OFFER";

export type RepeatDate = { id: string; date: string; availableSeats: number; bookingClosed: boolean };
export type RidePost = {
  requestGroup?: string | null;
  repeatDates?: RepeatDate[];
  pickupAt?: string | null;
  id: string;
  type: RideType;
  typeLabel: string;
  role: "RIDER" | "DRIVER";
  ownerUserId?: number;
  ownerName?: string;
  ownerPhotoUrl?: string;
  driverVerified?: boolean;
  driverVerificationStatus?: "NONE" | "PENDING" | "VERIFIED" | "REJECTED";
  ownerRatingSummary?: UserRatingSummary;
  title: string;
  origin: string;
  privatePoints?: number;
  originLat?: number | null;
  originLng?: number | null;
  destination: string;
  destinationLat?: number | null;
  destinationLng?: number | null;
  city: string;
  currencyCode?: string;
  currencySymbol?: string;
  pickupDate: string;
  pickupTime: string;
  canReportDriverNoShow?: boolean;
  driverNoShowAt?: string;
  canReportRiderNoShow?: boolean;
  riderNoShowAt?: string;
  /** Latest route-based ETA for this rider's fixed pickup. */
  pickupEtaAt?: string | null;
  startDate: string;
  endDate: string;
  daysOfWeek: string[];
  seats: number;
  availableSeats?: number;
  bookingClosed?: boolean;
  luggage: string;
  accessibility: string;
  maxDetourMinutes: number;
  maxPickupDistanceMiles: number;
  departureFlexMinutes: number;
  contributionPerSeat: number;
  approvalRequired: boolean;
  vehicleMakeModel?: string;
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleColor?: string;
  licensePlate?: string;
  licenseState?: string;
  preferences: string;
  notes: string;
  status: string;
  statusLabel?: string;
  isExpired?: boolean;
  distanceMiles: number | null;
  pickupDistanceMiles?: number | null;
  dropoffDistanceMiles?: number | null;
  routeDeviationMiles?: number | null;
  routeDeviationMinutes?: number | null;
  routeDeviationSource?: string | null;
  matchScore: number;
  createdAt: string;
  activityRole?: "MINE" | "DRIVER_NOTIFICATION";
  reviewViewerId?: number;
  dispatchStatus?: string;
  /** Operational stop: pickup, onboard, or a fixed rider drop-off. */
  dispatchPhase?: "PICKUP" | "ONBOARD" | "DROPOFF" | string;
  itineraryPickup?: number | null;
  itineraryDropoff?: number;
  dispatchStopOrder?: number;
  /** Persisted destination position in the driver's multi-stop itinerary. */
  dispatchDropoffOrder?: number;
  stopsBefore?: number;
  mixedStops?: boolean;
  pickingUp?: boolean;
  /** Present only on the final completed drop-off response. */
  tripCompleted?: boolean;
  tripPassengerCount?: number;
  /** Agreed rider contributions; FairFares does not process this payment. */
  tripExpectedContribution?: number;
  dispatchNotifiedCount?: number;
  dispatchNearestRadius?: number;
  dispatchNotifiedAt?: string;
  dispatchRespondedAt?: string;
  dispatchCancellationReason?: string;
  dispatchCancelledByUserId?: number;
  acceptedDriverName?: string;
  acceptedDriverRideId?: string;
  pendingOfferIds?: string[];
  acceptedVehicleMakeModel?: string;
  acceptedVehicleColor?: string;
  acceptedVehicleNumber?: string;
  acceptedVehiclePlate?: string;
  acceptedVehicleState?: string;
  matchedRideId?: string;
  matchedRouteTitle?: string;
  matchedRouteOrigin?: string;
  matchedRouteDestination?: string;
  matchedRouteOriginLat?: number | null;
  matchedRouteOriginLng?: number | null;
  matchedRouteDestinationLat?: number | null;
  matchedRouteDestinationLng?: number | null;
  matchedContributionPerSeat?: number;
  pickupPin?: string;
  myRating?: number;
  driverTrust?: { completedRides: number; cancelledRides: number; missedPickups?: number; labels: string[] };
  riderTrust?: { completedRides: number; cancelledRides: number; missedPickups?: number; labels: string[] };
};

export type RideDispatchSummary = {
  notifiedCount: number;
  nearestRadius: number;
  instantAccepted?: boolean;
  alreadyRequested?: boolean;
  matchedRequestCount?: number;
  radiusBuckets: Array<{
    radiusMiles: number;
    notifiedCount: number;
  }>;
};

export type RideDriverProfile = {
  exists: boolean;
  vehicleMakeModel?: string;
  vehicleYear?: string;
  vehicleColor?: string;
  licensePlate?: string;
  licenseState?: string;
  insuranceProvider?: string;
  insurancePolicyLast4?: string;
  serviceTypes: RideType[];
  availabilityDays: string[];
  availabilityStartTime?: string;
  availabilityEndTime?: string;
  seatCount?: number;
  luggageSpace?: string;
  maxDetourMinutes?: number;
  maxPickupDistanceMiles?: number;
  reviewStatus: string;
  reviewNotes?: string;
  readyForOffers: boolean;
  missing: string[];
  updatedAt?: string;
};

export type RideInput = {
  rideType: RideType;
  city: string;
  origin: string;
  privatePoints?: number;
  originLat?: number | null;
  originLng?: number | null;
  destination: string;
  destinationLat?: number | null;
  destinationLng?: number | null;
  pickupDate: string;
  pickupTime: string;
  startDate: string;
  endDate: string;
  daysOfWeek: string[];
  seats: string;
  luggage: string;
  accessibility: string;
  maxDetourMinutes: string;
  maxPickupDistanceMiles: string;
  departureFlexMinutes: string;
  contributionPerSeat: string;
  approvalRequired: boolean;
  roundTrip?: boolean;
  returnDate?: string;
  returnTime?: string;
  recurrenceDates?: string[];
  vehicleMakeModel?: string;
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleColor?: string;
  licensePlate?: string;
  licenseState?: string;
  preferences: string;
  notes: string;
  /** Present only when a rider books one chosen driver offer. */
  selectedDriverOfferId?: string;
  repeatOfferIds?: string[];
  /** A negotiated offer must remain a driver-review request, even when the
   * driver normally accepts ordinary bookings instantly. */
  isNegotiation?: boolean;
};

export type Car = {
  id: number;
  name: string;
  brand: string;
  model: string;
  year: number | string;
  category: string;
  type: string;
  fuel_type: string;
  seats: number | string;
  bags: number | string;
  doors: number | string;
  transmission: string;
  daily_price: number | string;
  badge: string;
  features: string;
  location: string;
  image_url: string;
  booked_until_date: string;
  booked_until_time: string;
  listing_source?: string;
  review_status?: string;
  available_from_date?: string;
  available_to_date?: string;
};

export type RentalCarListingInput = {
  name?: string;
  brand?: string;
  model?: string;
  year?: string;
  category?: string;
  type?: string;
  fuelType?: string;
  seats?: string;
  bags?: string;
  doors?: string;
  transmission?: string;
  dailyPrice: string;
  color?: string;
  location: string;
  licensePlate?: string;
  availableFrom?: string;
  availableTo?: string;
  features?: string;
  notes?: string;
};

export type RentalBooking = {
  id: string;
  carId: number;
  carName: string;
  category: string;
  pickupLocation: string;
  pickupDate: string;
  pickupTime: string;
  returnLocation: string;
  returnDate: string;
  returnTime: string;
  days: number;
  dailyPrice: number;
  total: number;
  holdAmount: number;
  dueAtPickup: number;
  savings: number;
  status: string;
  paymentStatus: string;
  depositStatus?: string;
  depositAmount?: number;
  holdRemainingSeconds: number;
};

export type RentalServiceBooking = RentalBooking & {
  statusLabel: string;
  paymentLabel: string;
  depositLabel?: string;
  totalLabel: string;
  dueNowLabel: string;
  dueAtPickupLabel: string;
  extensionPaymentDue?: number;
  extensionPaymentDueLabel?: string;
  extensionPaymentStatus?: string;
  invoiceNumber: string;
  invoiceUrl: string;
  manageUrl: string;
  locations?: string[];
  upgradeOptions?: Array<{
    id: number;
    name: string;
    category: string;
    dailyRange: string;
    estimatedTotalLabel: string;
  }>;
  refund?: {
    amount: number;
    amountLabel: string;
    note: string;
  };
  documents?: Array<{
    id: number;
    bookingId: string;
    vehicle: string;
    dates: string;
    status: string;
    statusLabel: string;
    locked: boolean;
    lockMessage: string;
    docs: Record<string, { title: string; body: string; status: string }>;
  }>;
  documentsLocked?: boolean;
  documentsLockedMessage?: string;
  liveStatus?: {
    title: string;
    body: string;
    instructions: string;
    days: string;
    hours: string;
    mins: string;
    secs: string;
  };
  student?: {
    email: string;
    id: string;
    verified: boolean;
    statusLabel: string;
    discountLabel: string;
  };
  stats?: {
    upcoming: number;
    past: number;
    saved: number;
    housingActive: number;
    housingExpired: number;
    supportOpen: number;
  };
  housingPosts?: Array<{
    id: string;
    title: string;
    status: string;
    expiryLabel: string;
    modeLabel: string;
    categoryLabel: string;
    location: string;
    rent: string;
  }>;
  supportTickets?: Array<{
    ticketId: string;
    topic: string;
    status: string;
    priority: string;
    bookingId: string;
  }>;
  handoff?: {
    phase: "payment" | "deposit" | "pickup" | "pickup_review" | "return" | "return_review" | "complete" | "closed" | "change_review" | "cancellation_review";
    actualPickupDate: string;
    actualPickupTime: string;
    actualReturnDate: string;
    actualReturnTime: string;
    actualReturnLocation?: string;
    pickupOdometer: number;
    returnOdometer: number;
    pickupFuelLevel: string;
    returnFuelLevel: string;
    returnConditionStatus?: string;
    returnKeysConfirmed?: string;
    returnCleanlinessStatus?: string;
    returnSmokingStatus?: string;
    returnIssueTypes?: string[];
    returnIssueNotes?: string;
    returnDamagePhotoCount?: number;
    returnReviewStatus: string;
    depositStatus: string;
    identityStatus?: string;
    identityTitle?: string;
    identityMessage?: string;
    pickupSubmitted: boolean;
    pickupAcceptanceStatus?: "NOT_REQUESTED" | "PENDING" | "ACCEPTED";
    pickupAcceptanceRequestedAt?: string;
    pickupExistingDamageStatus?: string;
    pickupExistingDamageNotes?: string;
    pickupExistingDamagePhotoCount?: number;
    returnSubmitted: boolean;
  };
};

export type RentalSearchInput = {
  carId?: number;
  pickupLocation: string;
  returnLocation: string;
  pickupDate: string;
  returnDate: string;
  pickupTime: string;
  returnTime: string;
  renterAge?: string;
  discountCode: string;
  days?: number;
  additionalDriverRequested?: boolean;
  additionalDriverName?: string;
  additionalDriverAge?: string;
};

export type RentalQuote = {
  booking: RentalBooking;
  breakdown: {
    daily: number;
    effectiveDaily: number;
    days: number;
    standardBase: number;
    base: number;
    durationDiscountLabel: string;
    durationDiscountAmount: number;
    additionalDriverFeeAmount: number;
    taxFeeAmount: number;
    taxFeeLines: Array<{ label: string; amount: number }>;
    discountAmount: number;
    total: number;
    holdAmount: number;
    dueAtPickup: number;
    marketTotal: number;
    savings: number;
    fullPaymentTotal: number;
  };
  policy: {
    securityDepositAmount: number;
    securityDepositCopy: string;
    additionalDriverDailyFee: number;
    holdMinutes: number;
    fullPaymentDiscountAmount: number;
    cancellation: {
      day_label: string;
      cutoff_copy: string;
      day_ticks: string[];
    };
    bullets: string[];
  };
  checkoutUrl: string;
};

export type BootstrapPayload = {
  ok: boolean;
  user: FairFaresUser | null;
  location: {
    city: string;
    selected: string;
    suggested: string;
    suggestedAreas?: string[];
  };
  housing: HousingPost[];
  communities: Community[];
  chat: {
    unreadCount: number;
    conversations: ChatConversation[];
    messagedPostIds: string[];
    messagedRideIds: string[];
  };
  features: {
    chitthi: {
      maxVideoSizeMb: number;
      maxVideoSizeBytes: number;
      enableMultipartUpload: boolean;
      cryptoThrottleMs: number;
      rolloutCohort: "internal" | "enabled" | "control";
    };
  };
  dashboard: {
    housingPosts: number;
    messages: number;
  };
  hasSubmittedHousingExperience: boolean;
  hasSubmittedMobileReview: boolean;
  testimonials: Array<{
    id: number;
    userId?: number;
    name: string;
    city: string;
    photoUrl?: string;
    avatarEmoji?: string;
    demo?: boolean;
    rating: number;
    message: string;
  }>;
};

export type HousingActivityPost = {
  id: string;
  title: string;
  status: string;
  expiryLabel: string;
  modeLabel: string;
  categoryLabel: string;
  location: string;
  rent: string;
  unreadInquiryCount?: number;
  latestInquiryUserId?: number;
};

export type GasFuelType = "regular" | "midgrade" | "premium" | "diesel" | "e85";

export type GasStation = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  distanceMiles: number;
  price: number | null;
  currency: string;
  fuelType: string;
  updatedAt: string;
  googleMapsUri: string;
};

export type GasPriceResponse = {
  ok: boolean;
  configured: boolean;
  stations: GasStation[];
  fuel: GasFuelType;
  source: string;
  fetchedAt?: string;
  cache?: string;
  center: { latitude: number; longitude: number };
  radiusMiles: number;
  error?: string;
};
